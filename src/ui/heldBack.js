// What is in hand at the end of a fight goes back to the character sheet's Equipment tab, through the NPC Book
// Character Sheet's API (window.NPCBookSheet.setHeld). Combat Mode never stores items itself.

import { lastingRace } from '../engine/transform.js';

/** For each scene character (its first copy in the fight) whose hands changed: the sheet is told. Returns how many. */
export function heldBack(st) {
    const api = window.NPCBookSheet;
    if (!api?.setHeld || !st?.rules?.held?.hands) return 0;
    const done = new Set();
    let n = 0;
    for (const c of st.combatants || []) {
        if (!c.npcId || done.has(c.npcId) || !c.inHand) continue;
        done.add(c.npcId);
        const was = c.startHand || {};
        if ((was.primary || '') === (c.inHand.primary || '') && (was.off || '') === (c.inHand.off || '')) continue;
        try { if (api.setHeld(c.npcId, { primary: c.inHand.primary || '', off: c.inHand.off || '' })) n++; } catch (e) { console.warn('[Combat Mode] could not update what is in hand', e); }
    }
    return n;
}

/**
 * Charges an item's attack used up in the fight go back to the sheet (window.NPCBookSheet.setAttackCharges): they
 * are stored on the item and carry past the fight. Charges that recharge after combat are not written back (each
 * fight starts with all of them). Returns how many were written.
 */
export function chargesBack(st) {
    const api = window.NPCBookSheet;
    if (!api?.setAttackCharges) return 0;
    const done = new Set();
    let n = 0;
    for (const c of st.combatants || []) {
        if (!c.npcId || done.has(c.npcId)) continue;
        done.add(c.npcId);
        for (const p of [...(c.pools || [])]) {
            if (p.kind !== 'charges' || !p.attack || p.recharge === 'after-combat' || !(p.max > 0) || p.cur >= p.start) continue;
            try { if (api.setAttackCharges(c.npcId, p.item, p.attack, p.cur)) n++; } catch (e) { console.warn('[Combat Mode] could not update charges', e); }
        }
    }
    return n;
}

/**
 * The traits a fight left `c` with for good (onSever.trait), for the locations still severed at the end (a limb
 * regrown in the fight gives none), each once (the sheet skips a trait it already has).
 */
export function lostTraits(c) {
    const out = [];
    for (const x of c.lastingTraits || []) if (c.wounds?.[x.loc]?.state === 'severed' && !out.includes(x.trait)) out.push(x.trait);
    return out;
}

/**
 * What a fight used up goes back to each sheet (window.NPCBookSheet v2.1): health and resources left (setCurrent),
 * ammo shot (setItemQty: the item's qty), item charges used (setItemCharges) and the ammo a weapon was last loaded with
 * (setLoadedWith). Pools that recharge after every fight
 * are not written. Returns how many writes were made. Called only by End & send summary.
 */
export function spentBack(st) {
    const api = window.NPCBookSheet;
    if (!api) return 0;
    const done = new Set();
    let n = 0;
    const tryWrite = (fn, what) => { try { if (fn()) n++; } catch (e) { console.warn(`[Combat Mode] could not update ${what}`, e); } };
    for (const c of st.combatants || []) {
        if (!c.npcId || done.has(c.npcId) || c.leaveAs) continue; // a summon (temporary) has nothing to go back to
        done.add(c.npcId);
        // a transformation for good (an irreversible race condition: Living Lightning): the sheet becomes that race
        const race = lastingRace(c);
        if (race && api.applyChanges) tryWrite(() => api.applyChanges(c.npcId, { race })?.ok, 'race');
        // limbs lost for good (a location's onSever.trait: Missing Arm / Missing Leg), one trait per limb still severed
        const lost = lostTraits(c);
        if (lost.length && api.applyChanges) tryWrite(() => api.applyChanges(c.npcId, { traits: { add: lost } })?.ok, 'lost limbs');
        // traits a fight put on it for good (attack field lastChance: a resurrection that failed)
        const gained = (c.gainedTraits || []).filter(x => !lost.includes(x));
        if (gained.length && api.applyChanges) tryWrite(() => api.applyChanges(c.npcId, { traits: { add: gained } })?.ok, 'traits gained');
        // limbs grown back (attack field regrow) that were missing from the start: that trait comes off
        const back = (c.regrownTraits || []).filter(x => !lost.includes(x));
        if (back.length && api.applyChanges) tryWrite(() => api.applyChanges(c.npcId, { traits: { remove: back } })?.ok, 'regrown limbs');
        // items destroyed in the fight (wrecks: a shield smashed): one fewer, the row gone at none
        for (const name of c.wreckedNames || []) {
            const e = api.getSheet?.(c.npcId)?.equipment?.find(x => String(x?.name || '').trim().toLowerCase() === String(name).trim().toLowerCase());
            if (e && Number(e.qty) > 1 && api.setItemQty) tryWrite(() => api.setItemQty(c.npcId, e.name, Number(e.qty) - 1), 'destroyed items');
            else if (api.applyChanges) tryWrite(() => api.applyChanges(c.npcId, { items: { remove: [name] } })?.ok, 'destroyed items');
        }
        if (api.setCurrent) {
            const values = {};
            if (c.hpName) values[c.hpName] = c.hp;
            if (c.fpName && Number(c.maxFp) > 0) values[c.fpName] = c.fp;
            for (const p of c.pools || []) if (!p.kind && p.max > 0) values[p.name] = p.cur;
            // above its max too (overfill: health it ate, kept by the sheet)
            const below = Number(c.hp) !== Number(c.maxHp) || Number(c.fp) < Number(c.maxFp) || (c.pools || []).some(p => !p.kind && p.cur < p.max);
            if (Object.keys(values).length && (below || c.hadCurrent)) tryWrite(() => api.setCurrent(c.npcId, values), 'health and resources');
        }
        for (const p of c.pools || []) {
            if (p.kind === 'ammo' && api.setItemQty && p.cur !== p.max) tryWrite(() => api.setItemQty(c.npcId, p.name, Math.max(0, p.cur)), 'ammo');
            // an item ability's charges (not an attack's: chargesBack does those)
            if (p.kind === 'charges' && !p.attack && p.item && api.setItemCharges && p.max > 0 && p.cur < p.max && p.recharge !== 'after-combat') {
                const block = String(p.name).replace(/^charges:/i, '').replace(new RegExp(`\\s*\\(${p.item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)$`), '').trim();
                tryWrite(() => api.setItemCharges(c.npcId, p.item, block, p.cur), 'item charges');
            }
        }
        // a weapon reloaded with another kind of ammo (an ammo type): the sheet's "Loaded with" keeps it (v2.2)
        const loaded = new Set();
        for (const w of c.weapons || []) {
            const A = w.ammo;
            if (!A || !A.item || !w.item || A.item === A.start || loaded.has(`${w.item}|${A.type}`) || !api.setLoadedWith) continue;
            loaded.add(`${w.item}|${A.type}`);
            tryWrite(() => api.setLoadedWith(c.npcId, w.item, A.type, A.item), 'loaded ammo');
        }
    }
    return n;
}

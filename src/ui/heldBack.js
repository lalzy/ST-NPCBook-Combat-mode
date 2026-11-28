// What is in hand at the end of a fight goes back to the character sheet's Equipment tab, through the NPC Book
// Character Sheet's API (window.NPCBookSheet.setHeld). Combat Mode never stores items itself.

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

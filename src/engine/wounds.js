/**
 * What a hit does beyond lost HP, all from the Combat rules (nothing here names a game):
 *   - wounds at hit locations: crippling and severing (hitLocations.list[].cripple / sever / onCripple / onSever),
 *   - rolls when one hit does a lot of injury (rules.injuryRolls: major wounds…),
 *   - bleeding (rules.bleeding),
 *   - pushes: knockback, pulls, teleports (rules.knockback and macros' push).
 */
import { evalFormula, formulaVars, pairVars } from '../core/formula.js';
import { check, describeRoll, packOf } from './system.js';
import { log, active } from './state.js';
import { addCondition, attrRoll, attrName, stunTarget, disarm, conditions, condMod, diceMod, putCondition } from './effects.js';
import { moveAway, moveToward, dist } from './geometry.js';
import { attackKeywords, formOf } from './homebrew.js';
import { locationList } from './locations.js';
import { signed } from '../core/text.js';
import { handsMode, handsFor, heldName, dropFromHand } from './held.js';
import { putInPosture, postureText } from './posture.js';
import { fireAllyDown } from './resolve.js';

const num = (f, vars, d = 0) => { const v = evalFormula(f, vars); return v === null ? d : v; };
const inLoc = (loc, names) => !names.length || (!!loc && (names.includes(loc.name.toLowerCase()) || (loc.groups || []).some(g => names.includes(g))));
const typeOk = (w, types) => !types.length || types.includes(String(w?.damage?.type || '').toLowerCase()) || types.some(k => attackKeywords(w).includes(` ${k} `));

/** Knocked down: into the rules' knockdown posture (rules.postures.knockdown), when there is one. */
export function knockedDown(st, t) {
    const name = st.rules?.postures?.knockdown;
    if (!name || t.posture?.name === name) return;
    if (putInPosture(st.rules, t, name)) log(st, `${t.id} is now ${postureText(t)}`);
}

/** An outcome of a wound roll or wound effect: stun, knockdown, down or dead. */
export function woundOutcome(st, t, what, why, turns = 1) {
    switch (what) {
        case 'stun': stunTarget(st, t, turns, why); return;
        case 'knockdown':
            stunTarget(st, t, turns, why, 'knocked down');
            knockedDown(st, t);
            return;
        case 'down':
            if (t.status !== 'ok') return;
            t.status = 'down';
            t.downTurn = Number(st.turnNo) || 0;
            log(st, `${t.id} is down (${why})`);
            fireAllyDown(st, t);
            return;
        case 'dead':
            if (['dead', 'fled'].includes(t.status)) return;
            { const was = t.status;
              t.status = 'dead';
              log(st, `${t.id} is dead (${why})`);
              if (was === 'ok') fireAllyDown(st, t); }
        default:
    }
}

/** One roll that may lead to an outcome: { stat, mod (formula), onFailure, worse: [{ by, then }] }. */
function woundRoll(st, t, r, vars, why, turns, hit = null) {
    // the one rolling resists its injury: its resist modifiers (macro mods.resist, buffs) count, like on any resist roll
    const mod = Math.round(num(r.mod, vars, 0)) + condMod(t, 'resist', hit);
    const res = check(st, attrRoll(st, t, r.stat) + mod, { extra: diceMod(t, 'resist', hit) });
    let then = res.success ? (r.onSuccess || 'none') : r.onFailure;
    if (!res.success) for (const w of r.worse || []) if (-res.margin >= w.by) { then = w.then; break; }
    log(st, `${t.id} ${why}: ${attrName(t, r.stat, packOf(st))}${mod ? ` ${signed(mod)}` : ''} ${describeRoll(res)}${then !== 'none' ? ` → ${then}` : ''}`);
    if (then !== 'none') woundOutcome(st, t, then, why, turns);
    if (!res.success && r.condition) putCondition(st, null, t, r.condition, { margin: -res.margin, injury: vars.INJURY });
}

/** Hands (locations that hold things) of `t` that still work, out of all of them. */
export function handsOf(st, t) {
    const list = locationList(st, t);
    const total = list.reduce((n, l) => n + (l.holds || 0), 0);
    const lost = list.filter(l => t.wounds?.[l.name]?.state).reduce((n, l) => n + (l.holds || 0), 0);
    return { total, lost, free: Math.max(0, total - lost) };
}

const effectDef = (st, name) => (st.rules.macros || []).find(m => m.name === name || (m.aliases || []).includes(name)) || null;
/**
 * The conditions a crippled / severed location's effect brings: its `condition` names, then those of its `effects`
 * (effects library entries, by name or alias: each one's `condition`, severed-bleed's Severed limb).
 */
export function woundConditions(st, e) {
    return [...(e?.condition || []), ...(e?.effects || []).flatMap(n => effectDef(st, n)?.attack?.condition || [])];
}

/** A crippled / severed location's effect (onCripple / onSever). */
function woundEffect(st, t, loc, e, what, injury) {
    if (!e) return;
    const why = `${loc.name} ${what}`;
    if (e.text) log(st, `${t.id}: ${e.text}`);
    if (e.drop) {
        // what that hand held is dropped
        if (Array.isArray(t.held) && t.held.length) {
            // counting hands: the off-hand's item (else the primary's)
            const name = handsMode(st.rules) && t.inHand ? dropFromHand(t, 'off') : t.held.pop();
            const w = t.weapons.find(x => x.name === name || heldName(x) === name);
            if (w) { t.weapons = t.weapons.filter(x => x !== w); t.disarmed = [...(t.disarmed || []), { weapon: w, defenses: [] }]; }
            log(st, `${t.id} drops ${name}`);
        } else {
            const lost = disarm(t);
            if (lost) log(st, `${t.id} drops ${lost.name}`);
        }
    }
    const mods = {};
    for (const [k, f] of Object.entries(e.mods || {})) { const v = Math.round(num(f, { ...formulaVars(t), INJURY: injury }, 0)); if (v) mods[k] = v; }
    if (Object.keys(mods).length) {
        addCondition(st, t, { name: why, kind: 'state', stat: '', mod: 0, mods, permanent: true, source: 'wound', turns: 1 });
        log(st, `${t.id} ${why}: ${Object.entries(mods).map(([k, v]) => `${signed(v)} ${k}`).join(', ')} for the rest of the fight`);
    }
    for (const name of e.effects || []) if (!effectDef(st, name)) log(st, `no effect "${name}" in the effects library · nothing happens`);
    for (const name of woundConditions(st, e)) putCondition(st, null, t, name, { injury, source: `wound:${loc.name}` });
    // a trait for good (onSever.trait: Missing Arm): written to the sheet when the fight ends (heldBack.js spentBack)
    if (e.trait) (t.lastingTraits ||= []).push({ trait: e.trait, loc: loc.name });
    if (e.stun) stunTarget(st, t, e.stun, why);
    if (e.roll) woundRoll(st, t, e.roll, { ...formulaVars(t), INJURY: injury }, why, 1);
    const at = (list) => (list || []).some(x => x === loc.name.toLowerCase() || (loc.groups || []).some(g => String(g).toLowerCase() === x));
    // finalSever (a war god incarnate's head): severed, it is gone for good: nothing brings it back
    if (what === 'severed' && at(t.homebrew?.finalSever) && !t.noReturn) {
        t.noReturn = true;
        const L = t.homebrew.finalTrait;
        if (L && !(t.gainedTraits ||= []).includes(L)) t.gainedTraits.push(L);
        log(st, `${t.id}: its ${loc.name} is gone, and with it any return${L ? ` (${L})` : ''}`);
    }
    // surviveSever (a skeleton's head): severing it neither kills nor downs it
    if ((e.dead || e.down) && what === 'severed' && at(t.homebrew?.surviveSever)) { log(st, `${t.id} fights on without its ${loc.name}`); return; }
    if (e.dead) woundOutcome(st, t, 'dead', why);
    else if (e.down) woundOutcome(st, t, 'down', why);
}

/**
 * How much easier attacker `a`'s attack `w` severs (its effects' severRules: dismember): the product of the matching
 * rules' multipliers (skill by w.skillName, damage type) and their names. { mult: 1, from: [] } when none match.
 */
export function severFactor(a, w) {
    let mult = 1;
    const from = [];
    for (const x of a?.homebrew?.severRules || []) {
        if (x.skill && String(w?.skillName || '').trim().toLowerCase() !== x.skill) continue;
        if (!typeOk(w, x.types)) continue;
        mult *= x.mult;
        from.push(x.from);
    }
    return { mult, from };
}

/** True when `t` has regenerating multi-heads (Hydra `heads` effect: lifeLocations === 'head'). */
export function isHydra(t) {
    return String(formOf(t).lifeLocations || t?.homebrew?.lifeLocations || '').trim().toLowerCase() === 'head';
}

const isHeadLoc = (loc) => !!loc && (/^head\b/i.test(loc.name) || (loc.groups || []).some(g => g === 'head' || g === 'heads'));
const hydraHeads = (st, t) => locationList(st, t).filter(isHeadLoc);

/**
 * Fire / Cold / Blunt interaction on a Hydra's severed head stump:
 * - Fire (e.g. Cauterize, Firebolt, Fireball) permanently cauterizes a bloody stump so it cannot regrow.
 * - Cold (e.g. Freeze, Frost Shard, Blizzard) freezes a bloody stump, halting regrowth while frozen.
 * - Blunt on a frozen stump shatters the ice, resuming 2-turn head regrowth.
 * Returns true if a stump state changed.
 */
export function hydraStumpEffect(st, t, w, loc = null) {
    if (!t || !w || !isHydra(t) || !['ok', 'down'].includes(t.status)) return false;
    const heads = hydraHeads(st, t);
    const severedHeads = heads.filter(h => t.wounds?.[h.name]?.state === 'severed');
    if (!severedHeads.length) return false;

    const wName = String(w.name || '');
    const wSkill = String(w.skillName || w.skill || '');
    const isFire = typeOk(w, ['fire']) || /\bfire\b/i.test(wSkill) || /\b(cauterize|kindle)\b/i.test(wName);
    const isCold = typeOk(w, ['cold']) || /\bcold\b/i.test(wSkill) || /\bfreeze\b/i.test(wName);
    const isBlunt = typeOk(w, ['blunt']);
    if (!isFire && !isCold && !isBlunt) return false;

    const aimedName = String(loc?.name || w.hitLoc || '').trim().toLowerCase();
    const aimed = aimedName ? severedHeads.find(h => h.name.toLowerCase() === aimedName) : null;

    if (isFire) {
        const target = (aimed && t.wounds[aimed.name].sealed !== 'cauterized')
            ? aimed
            : severedHeads.find(h => t.wounds[h.name].sealed !== 'cauterized');
        if (!target) return false;
        const s = t.wounds[target.name];
        s.sealed = 'cauterized';
        delete s.regrowIn;
        log(st, `${t.id}'s ${target.name} stump is cauterized by ${w.name} — it can no longer regrow!`);
        return true;
    }
    if (isCold) {
        const target = (aimed && !t.wounds[aimed.name].sealed)
            ? aimed
            : severedHeads.find(h => !t.wounds[h.name].sealed);
        if (!target) return false;
        const s = t.wounds[target.name];
        s.sealed = 'frozen';
        log(st, `${t.id}'s ${target.name} stump is frozen solid by ${w.name} — regrowth halted (a blunt attack will shatter the ice)!`);
        return true;
    }
    if (isBlunt) {
        const target = (aimed && t.wounds[aimed.name].sealed === 'frozen')
            ? aimed
            : (loc && isHeadLoc(loc) && t.wounds?.[loc.name]?.sealed === 'frozen' ? loc : null);
        if (!target) return false;
        const s = t.wounds[target.name];
        delete s.sealed;
        s.regrowIn = 2;
        log(st, `The ice sealing ${t.id}'s ${target.name} stump shatters from ${w.name} — the head will regrow in 2 turns!`);
        return true;
    }
    return false;
}

/**
 * Start-of-turn Hydra head regrowth: each unsealed severed head ticks down from 2 turns and regrows whole at 0.
 * Cauterized stumps never regrow; frozen stumps stay paused until shattered by blunt damage.
 */
export function tickHydraHeads(st, c) {
    if (!c || !isHydra(c) || !['ok', 'down'].includes(c.status)) return;
    for (const h of hydraHeads(st, c)) {
        const s = c.wounds?.[h.name];
        if (!s || s.state !== 'severed') continue;
        if (s.sealed === 'cauterized' || s.sealed === 'frozen') continue;
        if (typeof s.regrowIn !== 'number') continue;
        s.regrowIn -= 1;
        if (s.regrowIn <= 0) {
            s.state = '';
            s.injury = 0;
            delete s.regrowIn;
            delete s.round;
            log(st, `${c.id}'s ${h.name} regrows from the bloody stump!`);
        } else {
            log(st, `${c.id}'s ${h.name} stump writhes (${s.regrowIn} turn${s.regrowIn === 1 ? '' : 's'} until regrowth)`);
        }
    }
}

/**
 * Hydra self-severing (`Bite Off Head`): bites off its own most-injured intact head (if at least 2 intact heads remain
 * so it never kills itself) to trigger 2-turn regrowth for a fresh head, or shatters ice on a frozen head stump.
 */
export function hydraSelfSever(st, t, w = null) {
    if (!t || !isHydra(t) || !['ok', 'down'].includes(t.status)) return null;
    const heads = hydraHeads(st, t);
    const intact = heads.filter(h => t.wounds?.[h.name]?.state !== 'severed');
    const injured = intact
        .filter(h => (t.wounds?.[h.name]?.injury || 0) > 0 || t.wounds?.[h.name]?.state === 'crippled')
        .sort((a, b) => {
            const sa = t.wounds?.[a.name] || {}, sb = t.wounds?.[b.name] || {};
            if ((sb.state === 'crippled') !== (sa.state === 'crippled')) return sb.state === 'crippled' ? 1 : -1;
            return (sb.injury || 0) - (sa.injury || 0);
        });
    if (injured.length && intact.length >= 2) {
        const loc = injured[0];
        t.wounds ||= {};
        const s = (t.wounds[loc.name] ||= { injury: 0, state: '' });
        s.state = 'severed';
        s.round = Number(st.round) || 0;
        s.regrowIn = 2;
        delete s.sealed;
        log(st, `${t.id} bites off its own injured ${loc.name}! The bloody stump will regrow a fresh head in 2 turns.`);
        return loc;
    }
    const frozen = heads.find(h => t.wounds?.[h.name]?.state === 'severed' && t.wounds?.[h.name]?.sealed === 'frozen');
    if (frozen) {
        const s = t.wounds[frozen.name];
        delete s.sealed;
        s.regrowIn = 2;
        log(st, `${t.id} slams its frozen ${frozen.name} stump, shattering the ice — the head will regrow in 2 turns!`);
        return frozen;
    }
    log(st, `${t.id} has no injured head to bite off (or only one head left)`);
    return null;
}

/**
 * Injury landed at a location: crippling / severing as the location's rules say. `raw` is the injury before the
 * location's cap (a hit that would do more than the cap still counts in full toward crippling). `a`: the attacker
 * (its dismember effects lower the severing threshold).
 */
export function locationWound(st, t, loc, injury, w, raw = injury, crit = null, a = null) {
    if (!loc || !(loc.cripple || loc.sever || loc.severOnCrit) || formOf(t).noWounds || !(injury > 0)) return;
    t.wounds ||= {};
    const s = (t.wounds[loc.name] ||= { injury: 0, state: '' });
    if (s.state === 'severed') {
        hydraStumpEffect(st, t, w, loc);
        return;
    }
    s.injury += raw;
    const amount = loc.track === 'total' ? s.injury : raw;
    const vars = { ...formulaVars(t), INJURY: injury };
    const at = (f) => (f ? num(f, vars, Infinity) : Infinity);
    // severOnCrit: a critical hit aimed at this location severs it, whatever the injury
    // crippledCutSever: targeting an already-crippled (0 limb health) body part with cut damage severs it!
    // hunterSever (Killing Monsters...): aimed limb strike against non-Awesome Beast guarantees severing!
    const isAwesome = (t?.homebrew?.list || []).some(e => e.name === 'awesome-beast');
    const hasHunterMark = !!a && (a.conditions || []).some(c => c.name === "Monster Hunter's Mark");
    const aimedHere = !!w?.hitLoc && String(w.hitLoc).toLowerCase() === loc.name.toLowerCase();
    const hunterSever = hasHunterMark && aimedHere && !isAwesome && (loc.sever || loc.severOnCrit);
    const critSever = loc.severOnCrit && crit === 'success' && aimedHere && typeOk(w, loc.severTypes);
    const crippledCutSever = s.state === 'crippled' && (loc.sever || loc.severOnCrit) && typeOk(w, ['cut']);
    const severAmount = (loc.severTrack || loc.track) === 'total' ? s.injury : raw;
    const sf = severFactor(a, w);
    const plainSever = loc.sever && typeOk(w, loc.severTypes) && severAmount >= at(loc.sever);
    const easier = !plainSever && loc.sever && sf.from.length && typeOk(w, loc.severTypes) && severAmount >= at(loc.sever) * sf.mult;
    // noSever (an awesome beast): what would sever it cripples it instead — except lifeLocations (a Hydra's heads MUST be severable)
    const lifeLoc = String(formOf(t).lifeLocations || t.homebrew?.lifeLocations || '').trim().toLowerCase();
    const isLifeLoc = !!lifeLoc && (loc.name.toLowerCase() === lifeLoc || (loc.groups || []).includes(lifeLoc));
    const unsevered = (hunterSever || critSever || crippledCutSever || plainSever || easier) && formOf(t).noSever && !isLifeLoc;
    if (hasHunterMark && aimedHere) a.conditions = (a.conditions || []).filter(c => c.name !== "Monster Hunter's Mark");
    if (unsevered) log(st, `${t.id}'s ${loc.name} can't be severed`);
    else if (hunterSever || critSever || crippledCutSever || plainSever || easier) {
        const was = s.state;
        s.state = 'severed';
        s.round = Number(st.round) || 0; // when (a fresh limb can go back on soon after: attack field reattach)
        log(st, `${t.id}'s ${loc.name} is severed${hunterSever ? ' (Killing Monsters: guaranteed sever)' : crippledCutSever ? ' (cut damage to crippled part)' : easier ? ` (${sf.from.join(', ')}: at ×${sf.mult} the usual injury)` : ''}`);
        if (!was) woundEffect(st, t, loc, loc.onCripple, 'crippled', injury);
        // Multi-head decapitation rule: severing A head is NOT K/O if other heads remain; severing ALL heads IS K/O!
        const isHead = isHeadLoc(loc);
        if (isHead) {
            const heads = hydraHeads(st, t);
            const allHeadsGone = heads.length > 0 && heads.every(h => t.wounds?.[h.name]?.state === 'severed');
            if (!allHeadsGone && isHydra(t)) {
                s.regrowIn = 2;
                delete s.sealed;
                log(st, `${t.id}'s ${loc.name} stump is bleeding — it will regrow in 2 turns unless cauterized (fire) or frozen (cold)!`);
            }
            const eff = loc.onSever ? { ...loc.onSever, dead: allHeadsGone } : (allHeadsGone ? { dead: true, text: 'all heads severed: decapitated' } : null);
            woundEffect(st, t, loc, eff, 'severed', injury);
        } else {
            woundEffect(st, t, loc, loc.onSever, 'severed', injury);
        }
        trimHeld(st, t);
        return;
    }
    if (!s.state && loc.cripple && (unsevered || amount >= at(loc.cripple))) {
        s.state = 'crippled';
        log(st, `${t.id}'s ${loc.name} is crippled`);
        woundEffect(st, t, loc, loc.onCripple, 'crippled', injury);
        trimHeld(st, t);
    }
}

/** Fewer working hands: weapons in hand beyond what is left are dropped. */
function trimHeld(st, t) {
    const h = handsOf(st, t);
    if (h.total && !h.free) t.handsGone = true;
    if (h.total) t.handsLeft = h.free; // working hands (unarmed needs one free: lookup.freeHands)
    if (!h.total || !Array.isArray(t.held)) return;
    if (handsMode(st.rules) && t.inHand) {
        // counting hands: what needs more hands than are left
        const left = Math.min(Number(st.rules.held.hands) || 2, h.free);
        const need = () => (t.inHand.primary ? handsFor(t, t.inHand.primary) : 0) + (t.inHand.off ? 1 : 0);
        while ((t.inHand.primary || t.inHand.off) && need() > left) {
            const name = dropFromHand(t, t.inHand.off && !(left >= 1 && handsFor(t, t.inHand.primary) === 2) ? 'off' : 'primary');
            const w = t.weapons.find(x => x.name === name || heldName(x) === name);
            if (w) { t.weapons = t.weapons.filter(x => x !== w); t.disarmed = [...(t.disarmed || []), { weapon: w, defenses: [] }]; }
            log(st, `${t.id} can't hold ${name} any more and drops it`);
        }
        return;
    }
    const cap = Math.min(Number(st.rules.held?.weapons) || 0, h.free);
    while (st.rules.held?.weapons > 0 && t.held.length > cap) {
        const name = t.held.pop();
        const w = t.weapons.find(x => x.name === name);
        if (w) { t.weapons = t.weapons.filter(x => x !== w); t.disarmed = [...(t.disarmed || []), { weapon: w, defenses: [] }]; }
        log(st, `${t.id} can't hold ${name} any more and drops it`);
    }
}

/** Rolls for big single hits (rules.injuryRolls). */
export function injuryRolls(st, t, injury, loc, w) {
    for (const r of st.rules.injuryRolls || []) {
        if (!['ok', 'down'].includes(t.status)) return;
        const vars = { ...formulaVars(t), INJURY: injury };
        if (r.minInjury && injury < num(r.minInjury, vars, Infinity)) continue;
        if (!inLoc(loc, r.locations) || !typeOk(w, r.types)) continue;
        if (!r.stat) { if (r.onFailure !== 'none') woundOutcome(st, t, r.onFailure, r.name, r.turns); if (r.condition) putCondition(st, null, t, r.condition, { injury }); continue; }
        woundRoll(st, t, r, vars, r.name, r.turns, w);
    }
}

/** A wound big enough starts bleeding (rules.bleeding): a roll every few turns, HP lost on a failure. */
export function startBleeding(st, t, injury, w) {
    const B = st.rules.bleeding;
    if (!B || !B.minInjury) return;
    const vars = { ...formulaVars(t), INJURY: injury };
    if (injury < num(B.minInjury, vars, Infinity) || !typeOk(w, B.types)) return;
    const old = conditions(t).find(x => x.kind === 'bleedroll');
    const mod = Math.round(num(B.mod, { ...vars, INJURY: (old?.injury || 0) + injury }, 0));
    addCondition(st, t, { name: 'bleeding', kind: 'bleedroll', stat: '', mod: 0, turns: 1, every: B.every, source: 'wound',
        bleed: { stat: B.stat, mod, damage: B.damage, critDamage: B.critDamage, stopMargin: B.stopMargin } });
    const x = conditions(t).find(y => y.kind === 'bleedroll');
    if (x) x.injury = (old?.injury || 0) + injury;
    if (!old) log(st, `${t.id} is bleeding (a ${B.stat || 'roll'}${mod ? ` ${signed(mod)}` : ''} every ${B.every === 1 ? 'turn' : `${B.every} turns`})`);
}

/**
 * Pushes from a hit: the rules' knockback entries that match the attack, then the attack's own (macro push).
 * `from` is where the push comes from (the attacker, or an explosion's center).
 */
export function pushes(st, a, t, w, { damage = 0, injury = 0, margin = 0, from = null } = {}) {
    const list = [...(st.rules.knockback || []).filter(p => !p.match.length || p.match.some(k => attackKeywords(w).includes(` ${k} `) || String(w?.damage?.type || '').toLowerCase() === k)), ...(w?.hb?.push || [])];
    for (const p of list) {
        if (p.when === 'injury' && !(injury > 0)) continue;
        if (!active(t) && t.status !== 'down') return;
        const vars = pairVars(a, t, { DAMAGE: damage, INJURY: injury, MARGIN: margin, YARDS: a ? dist(a, t) : 0 });
        const yards = Math.floor(num(p.yards, vars, 0));
        if (!(yards >= 1)) continue;
        const who = p.who === 'self' ? a : t;
        const other = p.who === 'self' ? t : (from || a);
        if (!who || !other) continue;
        const before = dist(who, other);
        if (p.dir === 'toward') moveToward(who, other, yards);
        else moveAway(who, other, yards);
        const word = p.dir === 'teleport' ? 'is teleported' : p.dir === 'toward' ? 'is pulled' : 'is knocked back';
        log(st, `${who.id} ${word} ${yards} yd · ${before} → ${dist(who, other)} yd`);
        if (p.roll && p.dir !== 'teleport') {
            const mod = Math.round(num(p.roll.mod, { ...vars, YARDS: yards }, 0));
            const r = check(st, attrRoll(st, who, p.roll.stat) + mod);
            log(st, `${who.id} keeps its feet? ${attrName(who, p.roll.stat, packOf(st))}${mod ? ` ${signed(mod)}` : ''} ${describeRoll(r)}`);
            if (!r.success && p.onFailure !== 'none') woundOutcome(st, who, p.onFailure, p.onFailure === 'knockdown' ? 'knocked down' : 'stunned');
        }
    }
}

/** Remove the first location of `t` that `names` lists (names or groups) and it still has: severed, as a wound would. */
export function severOne(st, t, names, w = null) {
    const list = locationList(st, t);
    const want = names.map(n => String(n).toLowerCase());
    const loc = want.map(n => list.find(l => (l.name.toLowerCase() === n || (l.groups || []).includes(n)) && t.wounds?.[l.name]?.state !== 'severed')).find(Boolean);
    if (!loc) { log(st, `${t.id} has no ${want.join(' or ')} left to give up`); return null; }
    if (formOf(t).noSever) { log(st, `${t.id}'s ${loc.name} can't be severed`); return null; }
    t.wounds ||= {};
    const s = (t.wounds[loc.name] ||= { injury: 0, state: '' });
    const was = s.state;
    s.state = 'severed';
    s.round = Number(st.round) || 0;
    log(st, `${t.id}'s ${loc.name} is gone${w ? ` (${w.name})` : ''}`);
    if (!was) woundEffect(st, t, loc, loc.onCripple, 'crippled', 0);
    woundEffect(st, t, loc, loc.onSever, 'severed', 0);
    trimHeld(st, t);
    return loc;
}

/**
 * Rolls tied to low HP, all from the Combat rules (rules.hpRolls). Nothing here names a game: one roll
 * shape covers a run of saves that counts successes against failures, a roll each time the character acts
 * at low HP ("get up and fight, or lie down and wait"), a roll to wake up, and a roll to survive a wound.
 *
 * A roll: { name, applies, below, when, every, stat, mod, dc, successes, failures, onSuccess, onFailure,
 *           critSuccess, critFailure, hitFailures, wakeHp }
 *   applies  down: only while down · up: only while still fighting · any: both
 *   below    formula: only at or below this HP ('' = any HP). Variables {HP} {HPMAX} {FP} {FPMAX}
 *   when     turn: on the character's turn · act: before the character acts (no action, no roll) · hit: each time it is hurt
 *   every    for 'hit': roll once per step of this many HP below `below` ('' = every hit)
 *   stat     what is rolled with (an attribute name or role; '' = only the dice and mod)
 *   mod, dc  formulas: added to the roll / the number to reach in roll-over systems ('' = the system's normal number)
 *   successes / failures  how many it takes; onSuccess / onFailure what happens then
 *   critSuccess  what a critical success does at once ('' = counts as one success); critFailure: failures it counts as
 *   hitFailures  failures added each time the character is hurt while the roll applies
 *   wakeHp   formula: HP the character has when it wakes ('' = keeps its HP)
 * Progress lives on the combatant: c.hpRollState[name] = { s, f, stable, band }.
 */
import { evalFormula, formulaVars } from '../core/formula.js';
import { check, describeRoll, packOf, isOver } from './system.js';
import { log, downThreshold } from './state.js';
import { attrRoll, attrName, attrValue, condMod, diceMod } from './effects.js';
import { fireAllyDown } from './resolve.js';

const rolls = (st) => (Array.isArray(st.rules?.hpRolls) ? st.rules.hpRolls : []);
const stateOf = (c, r) => {
    c.hpRollState ||= {};
    return (c.hpRollState[r.name] ||= { s: 0, f: 0, stable: false, band: 0 });
};
const formula = (src, c, d) => { const v = evalFormula(src, formulaVars(c)); return v === null ? d : v; };

/** Does roll `r` apply to `c` now? */
export function applies(c, r) {
    if (r.applies === 'down' && c.status !== 'down') return false;
    if (r.applies === 'up' && c.status !== 'ok') return false;
    if (r.applies === 'any' && !['ok', 'down'].includes(c.status)) return false;
    if (r.below !== '' && c.hp > formula(r.below, c, Infinity)) return false;
    return !(c.hpRollState?.[r.name]?.stable);
}

/** Forget progress on rolls (all, or those for which `which(roll)` is true). */
export function clearHpRolls(c, st = null, which = null) {
    if (!c.hpRollState) return;
    if (!which) { c.hpRollState = {}; return; }
    for (const r of rolls(st)) if (which(r)) delete c.hpRollState[r.name];
}

/** `c` just went down: saves made while down start from zero. */
export const downedHpRolls = (st, c) => clearHpRolls(c, st, (r) => r.applies === 'down');

function settle(st, c) {
    for (const r of rolls(st)) {
        const s = c.hpRollState?.[r.name];
        if (s && r.below !== '' && c.hp > formula(r.below, c, Infinity)) delete c.hpRollState[r.name];
    }
}

function outcome(st, c, r, what) {
    const s = stateOf(c, r);
    s.s = 0; s.f = 0;
    switch (what) {
        case 'dead': {
            const was = c.status;
            c.status = 'dead';
            log(st, `${c.id} is dead (${r.name} failed)`);
            if (was === 'ok') fireAllyDown(st, c);
            return;
        }
        case 'down':
            if (c.status !== 'ok') return;
            c.status = 'down';
            c.downTurn = Number(st.turnNo) || 0;
            log(st, `${c.id} is down (${r.name} failed)`);
            fireAllyDown(st, c);
            return;
        case 'wake': {
            const hp = r.wakeHp !== '' ? Math.round(formula(r.wakeHp, c, c.hp)) : null;
            if (hp !== null && hp > c.hp) c.hp = Math.min(c.maxHp || hp, hp);
            c.status = 'ok';
            clearHpRolls(c);
            log(st, `${c.id} is back on their feet (${r.name})${hp !== null ? ` · HP ${c.hp}/${c.maxHp}` : ''}`);
            return;
        }
        case 'stable':
            s.stable = true;
            log(st, `${c.id} is stable (${r.name}): no more ${r.name} rolls unless hurt again`);
            return;
        default:
    }
}

/** Make one roll of `r` for `c` and apply what it leads to. */
export function makeHpRoll(st, c, r) {
    const s = stateOf(c, r);
    const base = r.stat ? attrRoll(st, c, r.stat) : 0;
    // resist modifiers (macro mods.resist, buffs) count on these rolls too, when there is a stat to roll
    const mod = Math.round(formula(r.mod, c, 0)) + (r.stat ? condMod(c, 'resist') : 0);
    const dc = r.dc !== '' && isOver(st) ? Math.round(formula(r.dc, c, packOf(st).checks.normal)) : undefined;
    const res = check(st, base + mod, { dc, ...(r.stat ? { extra: diceMod(c, 'resist') } : {}) });
    const by = r.stat ? ` (${attrName(c, r.stat, packOf(st))} ${isOver(st) ? '' : attrValue(c, r.stat)}${mod ? ` ${mod > 0 ? '+' : ''}${mod}` : ''})`.replace(/\s+\)/, ')') : '';
    if (res.crit === 'success' && r.critSuccess && r.critSuccess !== 'none') {
        log(st, `${c.id} ${r.name}${by}: ${describeRoll(res)}`);
        outcome(st, c, r, r.critSuccess);
        return res;
    }
    if (res.success) s.s += 1; else s.f += res.crit === 'failure' ? r.critFailure : 1;
    const tally = r.successes > 1 || r.failures > 1 ? ` · ${s.s}/${r.successes} successes, ${s.f}/${r.failures} failures` : '';
    log(st, `${c.id} ${r.name}${by}: ${describeRoll(res)}${tally}`);
    if (s.f >= r.failures) outcome(st, c, r, r.onFailure);
    else if (s.s >= r.successes) outcome(st, c, r, r.onSuccess);
    return res;
}

/** The character's turn comes up: its 'turn' rolls (not in the turn it went down: the first roll comes on its next one). */
export function turnHpRolls(st, c) {
    settle(st, c);
    if (c.status === 'down' && c.downTurn === (Number(st.turnNo) || 0)) return;
    for (const r of rolls(st)) if (r.when === 'turn' && applies(c, r)) makeHpRoll(st, c, r);
}

/**
 * Before `c` acts: its 'act' rolls, once per turn. Returns false when it fails and can't act.
 * Lying low (not acting) needs no roll.
 */
export function actHpRolls(st, c) {
    settle(st, c);
    const key = `${st.round}:${st.turnNo || 0}`;
    if (c.actRolled === key) return c.status === 'ok';
    c.actRolled = key;
    for (const r of rolls(st)) {
        if (r.when !== 'act' || !applies(c, r)) continue;
        makeHpRoll(st, c, r);
        if (c.status !== 'ok') return false;
    }
    return c.status === 'ok';
}

/** `c` was hurt (HP went from `before` to c.hp): failures from being hit, then 'hit' rolls. */
export function hitHpRolls(st, c, before) {
    if (!(c.hp < before)) return;
    for (const r of rolls(st)) {
        if (!['ok', 'down'].includes(c.status)) return;
        const s = c.hpRollState?.[r.name];
        if (s?.stable && (r.below === '' || c.hp <= formula(r.below, c, Infinity))) s.stable = false; // hurt again: the saves start over
        if (!applies(c, r)) continue;
        if (r.hitFailures && r.when !== 'hit') {
            const st2 = stateOf(c, r);
            st2.f += r.hitFailures;
            log(st, `${c.id} is hurt while ${r.applies === 'down' ? 'down' : 'at low HP'}: ${r.hitFailures} ${r.name} failure${r.hitFailures === 1 ? '' : 's'} · ${st2.f}/${r.failures}`);
            if (st2.f >= r.failures) outcome(st, c, r, r.onFailure);
            continue;
        }
        if (r.when !== 'hit') continue;
        if (r.every !== '') {
            const step = Math.max(1, Math.round(formula(r.every, c, 1)));
            const top = r.below === '' ? 0 : formula(r.below, c, 0);
            const band = Math.floor((top - c.hp) / step) + 1;
            const s2 = stateOf(c, r);
            if (band <= s2.band) continue;
            s2.band = band;
        }
        makeHpRoll(st, c, r);
    }
}

/** HP went back up past the down threshold by healing: rolls that no longer apply are cleared. */
export function healedHpRolls(st, c) {
    settle(st, c);
    if (c.hp > downThreshold(st.rules, c)) clearHpRolls(c);
}

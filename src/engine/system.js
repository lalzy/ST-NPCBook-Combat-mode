// The game system a fight uses. Packs, rolls and their wording come from Roll Dice (API 4+): window.RollDice.system.
// A fight keeps the pack it started with (st.pack). Every check goes through check() below.
import { rollDie } from './dice.js';
import { hooks } from './hooks.js';

let override = null;
/** Tests: supply the Roll Dice system API without a browser. */
export const setSystem = (s) => { override = s; };

/** Roll Dice's system API, or null when Roll Dice is missing or older than 4. */
export function system() {
    if (override) return override;
    const rd = globalThis.window?.RollDice ?? globalThis.RollDice;
    return rd?.system && typeof rd.system.test === 'function' ? rd.system : null;
}

export function needSystem() {
    const s = system();
    if (!s) throw new Error('Roll Dice 1.2 (API 4) or later is needed: it holds the game system packs. Update Roll Dice.');
    return s;
}

export const CLASSIC_ID = 'classic-3d6';

/**
 * The pack for a new fight: the chat's pack from Roll Dice, with Combat's own overrides
 * (critSuccessMax / critFailureMin from the Combat rules, when set, replace the pack's critical totals:
 * a number is a fixed bound, a formula on {SKILL} moves with the value rolled).
 */
export function packFor(rules, id = null) {
    const s = needSystem();
    const p = id ? s.get(id) : s.active();
    const lo = p.dice.count;
    const hi = p.dice.count * p.dice.die;
    // a number replaces the pack's list; a formula on {SKILL} becomes the pack's skill-based bound (Roll Dice crit.successMax / failureMin)
    const set = (v, list, bound, range) => {
        if (v === null || v === undefined || v === '') return;
        if (typeof v === 'number' || p.crit.mode === 'none') p.crit.mode = 'total';
        if (typeof v === 'number') { p.crit[list] = range(v); p.crit[bound] = ''; } else { p.crit[list] = ''; p.crit[bound] = v; }
    };
    set(rules?.critSuccessMax, 'success', 'successMax', (n) => `${lo}-${n}`);
    set(rules?.critFailureMin, 'failure', 'failureMin', (n) => `${n}-${hi}`);
    return p;
}

/** The fight's pack. Fights saved before packs existed play as Classic 3d6. */
export function packOf(st) {
    if (!st.pack) st.pack = packFor(st.rules, CLASSIC_ID);
    return st.pack;
}

export const isOver = (st) => packOf(st).test === 'over';
export const passive = (st) => packOf(st).defense.model === 'passive';

/**
 * Roll a check with the fight's pack.
 * @param {number} value skill / attribute to roll under, or bonus to add (modifiers included)
 * @param {{dc?: number, vs?: string}} [opts] dc: the number to reach ('over' packs; default the normal difficulty), vs: its label
 */
export function check(st, value, opts = {}) {
    const p = packOf(st);
    const s = needSystem();
    const r = s.test(p, value, { dc: opts.dc, roll: rollDie });
    if (r.test === 'over') r.vsLabel = opts.vs || p.labels.target;
    try { r.chance = s.chance(p, value, opts.dc); } catch { /* debug only */ }
    try { hooks.roll?.(r); } catch { /* debug only */ }
    return r;
}

/** "4 + 3 + 2 = 9 vs 12 · success by 3" / "12 + 5 = 17 vs AC 14 · success by 3" */
export function describeRoll(r) {
    const s = system();
    if (s) return s.describe(r);
    const verdict = r.crit ? `critical ${r.crit}` : r.success ? `success by ${r.margin}` : `failure by ${-r.margin}`;
    return `${r.dice.join(' + ')} = ${r.total} vs ${r.target} · ${verdict}`;
}

/** Chance that a check succeeds (0–1). */
export function chanceOf(st, value, dc) {
    try { return needSystem().chance(packOf(st), value, dc); } catch { return 0; }
}

/** What a check needs, in words: "needs 12 or less" / "+5 vs DC 15". */
export function needsText(st, value, dc, vs) {
    const p = packOf(st);
    if (p.test === 'under') return `needs ${value} or less`;
    return `${value >= 0 ? '+' : ''}${value} vs ${vs || p.labels.target} ${dc ?? p.checks.normal}`;
}

/** How a skill / attack value reads: "12" / "+5". */
export function valueText(st, v) {
    return isOver(st) ? `${v >= 0 ? '+' : ''}${v}` : `${v}`;
}

// ── stats ──────────────────────────────────────────────────────────────

export const ROLES = ['strength', 'agility', 'mind', 'health', 'will', 'perception'];
const ROLE_FALLBACK = {
    strength: ['Strength', 'Str'], agility: ['Agility', 'Agi', 'Dexterity', 'Dex'], mind: ['Mind', 'Intellect', 'Int'],
    health: ['Health', 'Body', 'Constitution', 'Con'], will: ['Will', 'Resolve'], perception: ['Perception', 'Awareness'],
};

/**
 * Names a sheet may use for each role. The pack defines its roles (any names, any number of them); a role the
 * pack leaves out falls back to common names only when the pack has no stats at all (older fights, tests).
 */
export function statNames(pack) {
    const own = pack?.stats && typeof pack.stats === 'object' ? pack.stats : null;
    const out = {};
    if (own) {
        for (const [r, names] of Object.entries(own)) out[r] = [...new Set((names || []).map(String))];
        for (const r of ROLES) if (!out[r]) out[r] = [];
        return out;
    }
    for (const r of ROLES) out[r] = [...ROLE_FALLBACK[r]];
    return out;
}

/** The role an attribute name stands for ('' if none). */
export function roleOf(name, pack) {
    const n = String(name || '').toLowerCase().trim();
    if (ROLES.includes(n) || (pack?.stats && n in pack.stats)) return n;
    for (const [role, names] of Object.entries(statNames(pack))) if (names.some(x => x.toLowerCase() === n)) return role;
    return '';
}

/** The number a pack rolls with for a score (the score itself in roll-under packs, a modifier in d20-style packs). */
export function statMod(st, score) {
    const p = packOf(st);
    const s = system();
    return s ? s.statMod(p, score) : Number(score) || 0;
}

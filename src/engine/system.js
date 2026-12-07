// The game system a fight uses. Packs, rolls and their wording come from Roll Dice: window.RollDice.system.
// A fight keeps the pack it started with (st.pack). Every check goes through check() below.
import { rollDie } from './dice.js';
import { emit } from './hooks.js';

/** Roll Dice's system API, or null when Roll Dice is missing. */
export const system = () => window.RollDice?.system ?? null;

export function needSystem() {
    const s = system();
    if (!s) throw new Error('Roll Dice is needed: it holds the game system packs. Install or enable Roll Dice.');
    return s;
}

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

/** The fight's pack (set when the fight starts). */
export const packOf = (st) => st.pack;
/** The reaction actions that are defenses: the pack's defense names (lower case) and 'none'. */
export const defenseActions = (st) => [...(st.pack?.defense?.names || []).map(n => String(n).trim().toLowerCase()).filter(Boolean), 'none'];

export const isOver = (st) => packOf(st).test === 'over';
/** Does the pack roll custom faces, pools, kept dice or mixed kinds (Roll Dice's extended dice)? */
export const extendedDice = (p) => !!(p?.dice && (p.dice.faces?.length || p.dice.pool || p.dice.keep || p.dice.kinds || p.crit?.mode === 'symbol'));
const varKey = (k) => String(k).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
/** The symbol names a pack's dice can show (faces, kinds, cancel pairs, the total symbol, symbol criticals). */
export function packSymbols(p) {
    const out = new Set();
    const faces = [...(p?.dice?.faces || []), ...Object.values(p?.dice?.kinds || {}).flatMap(k => k.faces || [])];
    for (const f of faces) if (f && typeof f === 'object') for (const k of Object.keys(f)) out.add(k);
    for (const pair of p?.symbols?.cancel || []) pair.forEach(k => out.add(k));
    if (p?.symbols?.total) out.add(p.symbols.total);
    if (p?.crit?.mode === 'symbol') [p.crit.success, p.crit.failure].filter(Boolean).forEach(k => out.add(String(k).toLowerCase()));
    return [...out];
}
/**
 * Formula variables from a roll: {S_<symbol>} = its net count, {L_<level>} = 1 when the roll reached that level
 * (every symbol and level of the pack is there, 0 when not rolled).
 */
export function rollVars(st, r) {
    const p = packOf(st);
    const out = {};
    for (const k of packSymbols(p)) out[`S_${varKey(k)}`] = Number(r?.symbols?.[k]) || 0;
    for (const l of p.levels || []) out[`L_${varKey(l.name)}`] = r?.level === l.name ? 1 : 0;
    return out;
}
/** What formulas may read of `c`'s last attack / ability roll (symbols and level). */
export const lastRollOf = (r) => (r ? { symbols: r.symbols || {}, level: r.level || '', ...(r.spendable?.length ? { spendable: r.spendable.map(x => ({ name: x.name, symbol: x.symbol, cost: Number(x.cost) || 1, text: x.text || '' })) } : {}) } : null);

/** How the pack rolls, in a few words ("3d6", "a pool of d6 sized by the skill"): Roll Dice's own text when it has one. */
export function diceLabel(p) {
    const t = system()?.diceText?.(p);
    if (t) return t;
    return `${p.dice.count}d${p.dice.die}`;
}

/**
 * Roll a check with the fight's pack.
 * @param {number} value skill / attribute to roll under, or bonus to add (modifiers included)
 * @param {{dc?: number, vs?: string}} [opts] dc: the number to reach ('over' packs; default the normal difficulty), vs: its label
 */
export function check(st, value, opts = {}) {
    const p = packOf(st);
    const s = needSystem();
    // extra: bonus dice (+n, the best ones count) or penalty dice (−n, the worst count); in a pool, dice added or taken away
    const extra = Math.trunc(Number(opts.extra) || 0);
    // mixed pools (pack dice.kinds): a modifier per die kind, the pack's variables, counts given outright (see effects.poolOpts)
    const more = {};
    for (const k of ['kinds', 'vars', 'pool']) if (opts[k] && typeof opts[k] === 'object' && Object.keys(opts[k]).length) more[k] = opts[k];
    const r = s.test(p, value, { dc: opts.dc, roll: rollDie, ...(extra ? { extra } : {}), ...more });
    if (extra) r.extraDice = extra;
    if (r.test === 'over') r.vsLabel = opts.vs || p.labels.target;
    // the shown math: what the value (and a fixed target number) is made of, every modifier by name (Roll Dice describe)
    const partsOf = (list, total) => {
        const L = (Array.isArray(list) ? list : []).filter(x => x && Number(x.n)).map(x => ({ label: String(x.label || ''), n: Number(x.n) }));
        if (!L.length) return null;
        const rest = Number(total) - L.reduce((n, x) => n + x.n, 0);
        if (rest) L.push({ label: 'other', n: rest }); // never hide a difference: the parts always add up to what was rolled
        return L.length > 1 ? L : null;
    };
    const vp = partsOf(opts.parts, value);
    if (vp) r.parts = vp;
    const dp = Number.isFinite(Number(opts.dc)) ? partsOf(opts.dcParts, opts.dc) : null;
    if (dp) r.dcParts = dp;
    try { r.chance = s.chance(p, value, opts.dc); } catch { /* debug only */ }
    emit('roll', r);
    return r;
}

/** "1-3, 18" → Set {1, 2, 3, 18}. */
function totalsOf(text) {
    const out = new Set();
    for (const part of String(text || '').split(/[,;\s]+/).filter(Boolean)) {
        const m = /^(-?\d+)(?:-(-?\d+))?$/.exec(part);
        if (!m) continue;
        const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
        for (let x = Math.min(a, b); x <= Math.max(a, b) && out.size < 1000; x++) out.add(x);
    }
    return out;
}

/**
 * What a roll with `value` must show to be a critical success: the pack's totals (or first die, crit mode natural),
 * and `widen` more next to them (roll-under packs the ones above, roll-over packs the ones below: 01 → 01-02, 20 →
 * 19-20). null when the pack has no such criticals (none, symbols, pools and other extended dice).
 */
export function critSuccessFaces(st, value, widen = 0) {
    const p = packOf(st);
    if (!p?.crit || p.crit.mode === 'none' || extendedDice(p)) return null;
    const set = totalsOf(system()?.critLists?.(p, value)?.success);
    const n = Math.max(0, Math.floor(Number(widen) || 0));
    if (!set.size || !n) return set;
    const edge = p.test === 'over' ? Math.min(...set) : Math.max(...set);
    for (let i = 1; i <= n; i++) set.add(p.test === 'over' ? edge - i : edge + i);
    return set;
}
/** The face a roll's critical is read on: the first die (crit mode natural) or the dice's sum. */
export const critFace = (st, r) => (packOf(st).crit?.mode === 'natural' ? Number(r.natural) : Number(r.sum ?? r.total));
/** One more roll of the pack's dice for `value` (no log, no roll event): what a crit chance rolls. */
export const plainRoll = (st, value) => needSystem().test(packOf(st), value, { roll: rollDie });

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

/** Names a sheet may use for each role: the pack defines its roles (any names, any number of them). */
export function statNames(pack) {
    const out = {};
    for (const [r, names] of Object.entries(pack?.stats || {})) out[r] = [...new Set((names || []).map(String))];
    return out;
}

/** The role an attribute name stands for ('' if none). */
export function roleOf(name, pack) {
    const n = String(name || '').toLowerCase().trim();
    if (pack?.stats && n in pack.stats) return n;
    for (const [role, names] of Object.entries(statNames(pack))) if (names.some(x => x.toLowerCase() === n)) return role;
    return '';
}

/** The number a pack rolls with for a score (the score itself in roll-under packs, a modifier in d20-style packs). */
export function statMod(st, score, name = '') {
    const p = packOf(st);
    const s = system();
    return s ? s.statMod(p, score, name) : Number(score) || 0;
}

import { active } from './state.js';
import { formOf } from './homebrew.js';

/** One line of positions, in yards. Distance is the gap between two combatants. */
export const dist = (a, b) => Math.abs(a.pos - b.pos);

export const opponents = (st, c) => st.combatants.filter(o => o.side !== c.side && active(o));
export const allies = (st, c) => st.combatants.filter(o => o.side === c.side && o.id !== c.id && active(o));

export function nearestOpponent(st, c) {
    let best = null;
    for (const o of opponents(st, c)) if (!best || dist(c, o) < dist(c, best)) best = o;
    return best;
}

/** Move toward a target, stopping 1 yd from it. Returns yards moved. */
export function moveToward(c, t, yards) {
    const step = Math.max(0, Math.min(yards, dist(c, t) - 1));
    const dir = Math.sign(t.pos - c.pos) || 1;
    c.pos = round(c.pos + dir * step);
    return round(step);
}

/** Move directly away from `from`. Returns yards moved. */
export function moveAway(c, from, yards) {
    const dir = (from && Math.sign(c.pos - from.pos)) || (c.side === 'enemy' ? 1 : -1);
    const step = Math.max(0, yards);
    c.pos = round(c.pos + dir * step);
    return round(step);
}

/**
 * A spot on the line (an ability that can target anywhere): `yards` from `c` toward `toward` (past it when farther);
 * toward itself or nobody: toward its nearest opponent.
 */
export function spotPos(st, c, toward, yards) {
    const ref = toward && toward !== c ? toward : nearestOpponent(st, c);
    const dir = (ref && Math.sign(ref.pos - c.pos)) || (c.side === 'enemy' ? -1 : 1);
    return round(c.pos + dir * Math.max(0, Number(yards) || 0));
}

/** The spot an ability is aimed at, in yards from its user: null when it isn't aimed at a spot. */
export const spotOf = (w, step) => (w?.anywhere && step?.spot !== null && step?.spot !== undefined && step.spot !== '' && Number.isFinite(Number(step.spot)) ? Math.max(0, Number(step.spot)) : null);

/** Can `w` reach a spot `yards` away? */
export const spotInReach = (w, yards) => (w.ranged ? yards <= (w.range ?? 0) : yards <= Math.max(1, w.reach ?? 1));

export function inReach(c, w, t) {
    const d = dist(c, t);
    // melee reach: the weapon's, plus what a condition's form adds (rules.conditions[].reach: an enlarged one)
    return w.ranged ? d <= (w.range ?? 0) : d <= Math.max(1, (w.reach ?? 1) + formOf(c).reach);
}

export function clampYards(yards, move) {
    const y = Number(yards);
    return Number.isFinite(y) && y > 0 ? Math.min(y, move) : move;
}

const round = (n) => Math.round(n * 10) / 10;

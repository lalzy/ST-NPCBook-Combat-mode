import { active } from './state.js';
import { formOf } from './homebrew.js';
import { space } from './space.js';

/** Distance in yards between two combatants (the active space decides: engine/space.js). */
export const dist = (a, b) => space().distance(a, b);

/** Distance in yards from a combatant to a position (a spot an ability lands on, an area's center). */
export const distTo = (c, pos) => space().distanceTo(c, pos);

/** Where something that misses its spot by `yards` lands: { pos, text } (text: "short of", "past"…, read before "the spot"). */
export const scatter = (pos, yards) => space().scatter(pos, yards);

/** A position as text, for the log and the screen. */
export const posText = (pos) => space().posText(pos);

export const opponents = (st, c) => st.combatants.filter(o => o.side !== c.side && active(o));
export const allies = (st, c) => st.combatants.filter(o => o.side === c.side && o.id !== c.id && active(o));

export function nearestOpponent(st, c) {
    let best = null;
    for (const o of opponents(st, c)) if (!best || dist(c, o) < dist(c, best)) best = o;
    return best;
}

/** Move toward a target, stopping 1 yd from it. Returns yards moved. */
export const moveToward = (c, t, yards) => space().moveToward(c, t, yards);

/** Move directly away from `from`. Returns yards moved. */
export const moveAway = (c, from, yards) => space().moveAway(c, from, yards);

/** Move toward a position (a step's `to`), at most `yards`. Returns yards moved; null when the space can't. */
export const moveTo = (c, pos, yards) => (space().moveTo ? space().moveTo(c, pos, yards) : null);

/**
 * A spot (an ability that can target anywhere): `yards` from `c` toward `toward` (past it when farther);
 * toward itself or nobody: toward its nearest opponent.
 */
export function spotPos(st, c, toward, yards) {
    const ref = toward && toward !== c ? toward : nearestOpponent(st, c);
    return space().spot(c, ref, yards);
}

/** The spot an ability is aimed at, in yards from its user: null when it isn't aimed at a spot. */
export const spotOf = (w, step) => (w?.anywhere && step?.spot !== null && step?.spot !== undefined && step.spot !== '' && Number.isFinite(Number(step.spot)) ? Math.max(0, Number(step.spot)) : null);

/**
 * Is `c` in a wall that stands at `center` ({ thick, span, from }: attack field wallLine, `from` = where its user stood)?
 * The space's inWall decides (a line `thick` thick and `span` long, across the way from `from`); on the line, and in a
 * space without inWall, it is `thick` yards wide: within thick / 2 of the center.
 */
export const inWall = (c, center, wall) => (space().inWall ? !!space().inWall(c, center, wall) : distTo(c, center) <= (Number(wall?.thick) || 0) / 2);

/** Can `w` reach a spot `yards` away? */
export const spotInReach = (w, yards) => (w.ranged ? yards <= (w.range ?? 0) : yards <= Math.max(1, w.reach ?? 1));

/** Why `c` can't use `w` on `t` though it is in range (the space's line of sight, walls…): '' = nothing in the way. */
export const spaceBlocks = (c, w, t) => (space().blocked ? space().blocked(c, t, w) || '' : '');

export function inReach(c, w, t) {
    const d = dist(c, t);
    // melee reach: the weapon's, plus what a condition's form adds (rules.conditions[].reach: an enlarged one)
    const near = w.ranged ? d <= (w.range ?? 0) : d <= Math.max(1, (w.reach ?? 1) + formOf(c).reach);
    return near && !spaceBlocks(c, w, t);
}

export function clampYards(yards, move) {
    const y = Number(yards);
    return Number.isFinite(y) && y > 0 ? Math.min(y, move) : move;
}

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

/**
 * The spot an ability is aimed at: either a non-negative number of yards from its user (1D / ray distance) or a raw
 * space position object ({ x, y }, { q, r }…) for 2D tile targeting. null when it isn't aimed at a spot.
 */
export function spotOf(w, step) {
    if (!w?.anywhere || !step) return null;
    const raw = step.spotPos !== undefined && step.spotPos !== null ? step.spotPos : step.spot;
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw === 'object') return raw;
    return Number.isFinite(Number(raw)) ? Math.max(0, Number(raw)) : null;
}

/** Distance in yards from `a` to a spot (number = already yards; object = space position). */
export const spotDistance = (a, spot) => (typeof spot === 'number' ? spot : distTo(a, spot));

/**
 * Is `c` in a wall that stands at `center` ({ thick, span, from, dir?, end? }: attack field wallLine, `from` = where its user stood)?
 * The space's inWall decides (a line `thick` thick and `span` long, across the way from `from`); on the line, and in a
 * space without inWall, it is `thick` yards wide: within thick / 2 of the center.
 */
export const inWall = (c, center, wall) => (space().inWall ? !!space().inWall(c, center, wall) : distTo(c, center) <= (Number(wall?.thick) || 0) / 2);

const isXY = (p) => p && typeof p === 'object' && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y));

/**
 * Does guardian `g` protect target `t` from attacker `a`?
 * - If the active space defines `inGuardCone(a, g, t)`, it decides (for hex or custom grids).
 * - On the 1D line: `g` stands strictly between `a` and `t`.
 * - On a 2D `{ x, y }` grid without a custom hook: 90° cone (±45°) behind `g` away from `a`
 *   (so with E at (2,0) and G at (2,1), A1=(1,2), A2=(2,2), A3=(3,2) are protected, A4=(4,2) is not).
 */
export function inGuardCone(a, g, t) {
    if (!a || !g || !t || g === a || g === t) return false;
    if (space().inGuardCone) return !!space().inGuardCone(a, g, t);
    if (isXY(a.pos) && isXY(g.pos) && isXY(t.pos)) {
        const v1x = Number(g.pos.x) - Number(a.pos.x), v1y = Number(g.pos.y) - Number(a.pos.y);
        const v2x = Number(t.pos.x) - Number(g.pos.x), v2y = Number(t.pos.y) - Number(g.pos.y);
        const l1 = v1x * v1x + v1y * v1y, l2 = v2x * v2x + v2y * v2y;
        if (!l1 || !l2) return false;
        const dot = v1x * v2x + v1y * v2y;
        return dot > 0 && 2 * dot * dot >= l1 * l2 - 1e-9;
    }
    const d = (Number(t.pos) || 0) - (Number(a.pos) || 0);
    if (!d) return false;
    const e = (Number(g.pos) || 0) - (Number(a.pos) || 0);
    return Math.sign(e) === Math.sign(d) && Math.abs(e) < Math.abs(d);
}

/**
 * Is `c` inside a cone originating from `a` aimed toward `targetPos` with `{ radius, angle }` (angle in degrees, default 60°)?
 * - If the active space defines `inCone(a, targetPos, cone, c)`, it decides.
 * - On the 1D line: `c !== a`, in the direction of `targetPos` from `a`, within `radius` yards.
 * - On a 2D `{ x, y }` grid: `c !== a`, `dist(a, c) <= radius`, and angle from `a -> targetPos` to `a -> c` <= `angle / 2`.
 */
export function inCone(a, targetPos, cone, c) {
    if (!a || !c || c === a) return false;
    const radius = Math.max(0, Number(cone?.radius) || 0);
    const angle = Math.max(1, Number(cone?.angle) || 60);
    if (space().inCone) return !!space().inCone(a, targetPos, { radius, angle }, c);
    if (dist(a, c) > radius) return false;
    if (isXY(a.pos) && isXY(targetPos) && isXY(c.pos)) {
        const dx = Number(targetPos.x) - Number(a.pos.x), dy = Number(targetPos.y) - Number(a.pos.y);
        const cx = Number(c.pos.x) - Number(a.pos.x), cy = Number(c.pos.y) - Number(a.pos.y);
        const ld = Math.hypot(dx, dy), lc = Math.hypot(cx, cy);
        if (!ld || !lc) return lc === 0;
        const cosHalf = Math.cos((angle * Math.PI) / 360);
        return (dx * cx + dy * cy) / (ld * lc) >= cosHalf - 1e-9;
    }
    const d = (Number(targetPos) || 0) - (Number(a.pos) || 0);
    const e = (Number(c.pos) || 0) - (Number(a.pos) || 0);
    return d === 0 ? Math.abs(e) <= radius : (Math.sign(e) === Math.sign(d) || e === 0) && Math.abs(e) <= radius;
}

/**
 * The first active opponent on the ray from `a` toward `t` within `far` yards (used by Arcane Wave `firstInPath`).
 * - If the active space defines `firstInPath(st, a, t, far)`, it decides.
 * - On a 2D `{ x, y }` grid: opponents within `far` lying within 0.5 yd of the segment/ray `a -> t`, nearest first.
 * - On the 1D line: opponents in the direction of `t` within `far`, nearest first.
 */
export function rayFirstInPath(st, a, t, far) {
    if (space().firstInPath) return space().firstInPath(st, a, t, far) || null;
    const foes = st.combatants.filter(c => c !== a && c.side !== a.side && c.status === 'ok');
    if (isXY(a.pos) && isXY(t.pos)) {
        const dx = Number(t.pos.x) - Number(a.pos.x), dy = Number(t.pos.y) - Number(a.pos.y);
        const len = Math.hypot(dx, dy);
        if (!len) return foes.filter(c => dist(a, c) <= far).sort((p, q) => dist(a, p) - dist(a, q))[0] || null;
        const ux = dx / len, uy = dy / len;
        return foes.filter(c => {
            if (!isXY(c.pos) || dist(a, c) > far) return false;
            const cx = Number(c.pos.x) - Number(a.pos.x), cy = Number(c.pos.y) - Number(a.pos.y);
            const proj = cx * ux + cy * uy;
            if (proj < 0) return false;
            const perp = Math.abs(cx * uy - cy * ux);
            return perp <= 0.5 + 1e-9;
        }).sort((p, q) => dist(a, p) - dist(a, q))[0] || null;
    }
    const d = (Number(t.pos) || 0) - (Number(a.pos) || 0);
    return foes
        .filter(c => { const e = (Number(c.pos) || 0) - (Number(a.pos) || 0); return (d === 0 ? e === 0 : Math.sign(e) === Math.sign(d) || e === 0) && Math.abs(e) <= far; })
        .sort((p, q) => Math.abs(p.pos - a.pos) - Math.abs(q.pos - a.pos))[0] || null;
}

/** Teleport `c` directly to `pos` (ignoring obstacles) if within `yards`. Returns yards moved, or null if out of range. */
export function teleportTo(c, pos, yards) {
    if (space().teleport) return space().teleport(c, pos, yards);
    const d = distTo(c, pos);
    if (d > yards) return null;
    c.pos = structuredClone(pos);
    return Math.round(d * 10) / 10;
}

/** Can `c` flee the fight here? Uses `space().canFlee(st, c)` when provided (e.g. map edge tiles), else `escapeDist`. */
export const canFleeSpace = (st, c, escapeDist) => (space().canFlee ? !!space().canFlee(st, c) : opponents(st, c).every(o => dist(c, o) >= escapeDist));

/** Closest distance `other` came to `c` along a move from `from` to `to` (for 2D pass-through OA / Bridge-cover). */
export const minDistOnPath = (from, to, other) => (space().minDistOnPath ? Number(space().minDistOnPath(from, to, other)) : Math.min(distTo(other, from), distTo(other, to)));

/** Can `w` reach a spot `yards` away (or a 2D spot position from `actor`)? */
export function spotInReach(w, yardsOrSpot, actor = null) {
    const yards = typeof yardsOrSpot === 'number' ? yardsOrSpot : (actor ? distTo(actor, yardsOrSpot) : Infinity);
    return w.ranged ? yards <= (w.range ?? 0) : yards <= Math.max(1, w.reach ?? 1);
}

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

/**
 * The space a fight happens in: how far apart two combatants are, how they move, where a spot is. The engine never
 * reads a position itself: it asks the active space. Positions (combatant.pos, spots) are the space's own values,
 * plain JSON (they are saved with the fight); distances are always in yards.
 *
 * Built in: LINE, one line of positions in yards (pos is a number). Another extension can set its own space
 * (window.CombatMode.api.setSpace): a grid, hexes, zones… See extensions.md for the full contract.
 */
import { rollDie } from './dice.js';

const round = (n) => Math.round(n * 10) / 10;

export const LINE = {
    id: 'line',
    label: 'Line',
    distance: (a, b) => Math.abs(a.pos - b.pos),
    distanceTo: (c, pos) => Math.abs(c.pos - pos),
    moveToward(c, t, yards) {
        const step = Math.max(0, Math.min(yards, Math.abs(c.pos - t.pos) - 1));
        const dir = Math.sign(t.pos - c.pos) || 1;
        c.pos = round(c.pos + dir * step);
        return round(step);
    },
    moveAway(c, from, yards) {
        const dir = (from && Math.sign(c.pos - from.pos)) || (c.side === 'enemy' ? 1 : -1);
        const step = Math.max(0, yards);
        c.pos = round(c.pos + dir * step);
        return round(step);
    },
    moveTo(c, pos, yards) {
        const want = Number(pos);
        const step = Math.min(Math.max(0, yards), Math.abs(want - c.pos));
        c.pos = round(c.pos + (Math.sign(want - c.pos) || 0) * step);
        return round(step);
    },
    spot(c, ref, yards) {
        const dir = (ref && Math.sign(ref.pos - c.pos)) || (c.side === 'enemy' ? -1 : 1);
        return round(c.pos + dir * Math.max(0, Number(yards) || 0));
    },
    scatter(pos, yards) {
        const dir = rollDie(2) === 1 ? -1 : 1;
        return { pos: round(pos + dir * yards), text: dir < 0 ? 'short of' : 'past' };
    },
    posText: (pos) => `${round(Number(pos) || 0)}`,
    parsePos: (text) => Number(text) || 0,
};

let active = LINE;

/** The active space. */
export const space = () => active;

/** Make `provider` the active space (null: back to the line). Without posText / parsePos, positions show as JSON. */
export function setSpace(provider) {
    if (!provider) { active = LINE; return active; }
    active = { posText: (pos) => JSON.stringify(pos), parsePos: (text) => JSON.parse(text), ...provider };
    return active;
}

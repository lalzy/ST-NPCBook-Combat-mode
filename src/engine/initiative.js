/**
 * Turn order from the Combat rules (rules.initiative):
 *   side  your side, then the other (who starts is picked in the fight setup) — no order kept here
 *   stat  highest `stat` first: an attribute (by sheet name or role), or speed / move
 *   roll  the game system's dice + `stat` (its modifier in roll-over systems), rolled once when the fight starts
 * An ambush gives the ambushing side one turn before the order starts.
 * The order is played in turns: each turn is the next run of combatants with the same controller
 * (you or the LLM), so st.turnIds names who may act now and st.next says who plans it.
 */
import { rollDice, rollDie, sum } from './dice.js';
import { packOf, isOver, check, describeRoll, extendedDice, diceLabel } from './system.js';
import { log, active } from './state.js';
import { attrValue, attrRoll, attrName } from './effects.js';
import { turnHpRolls } from './dying.js';

export const byInitiative = (st) => st.rules?.initiative?.mode && st.rules.initiative.mode !== 'side';

function statOf(st, c, stat) {
    const s = String(stat || '').toLowerCase();
    if (s === 'speed') return { roll: Number(c.speed) || 0, score: Number(c.speed) || 0, label: 'speed' };
    if (s === 'move') return { roll: Number(c.move) || 0, score: Number(c.move) || 0, label: 'Move' };
    if (!s) return { roll: 0, score: 0, label: '' };
    return { roll: attrRoll(st, c, stat), score: attrValue(c, stat), label: attrName(c, stat, packOf(st)) };
}

/**
 * Turns by side with a `stat` (rules.initiative { mode: 'side', stat }): the side with the highest single score goes
 * first (a tie keeps `first`, the fight setup's pick). Returns 'player' | 'enemy', or null when it doesn't apply.
 */
export function sideStart(st, first) {
    const I = st.rules?.initiative || {};
    if ((I.mode || 'side') !== 'side' || !I.stat) return null;
    const best = { player: -Infinity, enemy: -Infinity };
    for (const c of st.combatants) if (c.side in best) best[c.side] = Math.max(best[c.side], statOf(st, c, I.stat).score);
    if (best.player === -Infinity || best.enemy === -Infinity) return null;
    const side = best.player === best.enemy ? (first === 'enemy' ? 'enemy' : 'player') : best.player > best.enemy ? 'player' : 'enemy';
    const label = statOf(st, st.combatants[0], I.stat).label || I.stat;
    st.turnLog.push(`Highest ${label}: yours ${best.player}, theirs ${best.enemy}. ${side === 'player' ? 'Your side' : 'Their side'} goes first.`);
    return side;
}

/**
 * Work out the order when the fight starts. ambush: 'player' | 'enemy' | '' (none).
 * Ties: the higher score, then your side.
 */
export function setupInitiative(st, ambush = '') {
    if (!byInitiative(st)) return;
    const { mode, stat } = st.rules.initiative;
    const p = packOf(st);
    const scores = {};
    const parts = [];
    for (const c of st.combatants) {
        const v = statOf(st, c, stat);
        if (mode === 'roll' && extendedDice(p)) {
            // custom faces / pools: the pack's own roll, its total is the score
            const r = check(st, isOver(st) ? v.roll : v.score);
            scores[c.id] = r.total;
            parts.push(`${c.id} ${describeRoll(r).replace(/ vs .*$/, '')}`);
        } else if (mode === 'roll') {
            const dice = rollDice(p.dice.count, p.dice.die);
            const add = isOver(st) ? v.roll : v.score;
            scores[c.id] = sum(dice) + add;
            parts.push(`${c.id} ${dice.join(' + ')}${add ? ` ${add > 0 ? '+' : '-'} ${Math.abs(add)}` : ''} = ${scores[c.id]}`);
        } else {
            scores[c.id] = v.score;
            parts.push(`${c.id} ${v.score}`);
        }
        c.initiative = scores[c.id];
    }
    // ties: the higher stat, then the rules' tie-break (initiative.ties)
    const ties = st.rules.initiative.ties || 'side';
    const rolloff = {};
    if (ties === 'roll') for (const c of st.combatants) rolloff[c.id] = rollDie(1000);
    const tieBreak = (a, b) => (ties === 'roll' ? rolloff[b.id] - rolloff[a.id] : ties === 'order' ? 0 : (a.side === 'player' ? 0 : 1) - (b.side === 'player' ? 0 : 1));
    const order = [...st.combatants].sort((a, b) => (scores[b.id] - scores[a.id])
        || (statOf(st, b, stat).score - statOf(st, a, stat).score)
        || tieBreak(a, b)).map(c => c.id);
    const label = mode === 'roll' ? `${diceLabel(p)}${stat ? ` + ${stat}` : ''}` : stat || 'order';
    log(st, `Initiative (${label}): ${parts.join(', ')}`);
    const ambushers = ambush ? order.filter(id => st.combatants.find(c => c.id === id)?.side === ambush) : [];
    if (ambushers.length) log(st, `Ambush: ${ambushers.join(', ')} act${ambushers.length === 1 ? 's' : ''} first`);
    st.init = { order, script: [...ambushers, ...order], pos: 0, ambush: ambushers.length > 0 };
    advance(st, true);
}

/**
 * Move to the next turn in the order: skip combatants out of the fight (downed ones make their low-HP 'turn'
 * rolls as their place comes up), then take the run of active combatants with the same controller.
 */
export function advance(st, first = false) {
    const I = st.init;
    if (!I) return;
    const get = (id) => st.combatants.find(c => c.id === id);
    for (let guard = 0; guard < 3; guard++) {
        while (I.pos < I.script.length) {
            const c = get(I.script[I.pos]);
            if (c && active(c)) break;
            if (c && c.status === 'down' && !first) turnHpRolls(st, c);
            I.pos += 1;
        }
        if (I.pos < I.script.length) break;
        // end of the order: a new round
        I.script = [...I.order];
        I.pos = 0;
        if (!first) st.round += 1;
        first = false;
    }
    const lead = get(I.script[I.pos]);
    if (!lead) { st.turnIds = []; return; }
    const ids = [];
    while (I.pos < I.script.length) {
        const c = get(I.script[I.pos]);
        if (c && active(c)) {
            if (c.controller !== lead.controller) break;
            if (!ids.includes(c.id)) ids.push(c.id);
        } else if (c && c.status === 'down' && ids.length) {
            turnHpRolls(st, c);
        }
        I.pos += 1;
    }
    st.turnIds = ids;
    st.next = lead.controller === 'user' ? 'player' : 'enemy';
}

/** Who acts now, in words: "kara, bob" (null when turns go by side). */
export const actingNow = (st) => (byInitiative(st) && Array.isArray(st.turnIds) ? st.turnIds.join(', ') : null);

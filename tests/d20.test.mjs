// The same engine with the Generic d20 pack: roll over, armor class instead of defense rolls, natural 20 / 1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../src/core/rules.js';
import { buildCombatant, assignIds } from '../src/engine/combatants.js';
import { createCombat } from '../src/engine/state.js';
import { packFor } from '../src/engine/system.js';
import { forceDice, clearForcedDice } from '../src/engine/dice.js';
import { playerAction, startPlayerTurn, setReview } from '../src/engine/turns.js';
import { defenseNumber, afterHpChange } from '../src/engine/resolve.js';
import { buildPrompt } from '../src/llm/prompt.js';
import { parseReply } from '../src/llm/parse.js';
import { validateReview } from '../src/engine/validate.js';
import { proposeCheck, narrativeAction, checkTarget } from '../src/engine/narrative.js';

const byId = (st, id) => st.combatants.find(c => c.id === id);

const FIGHTER = {
    key: 'npcbook:kara', name: 'Kara (you)', hp: 14, move: 6, dr: 0, ac: 16,
    attrs: { Str: 16, Dex: 12, Con: 14, Int: 10, Will: 12 },
    rollables: [{ group: 'Skills', name: 'Intimidation', target: 4 }],
    combat: [
        { group: 'Attack', name: 'Longsword Attack', target: 5 },
        { group: 'Damage', kind: 'damage', name: 'Longsword Damage', n: 1, sides: 8, add: 0, type: 'slashing', mult: 1.5 },
    ],
};
const GOBLIN = {
    key: 'npcbook:gob', name: 'Goblin', hp: 9, move: 6, dr: 2,
    attrs: { Str: 8, Dex: 14, Will: 8 },
    combat: [
        { group: 'Attack', name: 'Scimitar Attack', target: 4 },
        { group: 'Damage', kind: 'damage', name: 'Scimitar Damage', n: 1, sides: 6, add: 0, type: 'slashing' },
        { group: 'Defense', name: 'Dodge', target: 9 },
    ],
};

function d20Combat(rules = {}) {
    const r = normalizeRules(rules);
    const pack = packFor(r, 'generic-d20');
    const entries = assignIds([
        { name: FIGHTER.name, ch: FIGHTER, side: 'player', controller: 'user', pos: 0 },
        { name: GOBLIN.name, ch: GOBLIN, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, r, pack));
    const st = createCombat({ title: 'Ambush', scene: 'Road', combatants, rules: r, pack, first: 'player' });
    setReview(st, validateReview(st, parseReply('NARRATION:\nGo.\nREACTIONS:\n- goblin if_attacked -> attack', st)));
    startPlayerTurn(st);
    return st;
}

test('d20: stats are read by role, armor class worked out when the sheet has none', () => {
    const st = d20Combat();
    const g = byId(st, 'goblin');
    assert.equal(g.stats.agility, 14);
    assert.equal(g.statNames.agility, 'Dex');
    assert.deepEqual(g.defenses, [], 'no defense rolls in an armor-class system');
    assert.equal(defenseNumber(st, g), 10 + 2 + 2, 'base 10 + Dex modifier 2 + armor 2');
    assert.equal(defenseNumber(st, byId(st, 'kara')), 16, "the sheet's own AC");
});

test('d20: a hit is d20 + bonus against AC, no defense prompt, armor does not soak, Str adds to damage', () => {
    const st = d20Combat();
    forceDice(10, 1); // 10 + 5 = 15 vs AC 14 → hit; 1d8: 1 + Str 3 = 4
    playerAction(st, { actor: 'kara', action: 'attack', target: 'goblin' });
    clearForcedDice();
    assert.equal(st.pending, null, 'nobody is asked to defend');
    assert.ok(st.turnLog.some(l => /10 \+ 5 = 15 vs AC 14 · success by 1/.test(l)), st.turnLog.join('\n'));
    assert.ok(st.turnLog.some(l => /Damage 1d8\+3 slashing: 1 \+ 3 = 4 → 4 damage/.test(l)), st.turnLog.join('\n'));
    assert.equal(byId(st, 'goblin').hp, 5, 'no wound multiplier, no armor soak in this pack');
    assert.ok(st.turnLog.some(l => /goblin reacts \(pre-planned, if attacked\): attack/.test(l)), 'a planned counterattack still fires');
});

test('d20: a miss, and a natural 20 doubles the damage dice', () => {
    let st = d20Combat();
    forceDice(8);
    playerAction(st, { actor: 'kara', action: 'attack', target: 'goblin' });
    assert.equal(byId(st, 'goblin').hp, 9);
    st = d20Combat();
    forceDice(20, 4, 5);
    playerAction(st, { actor: 'kara', action: 'attack', target: 'goblin' });
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /critical success/.test(l)));
    assert.ok(st.turnLog.some(l => /Damage 2d8\+3 slashing \(critical: dice doubled\): 4 \+ 5 \+ 3 = 12/.test(l)), st.turnLog.join('\n'));
});

test('d20: death threshold is a Combat rule, not part of the pack', () => {
    const st = d20Combat({ deathAtHp: '-10' });
    const g = byId(st, 'goblin');
    g.hp = -9; afterHpChange(st, g, 9);
    assert.equal(g.status, 'down');
    g.hp = -10; afterHpChange(st, g, -9);
    assert.equal(g.status, 'dead');
});

test('d20: the LLM prompt shows AC and offers no defense reactions', () => {
    const st = d20Combat();
    const p = buildPrompt(st);
    assert.match(p, /goblin \(Goblin\) · YOURS · ok · HP 9\/9 · Move 6 · AC 14/);
    assert.match(p, /\[Defenses\] none: attacks are rolled against the target's AC/);
    const rv = validateReview(st, parseReply('NARRATION: x\nREACTIONS:\n- goblin if_attacked -> dodge', st));
    // the d20 pack names no defenses, so "dodge" is not a defense of this game: an unknown action
    assert.ok(rv.reactions[0].flags.some(f => f.level === 'error' && /Unknown action "dodge"/.test(f.msg)));
});

test('d20: free-form contest rolls d20 + modifiers against the normal DC, resisted with a stat modifier', () => {
    const st = d20Combat();
    const ck = proposeCheck(st, 'kara', 'goblin', 'I demand it surrender');
    assert.equal(ck.roll.name, 'Intimidation');
    assert.equal(ck.resist.name, 'Will');
    assert.equal(ck.resist.value, -1, 'Will 8 → -1');
    assert.equal(ck.caps.situation, 5);
    const total = checkTarget(ck);
    forceDice(15, 2); // kara: 15 + total vs 15; goblin: 2 - 1 vs 15 fails
    narrativeAction(st, ck);
    clearForcedDice();
    assert.ok(st.turnLog.some(l => new RegExp(`→ \\+?${total} vs DC 15`).test(l)), st.turnLog.join('\n'));
    assert.equal(byId(st, 'goblin').status, 'surrendered');
});

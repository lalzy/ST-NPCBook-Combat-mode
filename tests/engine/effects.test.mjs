import { packFor } from '../../src/engine/system.js';
import { withOldActions } from '../fixtures/old-actions.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOB, SPEARMAN } from '../fixtures.mjs';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { parseReply } from '../../src/llm/parse.js';
import { validateReview } from '../../src/engine/validate.js';
import { playerAction, startPlayerTurn, endTurn, setReview, runPlan, addManualCondition, removeManualCondition } from '../../src/engine/turns.js';
import { buildPrompt } from '../../src/llm/prompt.js';
import { condMod, isStunned } from '../../src/engine/effects.js';
import { execStep } from '../../src/engine/resolve.js';

const byId = (st, id) => st.combatants.find(c => c.id === id);
const ab = (name, extra) => ({ group: 'Abilities', kind: 'roll', name, target: 14, ability: 'spell', attack: true, ranged: true, range: 1000, reach: null, cost: 0, use: 'ranged', hits: 'direct', ...extra });
/** What the cleric's abilities do: effects of the rules (the effects library), never built into the engine. */
const EFFECTS = [
    { name: 'mend', params: ['dice'], heal: '{dice}', text: 'heals {dice}' },
    { name: 'daze', condition: 'Dazed', conditions: [{ name: 'Dazed', turns: 1, noActions: true, mods: { defense: '-2' } }] },
    { name: 'hex', condition: 'Hexed', conditions: [{ name: 'Hexed', turns: 2, mods: { defense: '-3' } }] },
    { name: 'bless', condition: 'Blessed', conditions: [{ name: 'Blessed', turns: 2, mods: { all: '2' } }] },
    { name: 'iron-skin', condition: 'Iron skin', conditions: [{ name: 'Iron skin', turns: 3, mods: { dr: '3' } }] },
    { name: 'disarm', disarm: true },
];
const fx = (name, from, ...args) => ({ name, args, from, row: 'ability' });

/** A healer on the player side, shaped like NPC Book Character Sheet output: its abilities' effects come as macros. */
const CLERIC = {
    key: 'npcbook:cleric', name: 'Ansel', hp: 10, fp: 12, move: 5, dr: 0,
    attrs: { Str: 10, Dex: 10, Int: 13, Con: 11, Will: 13, Per: 13 },
    combat: [
        ab('Minor Healing', { aim: 'ally', cost: 2 }),
        ab('Bless', { aim: 'ally' }),
        ab('Daze', { aim: 'enemy', resist: 'Con', hits: 'roll', range: 20 }),
        ab('Curse', { aim: 'enemy', resist: 'Will' }),
        ab('Snatch', { aim: 'enemy' }),
        ab('Iron Skin', { aim: 'self' }),
        ab('Illusion', { aim: 'any', effect: 'a phantom wall appears' }),
        { group: 'Defense', kind: 'roll', name: 'Dodge', target: 8 },
    ],
    macros: [fx('mend', 'Minor Healing', '1d6+1'), fx('bless', 'Bless'), fx('daze', 'Daze'), fx('hex', 'Curse'), fx('disarm', 'Snatch'), fx('iron-skin', 'Iron Skin')],
};
const GOBLIN = { ...SPEARMAN, attrs: { Con: 10, Will: 9 } };

function makeCombat() {
    const rules = normalizeRules(withOldActions({ macros: EFFECTS }));
    const entries = assignIds([
        { name: BOB.name, ch: BOB, side: 'player', controller: 'user', pos: 0 },
        { name: CLERIC.name, ch: CLERIC, side: 'player', controller: 'user', pos: 0 },
        { name: GOBLIN.name, ch: GOBLIN, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const st = createCombat({ title: 't', scene: '', combatants: entries.map(e => buildCombatant(e.ch, e, rules, packFor(rules, 'classic-3d6'))), rules, pack: packFor(rules, 'classic-3d6'), first: 'player' });
    startPlayerTurn(st);
    return st;
}
const act = (st, step) => { byId(st, step.actor).acted = false; playerAction(st, step); clearForcedDice(); };

test('effect abilities are read from the sheet', () => {
    const st = makeCombat();
    const ansel = byId(st, 'ansel');
    assert.equal(ansel.weapons.length, 7);
    const heal = ansel.weapons.find(w => w.name === 'Minor Healing');
    assert.deepEqual([heal.aim, heal.use, heal.hits, heal.hb.heal], ['ally', 'ranged', 'direct', '1d6+1']);
    assert.equal(heal.damage, null);
    assert.equal(byId(st, 'goblin').attrs.Con, 10);
});

test('heal: no defense, picks the hurt ally, capped at max HP, revives the downed', () => {
    const st = makeCombat();
    const bob = byId(st, 'bob');
    bob.hp = 0; bob.status = 'down';
    forceDice(3, 3, 3, 5); // roll 9 vs 14, heal 1d+1 = 6
    act(st, { actor: 'ansel', action: 'cast', weapon: 'Minor Healing' });
    assert.equal(bob.hp, 6);
    assert.equal(bob.status, 'ok');
    assert.equal(byId(st, 'ansel').fp, 10);
    forceDice(3, 3, 3, 6);
    act(st, { actor: 'ansel', action: 'cast', target: 'bob', weapon: 'Minor Healing' });
    assert.equal(bob.hp, 12); // capped at 12
    assert.ok(st.turnLog.some(l => /back on their feet/.test(l)));
});

test('heal cannot be thrown at an enemy', () => {
    const st = makeCombat();
    act(st, { actor: 'ansel', action: 'cast', target: 'goblin', weapon: 'Minor Healing' });
    assert.ok(st.turnLog.some(l => /no valid target \(goblin\)/.test(l)));
});

test('stun: resisted by Con in a opposed roll, stunned loses its action, wears off after its own turn', () => {
    const st = makeCombat();
    // Daze is ranged: 9 vs 14 hits (margin 5); goblin dodge 18 fails; Con 10 resist 6 = success by 4 < 5 → stunned
    forceDice(3, 3, 3, 6, 6, 6, 2, 2, 2);
    act(st, { actor: 'ansel', action: 'cast', target: 'goblin', weapon: 'Daze' });
    const gob = byId(st, 'goblin');
    assert.ok(isStunned(gob));
    assert.equal(condMod(gob, 'defense'), -2);
    endTurn(st); // player turn ends: the goblin's stun doesn't count down yet
    assert.ok(isStunned(gob));
    st.next = 'enemy';
    const rv = validateReview(st, parseReply('PLAN:\n- goblin attack bob with spear\nREACTIONS:\n- goblin if_attacked -> dodge', st));
    assert.ok(rv.steps[0].flags.some(f => /stunned/.test(f.msg)));
    setReview(st, rv);
    runPlan(st);
    assert.ok(st.turnLog.some(l => /goblin is stunned and loses this action/.test(l)));
    endTurn(st);
    assert.ok(!isStunned(gob));
    assert.ok(st.transcript.at(-1).text.includes('goblin: Dazed wears off'), st.transcript.at(-1).text);
});

test('stun resisted when the target wins the contest', () => {
    const st = makeCombat();
    forceDice(4, 4, 4, 6, 6, 6, 1, 1, 1); // margin 2; resist 3 vs 10 = margin 7 → resisted
    act(st, { actor: 'ansel', action: 'cast', target: 'goblin', weapon: 'Daze' });
    assert.ok(!isStunned(byId(st, 'goblin')));
    assert.ok(st.turnLog.some(l => /resisted$/.test(l)));
});

test('debuff lowers defenses, buff raises attacks, self buff adds DR', () => {
    const st = makeCombat();
    forceDice(3, 3, 3, 6, 6, 6); // curse 9 vs 14, Will 9 resist 18 fails
    act(st, { actor: 'ansel', action: 'cast', target: 'goblin', weapon: 'Curse' });
    assert.equal(condMod(byId(st, 'goblin'), 'defense'), -3);
    forceDice(3, 3, 3);
    act(st, { actor: 'ansel', action: 'cast', target: 'bob', weapon: 'Bless' });
    assert.equal(condMod(byId(st, 'bob'), 'attack'), 2);
    assert.equal(condMod(byId(st, 'bob'), 'dr'), 0);
    // Bob attacks at 14+2 = 16; goblin blocks 10-3 = 7
    forceDice(6, 5, 4, 3, 3, 2, 1, 1, 1);
    act(st, { actor: 'bob', action: 'attack', target: 'goblin' });
    assert.ok(st.turnLog.some(l => /bob Broadsword \(swing\) → goblin \(\+2\): 6 \+ 5 \+ 4 = 15 vs 14 \(Broadsword \(swing\)\) \+ 2 \(Blessed\) = 16/.test(l)), st.turnLog.join('\n'));
    assert.ok(st.turnLog.some(l => /= 8 vs 10 \(Block \(Shield\)\) - 3 \(Hexed\) = 7 · failure/.test(l)), st.turnLog.join('\n'));
    forceDice(3, 3, 3);
    act(st, { actor: 'ansel', action: 'cast', weapon: 'Iron Skin' });
    assert.equal(condMod(byId(st, 'ansel'), 'dr'), 3);
    assert.match(buildPrompt(st), /conditions: Blessed[^\n]*\+2 all/);
});

test('disarm drops the best weapon and its parry; ready picks it back up', () => {
    const st = makeCombat();
    forceDice(3, 3, 3);
    act(st, { actor: 'ansel', action: 'cast', target: 'goblin', weapon: 'Snatch' });
    const gob = byId(st, 'goblin');
    assert.equal(gob.weapons.length, 0);
    assert.equal(gob.disarmed.length, 1);
    assert.match(buildPrompt(st), /dropped: Spear/);
    st.phase = 'running';
    execStep(st, { actor: 'goblin', action: 'ready' }, 'plan');
    assert.equal(gob.weapons[0].name, 'Spear');
});

test('no automatic effect: the roll is made and the narration decides', () => {
    const st = makeCombat();
    forceDice(3, 3, 3);
    act(st, { actor: 'ansel', action: 'cast', target: 'goblin', weapon: 'Illusion' });
    assert.ok(st.turnLog.some(l => /Illusion → goblin works: a phantom wall appears · no automatic effect/.test(l)));
});

test('LLM: "heals" with an ally ability targets the ally; manual conditions', () => {
    const st = makeCombat();
    st.combatants.forEach(c => { c.controller = c.side === 'player' ? 'llm' : 'user'; c.side = c.side === 'player' ? 'enemy' : 'player'; });
    st.next = 'enemy';
    const rv = validateReview(st, parseReply('PLAN:\n- ansel heals bob with minor healing\n- ansel casts daze at goblin\nREACTIONS:\n- ansel if_attacked -> dodge', st));
    assert.deepEqual(rv.steps.map(s => [s.actor, s.action, s.target]), [['ansel', 'cast', 'bob'], ['ansel', 'cast', 'goblin']]);
    assert.ok(rv.steps.every(s => !s.flags.some(f => f.level === 'error')));
    assert.match(buildPrompt(st), /Minor Healing \(spell, [^)]*on ally, no defense[^)]*2 FP\)/);

    addManualCondition(st, 'goblin', { name: 'Blinded', kind: 'debuff', stat: 'attack', mod: -6, turns: 2 });
    assert.equal(condMod(byId(st, 'goblin'), 'attack'), -6);
    removeManualCondition(st, 'goblin', 0);
    assert.equal(condMod(byId(st, 'goblin'), 'attack'), 0);
});

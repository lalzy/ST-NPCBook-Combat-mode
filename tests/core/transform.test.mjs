// Transformations (a condition with a race: Bear form, Crow form, Shade form) and unarmed attacks that need a free hand.
// Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { putCondition, endConditions, tickConditions } from '../../src/engine/effects.js';
import { isReady } from '../../src/engine/lookup.js';
import { endFight } from '../../src/engine/scenario.js';
import { hooks } from '../../src/engine/hooks.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const plain = (name, opts = {}, macros = []) => ({ ...soldier(name, opts), macros });
const mage = (name) => ({ ...plain(name, {}, [{ name: 'bear-form', args: [], from: 'Bear Form', row: 'ability' }]),
    combat: [...soldier(name).combat, { group: 'Abilities', kind: 'roll', name: 'Bear Form', target: 70, ability: 'spell', attack: true, use: 'ranged', aim: 'self', range: 0, hits: 'auto', cost: 2, resource: 'Fatigue' }] });
// the sheet's answer: the mage as a bear (20 HP, 30 Fatigue, claws, no sword, no spells)
const bear = (name) => ({
    key: `npcbook:${name}`, name, hp: 20, fp: 30, move: 7, speed: 10, ac: 0, dr: 0, attrs: { Body: 8, Mind: 3, Personality: 5 },
    resources: [{ name: 'Fatigue', max: 30 }], rollables: [{ group: 'Skills & spells', name: 'Brawling', target: 55 }],
    combat: [{ group: 'Abilities', kind: 'roll', name: 'Claws', target: 55, ability: 'innate', attack: true, use: 'melee', aim: 'enemy', reach: 1, hits: 'roll' },
        { group: 'Damage', kind: 'damage', name: 'Claws Damage', n: 1, sides: 8, add: 0, type: 'cut', mult: 1, ability: 'innate' }],
    macros: [], held: { primary: '', off: '' }, holdable: [],
});

function duel(a, b) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const st = createCombat({ title: 'Duel', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const logOf = (st) => st.turnLog.join('\n');
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return logOf(st); };

test('Bear form makes the caster a bear: its body is the sheet\'s bear form, health and Fatigue carried over as a share', () => {
    hooks.form = (c, race) => (race === 'Bear' ? bear(c.name) : null);
    const st = duel(mage('ash'), plain('bo'));
    const ash = by(st, 'ash');
    ash.hp = 5; // 5/10
    const l = act(st, { action: 'cast', target: 'ash', weapon: 'Bear Form' }, 5);
    assert.ok(ash.shape, l);
    assert.equal(ash.shape.race, 'Bear');
    assert.deepEqual([ash.hp, ash.maxHp], [10, 20], l); // 50%
    // 15 - 2 (the spell) = 13 of 15 → 26 of 30
    assert.deepEqual([ash.fp, ash.maxFp], [26, 30], l);
    // its sword and spells are gone; the claws are there
    assert.ok(ash.weapons.some(w => w.name === 'Claws'));
    assert.ok(!ash.weapons.some(w => w.name === 'Sword Attack' || w.name === 'Bear Form'));
    // a hit takes it to 5/20 (25%); cancelling: 2/10 (rounded down)
    ash.hp = 5;
    act(st, { action: 'revert' });
    assert.ok(!ash.shape, logOf(st));
    assert.deepEqual([ash.hp, ash.maxHp], [2, 10], logOf(st));
    assert.ok(ash.weapons.some(w => w.name === 'Sword Attack'));
    assert.ok(!ash.conditions.some(x => x.name === 'Bear form'));
    hooks.form = null;
});

test('back from a form: at least 1 HP and 1 Fatigue; a form beaten down goes back as it is; the fight\'s end changes it back', () => {
    hooks.form = (c, race) => (race === 'Bear' ? bear(c.name) : null);
    let st = duel(mage('ash'), plain('bo'));
    let ash = by(st, 'ash');
    putCondition(st, ash, ash, 'Bear form');
    ash.hp = 1; ash.fp = 1; // 5% and 3%
    endConditions(st, ash, 'Bear form');
    assert.deepEqual([ash.hp, ash.fp], [1, 1]);
    // the form wears off after its 5 turns
    putCondition(st, ash, ash, 'Bear form');
    for (let i = 0; i < 6; i++) tickConditions(st, 'player');
    assert.ok(!ash.shape, logOf(st));
    // beaten down: no minimum
    st = duel(mage('ash'), plain('bo'));
    ash = by(st, 'ash');
    putCondition(st, ash, ash, 'Bear form');
    ash.hp = 0;
    tickConditions(st, 'enemy');
    assert.ok(!ash.shape);
    assert.equal(ash.hp, 0);
    // the fight ends: back in its own body (that is what goes back to the sheet)
    st = duel(mage('ash'), plain('bo'));
    ash = by(st, 'ash');
    putCondition(st, ash, ash, 'Bear form');
    endFight(st, 'test');
    assert.ok(!ash.shape);
    assert.equal(ash.maxHp, 10);
    hooks.form = null;
});

test('what was on it before the form stays (its turns not renewed); no sheet for that race: nothing happens', () => {
    hooks.form = (c, race) => (race === 'Bear' ? bear(c.name) : null);
    const st = duel(mage('ash'), plain('bo'));
    const ash = by(st, 'ash');
    putCondition(st, ash, ash, 'Blessed');
    const left = ash.conditions.find(x => x.name === 'Blessed').turns;
    putCondition(st, ash, ash, 'Bear form');
    assert.equal(ash.conditions.find(x => x.name === 'Blessed').turns, left);
    hooks.form = null;
    const st2 = duel(mage('ash'), plain('bo'));
    const a2 = by(st2, 'ash');
    st2.turnLog = [];
    assert.equal(putCondition(st2, a2, a2, 'Crow form'), null);
    assert.match(logOf(st2), /can't become a Bird/);
    assert.ok(!a2.shape && !a2.conditions.some(x => x.name === 'Crow form'));
});

test('Cancel transformation is free, and only offered to (and done by) one that is transformed', () => {
    const st = duel(mage('ash'), plain('bo'));
    assert.equal(st.rules.economy.costs.revert, 'free');
    const l = act(st, { action: 'revert' });
    assert.match(l, /ash is not transformed/);
});

test('unarmed needs a free hand (Core rules: no kicks): not with a two-handed bow, yes with a one-handed sword', () => {
    const fists = (ch) => ({ ...ch, combat: [...ch.combat, { group: 'Attack', kind: 'roll', name: 'Unarmed', target: 25, unarmed: true, use: 'melee', reach: 1 },
        { group: 'Damage', kind: 'damage', name: 'Unarmed Damage', n: 1, sides: 3, add: 0, type: 'blunt', mult: 1 }] });
    const archer = fists({ ...plain('ash'), holdable: [{ name: 'Sword', hands: 2 }] });
    let st = duel(archer, plain('bo'));
    const u = (s) => by(s, 'ash').weapons.find(w => w.unarmed);
    assert.equal(isReady(st.rules, by(st, 'ash'), u(st)), false);
    assert.match(act(st, { action: 'attack', target: 'bo', weapon: 'Unarmed' }, 5), /no free hand/);
    st = duel(fists(plain('ash')), plain('bo'));
    assert.equal(isReady(st.rules, by(st, 'ash'), u(st)), true);
    // rules without it: unarmed is always there
    st.rules.held.unarmedNeedsHand = false;
    by(st, 'ash').inHand = { primary: 'Sword', off: 'Sword' };
    assert.equal(isReady(st.rules, by(st, 'ash'), u(st)), true);
});

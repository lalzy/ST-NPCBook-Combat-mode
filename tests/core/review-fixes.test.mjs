// Fixes from the balance review: reaction tables are standing orders, not free actions; counter-spell needs an unused
// action; Fatigue costs on rolls (spells excepted). Every name here is made up. (Bear form: transform.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction, setReview, runPlan, endTurn } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { leftOf, pay } from '../../src/engine/economy.js';
import { condMod, endConditions } from '../../src/engine/effects.js';
import { fatigueCheck } from '../../src/engine/resolve.js';
import { reactionsFor } from '../../src/reactions/table.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const plain = (name, opts = {}, macros = []) => ({ ...soldier(name, opts), macros });
const spell = (ch, name, fx, args, row = {}) => ({ ...ch, macros: [...ch.macros, { name: fx, args, from: name, row: 'ability' }],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 60, ability: 'spell', attack: true, use: 'ranged', aim: 'enemy', range: 20, hits: 'direct', cost: 1, resource: 'Fatigue', ...row }] });

function duel(a, b, { table = [] } = {}) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const st = createCombat({ title: 'Duel', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack,
        reactions: reactionsFor({ list: table }, 'bo') });
    startPlayerTurn(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const logOf = (st) => st.turnLog.join('\n');
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return logOf(st); };

test('a reaction table row is no free action: it pays its step from what the actor left unused on its own turn', () => {
    const flee = [{ trigger: 'if_hp_below', value: 5, action: 'flee' }];
    // its own turn spent (attack + move): HP below 5 and nothing left to flee with
    let st = duel(plain('ash'), plain('bo'), { table: flee });
    const bo = by(st, 'bo');
    bo.hp = 6;
    pay(st.rules, bo, 'primary'); pay(st.rules, bo, 'minor');
    act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 10, 1); // a hit: 1 + 2 = 3
    assert.ok(bo.hp < 5, logOf(st));
    assert.match(logOf(st), /bo has no minor action left .* can't react with flee/, logOf(st));
    assert.equal(bo.status, 'ok');
    assert.equal(bo.pos, 1, 'it stays where it is');
    // a minor action left unused: it flees with it, and it is gone
    st = duel(plain('ash'), plain('bo'), { table: flee });
    by(st, 'bo').hp = 6;
    pay(st.rules, by(st, 'bo'), 'primary');
    act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 10, 1, 99); // 99: ash's opportunity attack as it runs misses
    assert.match(logOf(st), /bo flees/, logOf(st));
    assert.deepEqual(leftOf(st.rules, by(st, 'bo')), { primary: 0, minor: 0, tail: 0 });
});

test("the LLM side keeps what it left unused through your turn (its actions don't come back when your turn starts)", () => {
    const st = duel(plain('ash'), plain('bo'));
    endTurn(st);
    setReview(st, { steps: [{ actor: 'bo', action: 'attack', target: 'ash', weapon: 'Sword Attack' }], reactions: [], narration: '' });
    forceDice(99); runPlan(st); clearForcedDice();
    assert.deepEqual(leftOf(st.rules, by(st, 'bo')), { primary: 0, minor: 1, tail: 0 }, logOf(st));
    endTurn(st);
    startPlayerTurn(st);
    assert.deepEqual(leftOf(st.rules, by(st, 'bo')), { primary: 0, minor: 1, tail: 0 });
    assert.deepEqual(leftOf(st.rules, by(st, 'ash')), { primary: 1, minor: 1, tail: 0 });
});

test('counter-spell needs an action left unused from its own turn, and spends it', () => {
    const mage = (name) => spell(plain(name, {}, [{ name: 'counter-spell', args: [], from: 'Counter-spell', row: 'ability' }]), 'Counter-spell', 'counter-spell', [], { aim: 'self', range: 0 });
    // it has an action: the Bolt is countered
    let st = duel(spell(plain('ash'), 'Bolt', 'damage', ['1d4'], { hits: 'auto' }), mage('bo'));
    act(st, { action: 'cast', target: 'bo', weapon: 'Bolt' }, 5, 10);
    assert.match(logOf(st), /bo reacts: Counter-spell \(1 minor, 3 Fatigue, \d+\/\d+ left this turn\)/, logOf(st));
    assert.equal(by(st, 'bo').hp, 10, logOf(st));
    assert.deepEqual(leftOf(st.rules, by(st, 'bo')), { primary: 1, minor: 0, tail: 0 }, 'its minor action is spent on it');
    // every action spent: no counter-spell, the Bolt lands
    st = duel(spell(plain('ash'), 'Bolt', 'damage', ['1d4'], { hits: 'auto' }), mage('bo'));
    pay(st.rules, by(st, 'bo'), 'primary'); pay(st.rules, by(st, 'bo'), 'minor');
    act(st, { action: 'cast', target: 'bo', weapon: 'Bolt' }, 3);
    assert.doesNotMatch(logOf(st), /Counter-spell/, logOf(st));
    assert.equal(by(st, 'bo').hp, 7, logOf(st));
});

test('Fatigue costs on rolls: 50% -15, 75% -30, 90% -50 (attacks, skills, resists, reactions; not Defense, not spells)', () => {
    const st = duel(spell(plain('ash'), 'Bolt', 'damage', ['1d4']), plain('bo'));
    const ash = by(st, 'ash'); // max Fatigue 15
    const at = (used) => { ash.fp = 15 - used; fatigueCheck(st, ash); return [condMod(ash, 'attack'), condMod(ash, 'reaction'), condMod(ash, 'skill'), condMod(ash, 'defense')]; };
    assert.deepEqual(at(7), [0, 0, 0, 0]);
    assert.deepEqual(at(8), [-15, -15, -15, 0]);
    assert.deepEqual(at(12), [-30, -30, -30, 0]);
    assert.deepEqual(at(14), [-50, -50, -50, 0]);
    // a spell is never slowed by it
    at(14);
    const bolt = ash.weapons.find(w => w.name === 'Bolt');
    const sword = ash.weapons.find(w => w.name === 'Sword Attack');
    assert.equal(condMod(ash, 'attack', bolt), 0);
    assert.equal(condMod(ash, 'attack', sword), -50);
    // its reactions roll with it: a parry at Sword 50 (45 on the reaction curve) - 15
    const st2 = duel(plain('ash'), soldier('bo'));
    by(st2, 'bo').fp = 7; fatigueCheck(st2, by(st2, 'bo'));
    act(st2, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 10, 31, 1);
    assert.match(logOf(st2), /bo reacts: Parry .* -15 31 = 31 vs 30/, logOf(st2));
    assert.ok(by(st2, 'bo').hp < 10, 'a 31 against 30: the parry fails');
});

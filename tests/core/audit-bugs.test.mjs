// The audited bugs (changelog-2.md): flee in a group fight, the round counter, troll regeneration and fire, the
// transformation's Fatigue line, hit locations of creatures without arms, friendly fire against immunities and
// resistances, and an LLM move away. Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction, endTurn, setReview, runPlan } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { conditions } from '../../src/engine/effects.js';
import { runTriggers } from '../../src/engine/triggers.js';
import { applyDamage } from '../../src/engine/resolve.js';
import { parseReply } from '../../src/llm/parse.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const plain = (name, opts = {}, macros = []) => ({ ...soldier(name, opts), macros });
const trait = (name, ...args) => ({ name, args, from: 'Trait', row: 'trait' });
const rulesOf = () => normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });

function fight(list, first = 'player') {
    const rules = rulesOf();
    const pack = normalizePack(CORE_D100);
    const entries = assignIds(list.map(([ch, side, pos, controller]) => ({ name: ch.name, ch, side, controller: controller || (side === 'player' ? 'user' : 'llm'), pos })));
    return createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first, pack });
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const logOf = (st) => st.turnLog.join('\n');
const fireSword = (name, macros = []) => {
    const s = plain(name, {}, macros);
    return { ...s, combat: s.combat.map(r => (r.kind === 'damage' ? { ...r, type: 'fire' } : r)) };
};

test('flee: one enemy of several getting away leaves the fight going; the last one of its side ends it', () => {
    const st = fight([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 26], [plain('cy'), 'enemy', 1]], 'enemy');
    setReview(st, { steps: [{ actor: 'bo', action: 'flee' }], narration: '' });
    runPlan(st);
    assert.equal(by(st, 'bo').status, 'fled', logOf(st));
    assert.notEqual(st.phase, 'over', logOf(st));
    assert.deepEqual(st.ranAway, ['bo']);
    by(st, 'cy').pos = 28;
    st.phase = 'enemyDone'; endTurn(st);
    setReview(st, { steps: [{ actor: 'cy', action: 'flee' }], narration: '' });
    runPlan(st);
    assert.equal(st.phase, 'over');
    assert.match(logOf(st), /Combat over: bo, cy ran away/);
});

test('flee: the player getting away ends the fight even with an ally still fighting', () => {
    const st = fight([[plain('ash'), 'player', -26], [plain('al'), 'player', 0, 'llm'], [plain('bo'), 'enemy', 1]]);
    startPlayerTurn(st);
    playerAction(st, { actor: 'ash', action: 'flee' });
    assert.equal(st.phase, 'over', logOf(st));
    assert.match(logOf(st), /Combat over: ash ran away/);
});

test('round counter: by side, a round ends when the side that did not start it ends its turn', () => {
    const st = fight([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 1]], 'enemy');
    assert.equal(st.next, 'enemy');
    st.phase = 'enemyDone'; endTurn(st);
    assert.equal(st.round, 1, 'the enemy went first: still round 1 for the player');
    startPlayerTurn(st); endTurn(st);
    assert.equal(st.round, 2);
    const st2 = fight([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 1]], 'player');
    startPlayerTurn(st2); endTurn(st2);
    assert.equal(st2.round, 1);
    st2.phase = 'enemyDone'; endTurn(st2);
    assert.equal(st2.round, 2);
});

test('regeneration: fire damage sears it, and the next turn start heals nothing; Burning stops it too', () => {
    const st = fight([[fireSword('ash'), 'player', 0], [plain('bo', {}, [trait('regeneration', '2'), trait('seared-by', 'fire')]), 'enemy', 1]]);
    startPlayerTurn(st);
    forceDice(10, 3); playerAction(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Sword Attack' }); clearForcedDice();
    const bo = by(st, 'bo');
    assert.ok(conditions(bo).some(c => c.name === 'Seared'), logOf(st));
    const hp = bo.hp;
    runTriggers(st, 'turnStart', { subject: bo, other: null, vars: {} });
    assert.equal(bo.hp, hp, 'no healing while seared');
    bo.conditions = conditions(bo).filter(c => c.name !== 'Seared');
    runTriggers(st, 'turnStart', { subject: bo, other: null, vars: {} });
    assert.equal(bo.hp, Math.min(bo.maxHp, hp + 2), 'heals again once the searing is gone');
    bo.hp = 3;
    bo.conditions = [...conditions(bo), { name: 'Burning', turns: 2 }];
    runTriggers(st, 'turnStart', { subject: bo, other: null, vars: {} });
    assert.equal(bo.hp, 3, 'no healing while burning');
});

test('regeneration: a cut does not sear it', () => {
    const st = fight([[plain('ash'), 'player', 0], [plain('bo', {}, [trait('regeneration', '2'), trait('seared-by', 'fire')]), 'enemy', 1]]);
    startPlayerTurn(st);
    forceDice(10, 3); playerAction(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Sword Attack' }); clearForcedDice();
    assert.ok(!conditions(by(st, 'bo')).some(c => c.name === 'Seared'), logOf(st));
});

test('a beast body (body beast): no arms to aim at, so nothing is dropped; its legs cripple', () => {
    const st = fight([[plain('ash'), 'player', 0], [plain('bo', {}, [trait('body', 'beast')]), 'enemy', 1]]);
    startPlayerTurn(st);
    forceDice(1, 1, 1); playerAction(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Sword Attack', location: 'primary arm' }); clearForcedDice();
    assert.ok(!st.turnLog.some(l => /drops what it holds|arm (crippled|severed)/.test(l)), logOf(st));
    const st2 = fight([[plain('ash'), 'player', 0], [plain('bo', {}, [trait('body', 'beast')]), 'enemy', 1]]);
    startPlayerTurn(st2);
    forceDice(1, 1, 1); playerAction(st2, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Sword Attack', location: 'right foreleg' }); clearForcedDice();
    assert.equal(by(st2, 'bo').wounds['right foreleg'].state, 'severed', logOf(st2));
});

test('friendly fire: an ally immune to fire takes nothing from it, a resistant one half', () => {
    const st = fight([[fireSword('ash'), 'player', 0], [plain('im', {}, [trait('immune', 'fire')]), 'player', 1, 'llm'], [plain('rs', {}, [trait('resist', 'fire')]), 'player', 1, 'llm'], [plain('bo'), 'enemy', 3]]);
    const ash = by(st, 'ash');
    const w = ash.weapons.find(x => x.name === 'Sword Attack');
    const im = by(st, 'im'), rs = by(st, 'rs');
    forceDice(6); applyDamage(st, ash, im, w); clearForcedDice();
    assert.equal(im.hp, im.maxHp, logOf(st));
    forceDice(6); applyDamage(st, ash, rs, w); clearForcedDice();
    assert.equal(rs.hp, rs.maxHp - 4, logOf(st)); // 6 + 2 = 8, halved
});

test('the LLM moves away: "move away from" keeps dir − through the plan, and the archer backs off', () => {
    const st = fight([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 3]], 'enemy');
    const r = parseReply('NARRATION:\nBo backs off.\nPLAN:\n- bo move away from ash 3 yd', st);
    assert.equal(r.steps[0].dir, '-', JSON.stringify(r.steps));
    setReview(st, r);
    runPlan(st);
    assert.equal(Math.abs(by(st, 'bo').pos - by(st, 'ash').pos), 6, logOf(st));
});

test('a transformation shows Fatigue as gained (countUp), not what is left', async () => {
    const { syncRaceForm } = await import('../../src/engine/transform.js');
    const { hooks } = await import('../../src/engine/hooks.js');
    const st = fight([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 3]]);
    const ash = by(st, 'ash');
    ash.fp = ash.maxFp - 5; // 5 gained of 15
    const was = hooks.form;
    hooks.form = () => ({ ...plain('ash'), hp: 10, fp: 15, resources: [{ name: 'Fatigue', max: 15 }] });
    try {
        ash.conditions = [{ name: 'Bear form', race: 'Bear', turns: 5 }];
        syncRaceForm(st, ash);
        assert.match(logOf(st), /becomes a Bear: HP \d+\/\d+, Fatigue 5\/15/, logOf(st));
    } finally { hooks.form = was; }
});

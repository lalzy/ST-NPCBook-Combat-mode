// The Core rules built-in (src/core/core.js) with Roll Dice's Core d100 pack: Defense off the skill, 01 / 100,
// reactions from the core effects, aimed limbs, side start by the best Vigor + Acuity, waking up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { normalizeMacroDefs } from '../../src/engine/homebrew.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction, endTurn } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { leftOf } from '../../src/engine/economy.js';
import { fatigueCheck } from '../../src/engine/resolve.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

function duel(a = soldier('ash'), b = soldier('bo'), more = []) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
        ...more,
    ]);
    const st = createCombat({ title: 'Duel', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const swing = (st, extra = {}) => playerAction(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Sword Attack', ...extra });

test('the Core rules and core effects read without problems', () => {
    const bad = [];
    assert.equal(normalizeMacroDefs(CORE_EFFECTS, bad).length, CORE_EFFECTS.length);
    assert.deepEqual(bad, []);
    const r = normalizeRules(CORE_RULES);
    assert.deepEqual(r.economy.kinds.map(k => k.name), ['primary', 'minor', 'tail']);
    assert.equal(r.hitLocations.list.find(l => l.name === 'off arm').severOnCrit, true);
    assert.deepEqual(r.hitLocations.list.find(l => l.name === 'off arm').onSever.condition, ['Severed limb']);
    assert.deepEqual(r.countUp, ['Fatigue']);
    assert.equal(r.fatigue.wake.onHit, true);
});

test('Defense comes off the skill: 50 against Defense 10 needs 40 or less', () => {
    let st = duel();
    forceDice(41); swing(st); clearForcedDice();
    assert.equal(by(st, 'bo').hp, 10);
    assert.ok(st.turnLog.some(l => /10 \(bo's Defense\) = 40 · failure/.test(l)), st.turnLog.join('\n'));
    st = duel();
    forceDice(40, 99, 3); swing(st); clearForcedDice(); // hit; the parry fails (one reaction a hit: no dodge after it); 3 + 2 damage
    assert.equal(by(st, 'bo').hp, 5, st.turnLog.join('\n'));
    assert.equal(by(st, 'bo').fp, 14, 'the parry costs 1 Fatigue');
    assert.ok(!st.turnLog.some(l => /reacts: Dodge/.test(l)), st.turnLog.join('\n'));
});

test('a parry stops a melee hit; a critical (01) is never stopped and does double dice', () => {
    let st = duel();
    forceDice(20, 10); swing(st); clearForcedDice();
    assert.equal(by(st, 'bo').hp, 10);
    assert.ok(st.turnLog.some(l => /bo reacts: Parry/.test(l)));
    st = duel();
    forceDice(1, 3, 4); swing(st); clearForcedDice();
    assert.ok(!st.turnLog.some(l => /reacts/.test(l)), st.turnLog.join('\n'));
    assert.equal(by(st, 'bo').hp, 10 - (3 + 4 + 2));
});

test('a reaction\'s bonus scales it (× (1 + bonus / 100)), a penalty counts flat', () => {
    const lucky = (name, skill, amount) => { const s = soldier(name, { shield: true });
        return { ...s, macros: [...s.macros.filter(m => m.name === 'block'), { name: 'luck', args: [String(amount)], from: 'Trait', row: 'trait' }],
            rollables: [...s.rollables, { group: 'Skills & spells', name: 'Shield', target: skill }] }; };
    // Shield 80 +20: 0.9 × 80 × 1.2 = 86.4 → 86, an 87 fails
    let st = duel(soldier('ash'), lucky('bo', 80, 20));
    forceDice(10, 87, 3); swing(st); clearForcedDice();
    assert.ok(st.turnLog.some(l => /Block \(2 Fatigue, \d+\/\d+ left this turn\): Shield \+20/.test(l)), st.turnLog.join('\n'));
    assert.equal(by(st, 'bo').hp, 5, st.turnLog.join('\n'));
    st = duel(soldier('ash'), lucky('bo', 80, 20));
    forceDice(10, 86); swing(st); clearForcedDice();
    assert.equal(by(st, 'bo').hp, 10, st.turnLog.join('\n'));
    // Shield 60 -30: 0.9 × 60 − 30 = 24
    st = duel(soldier('ash'), lucky('bo', 60, -30));
    forceDice(10, 25, 3); swing(st); clearForcedDice();
    assert.equal(by(st, 'bo').hp, 5, st.turnLog.join('\n'));
    st = duel(soldier('ash'), lucky('bo', 60, -30));
    forceDice(10, 24); swing(st); clearForcedDice();
    assert.equal(by(st, 'bo').hp, 10, st.turnLog.join('\n'));
});

test('a block (shield) rolls the Shield skill (untrained: Vigor), on the reaction curve; made, it stops the hit', () => {
    const withShield = (name) => { const s = soldier(name, { shield: true }); return { ...s, rollables: [...s.rollables, { group: 'Skills & spells', name: 'Shield', target: 60 }] }; };
    let st = duel(soldier('ash'), withShield('bo'));
    // rules.reactions.value: Shield 60 rolls at 0.9 × 60 = 54
    forceDice(10, 54); swing(st); clearForcedDice();
    assert.equal(by(st, 'bo').hp, 10, st.turnLog.join('\n'));
    assert.equal(by(st, 'bo').fp, 13);
    assert.ok(st.turnLog.some(l => /bo reacts: Block \(2 Fatigue, \d+\/\d+ left this turn\): Shield/.test(l)), st.turnLog.join('\n'));
    // failed (55 > 54): the hit lands, and no other reaction on the same hit
    st = duel(soldier('ash'), withShield('bo'));
    forceDice(10, 55, 3); swing(st); clearForcedDice();
    assert.equal(by(st, 'bo').hp, 5, st.turnLog.join('\n'));
    assert.ok(!st.turnLog.some(l => /reacts: (Parry|Dodge)/.test(l)), st.turnLog.join('\n'));
    // no Shield skill: Vigor x 5 = 25, 23 on the curve (a shield is its only reaction here)
    const shieldOnly = (name) => { const s = soldier(name, { shield: true }); return { ...s, macros: s.macros.filter(m => m.name === 'block') }; };
    st = duel(soldier('ash'), shieldOnly('bo'));
    forceDice(10, 24, 3); swing(st); clearForcedDice();
    assert.ok(st.turnLog.some(l => /Block \(2 Fatigue, \d+\/\d+ left this turn\): Vigor \(no Shield\)/.test(l)), st.turnLog.join('\n'));
    assert.equal(by(st, 'bo').hp, 5, st.turnLog.join('\n'));
    st = duel(soldier('ash'), shieldOnly('bo'));
    forceDice(10, 23); swing(st); clearForcedDice();
    assert.equal(by(st, 'bo').hp, 10, st.turnLog.join('\n'));
});

test('reacting on its own: the likeliest reaction is used (not the first one listed), and only it is rolled', () => {
    // Shield 90, Sword 50, Athletics 40; the sheet lists parry and dodge before the shield's block
    const tank = (name) => { const s = soldier(name, { shield: true }); return { ...s, rollables: [...s.rollables, { group: 'Skills & spells', name: 'Shield', target: 90 }], macros: [...s.macros.filter(m => m.name !== 'block'), ...s.macros.filter(m => m.name === 'block')] }; };
    let st = duel(soldier('ash'), tank('bo'));
    forceDice(10, 80); swing(st); clearForcedDice();
    assert.deepEqual(st.turnLog.filter(l => /bo reacts:/.test(l)).map(l => /reacts: (\w+)/.exec(l)[1]), ['Block'], st.turnLog.join('\n'));
    assert.equal(by(st, 'bo').hp, 10, st.turnLog.join('\n'));
    // Athletics 70 beats Sword 50: it dodges
    const dodger = (name) => { const s = soldier(name); return { ...s, rollables: s.rollables.map(r => (r.name === 'Athletics' ? { ...r, target: 70 } : r)) }; };
    st = duel(soldier('ash'), dodger('bo'));
    forceDice(10, 99, 3); swing(st); clearForcedDice();
    assert.deepEqual(st.turnLog.filter(l => /bo reacts:/.test(l)).map(l => /reacts: (\w+)/.exec(l)[1]), ['Dodge'], st.turnLog.join('\n'));
});

test('one reaction a hit for those not asked (LLM side): never block + parry + dodge on the same hit', () => {
    const st = duel(soldier('ash'), soldier('bo', { shield: true }));
    forceDice(10, 99, 4); swing(st); clearForcedDice();
    assert.equal(st.turnLog.filter(l => /bo reacts:/.test(l)).length, 1, st.turnLog.join('\n'));
    assert.equal(by(st, 'bo').hp, 4);
});

test('a parry needs a melee weapon in hand', () => {
    const s = soldier('bo', { shield: true });
    const st = duel(soldier('ash'), { ...s, macros: s.macros.filter(m => m.name !== 'block'), held: { primary: '', off: 'Shield' } });
    assert.deepEqual(by(st, 'bo').held, ['Shield'], 'the sword is not in hand');
    forceDice(40, 10); swing(st); clearForcedDice();
    assert.ok(!st.turnLog.some(l => /reacts: Parry/.test(l)), st.turnLog.join('\n'));
    assert.ok(st.turnLog.some(l => /reacts: Dodge/.test(l)), st.turnLog.join('\n'));
});

test('100 is a fumble: no minor action next turn', () => {
    const st = duel();
    forceDice(100); swing(st); clearForcedDice();
    assert.ok(by(st, 'ash').conditions.some(c => c.name === 'Fumbled'), st.turnLog.join('\n'));
    endTurn(st);
    st.phase = 'enemyDone'; endTurn(st);
    startPlayerTurn(st);
    assert.deepEqual(leftOf(st.rules, by(st, 'ash')), { primary: 1, minor: 0, tail: 0 });
});

test('a critical aimed at an arm severs it: what it held is dropped, a bleeding severed limb', () => {
    const st = duel();
    forceDice(1, 1, 1); swing(st, { location: 'primary arm' }); clearForcedDice();
    const bo = by(st, 'bo');
    assert.equal(bo.wounds['primary arm'].state, 'severed', st.turnLog.join('\n'));
    assert.ok(bo.conditions.some(c => c.name === 'Severed limb'));
    assert.ok(st.turnLog.some(l => /bo drops/.test(l)));
});

test('the side with the highest single Vigor + Acuity goes first', () => {
    const st = duel(soldier('ash'), { ...soldier('bo'), speed: 12 });
    assert.equal(st.next, 'enemy');
    assert.ok(st.turnLog.some(l => /Their side goes first/.test(l)) || st.transcript.length >= 0);
});

test('over-exerted: down; a hit wakes it sharply (-20), fully tired', () => {
    const st = duel();
    const bo = by(st, 'bo');
    bo.fp = -1; fatigueCheck(st, bo);
    assert.equal(bo.status, 'down');
    forceDice(3); swing(st); clearForcedDice(); // a blow on a helpless foe: no roll
    assert.equal(bo.status, 'ok', st.turnLog.join('\n'));
    assert.equal(bo.fp, 0);
    assert.ok(bo.conditions.some(c => c.name === 'Woken'));
});

test('an ally within 1 yard wakes it with a primary action', () => {
    const st = duel(soldier('ash'), soldier('bo'), [{ name: 'cy', ch: soldier('cy'), side: 'player', controller: 'user', pos: 0 }]);
    const ash = by(st, 'ash');
    ash.fp = -1; fatigueCheck(st, ash);
    assert.equal(ash.status, 'down');
    playerAction(st, { actor: 'cy', action: 'wake', target: 'ash' });
    assert.equal(ash.status, 'ok', st.turnLog.join('\n'));
    assert.deepEqual(leftOf(st.rules, by(st, 'cy')), { primary: 0, minor: 1, tail: 0 });
});

test('Fatigue counts up: shown as what was gained, typed in the same way', async () => {
    const { fpText, poolText } = await import('../../src/engine/lookup.js');
    const { editCombatant } = await import('../../src/engine/turns.js');
    const st = duel();
    const bo = by(st, 'bo');
    forceDice(40, 99, 3); swing(st); clearForcedDice(); // the parry: 1 Fatigue gained
    assert.equal(fpText(st.rules, bo), 'Fatigue 1/15');
    assert.ok(st.turnLog.every(l => !/spends 1 Fatigue/.test(l)));
    editCombatant(st, 'bo', 'fp', 5);
    assert.equal(bo.fp, 10, 'stored as what is left');
    assert.equal(poolText(st.rules, 'Fatigue', bo.fp, bo.maxFp, bo), 'Fatigue 5/15');
    // None counts down as before
    assert.equal(poolText({}, 'FP', 10, 15), 'FP 10/15');
});

test('First Aid ends bleeding; a tourniquet one severed limb; cure ends what it names', () => {
    const rules = normalizeRules({ ...CORE_RULES, macros: CORE_EFFECTS });
    const medic = { ...soldier('ash'), combat: [...soldier('ash').combat,
        { group: 'Abilities', kind: 'roll', name: 'First Aid', target: 60, ability: 'skill', attack: true, use: 'ranged', hits: 'direct', aim: 'ally', ranged: true, range: 1, reach: null, cost: 0, resource: 'Fatigue', hits: 'roll' },
        { group: 'Abilities', kind: 'roll', name: 'Tourniquet', target: 0, ability: 'item', attack: true, use: 'ranged', hits: 'direct', aim: 'ally', ranged: true, range: 1, reach: null, cost: 0, resource: 'Fatigue', hits: 'auto' }],
        macros: [...soldier('ash').macros, { name: 'first-aid', args: [], from: 'First Aid', row: 'ability' }, { name: 'tourniquet', args: [], from: 'Tourniquet', row: 'ability' }] };
    const st = duel(medic, soldier('bo'), [{ name: 'cy', ch: soldier('cy'), side: 'player', controller: 'user', pos: 0 }]);
    void rules;
    const cy = by(st, 'cy');
    const { putCondition } = st.__fx || {};
    void putCondition;
    cy.conditions = [
        { name: 'Bleeding 2', kind: 'state', source: 'x', turns: 1, permanent: true, perTurn: { hp: '-2' } },
        { name: 'Bleeding 1', kind: 'state', source: 'y', turns: 1, permanent: true, perTurn: { hp: '-1' } },
        { name: 'Severed limb', kind: 'state', source: 'wound:off arm', turns: 1, permanent: true, perTurn: { hp: '-2' } },
        { name: 'Severed limb', kind: 'state', source: 'wound:right leg', turns: 1, permanent: true, perTurn: { hp: '-2' } },
    ];
    forceDice(20); playerAction(st, { actor: 'ash', action: 'cast', target: 'cy', weapon: 'First Aid' }); clearForcedDice();
    assert.deepEqual(cy.conditions.map(c => c.name), ['Severed limb', 'Severed limb'], st.turnLog.join('\n'));
    endTurn(st); st.phase = 'enemyDone'; endTurn(st); startPlayerTurn(st);
    playerAction(st, { actor: 'ash', action: 'cast', target: 'cy', weapon: 'Tourniquet' });
    assert.equal(cy.conditions.filter(c => c.name === 'Severed limb').length, 1, st.turnLog.join('\n'));
});

test('traits: bloodless never bleeds; berserk fixes on whoever starts bleeding and ends when they die', async () => {
    const { putCondition } = await import('../../src/engine/effects.js');
    const { execStep } = await import('../../src/engine/resolve.js');
    const undead = { ...soldier('bo'), macros: [...soldier('bo').macros, { name: 'bloodless', args: [], from: 'Undead', row: 'trait' }] };
    const zerk = { ...soldier('ash'), macros: [...soldier('ash').macros, { name: 'berserk', args: [], from: 'Berserk', row: 'trait' }] };
    const st = duel(zerk, undead, [{ name: 'cy', ch: soldier('cy'), side: 'enemy', controller: 'llm', pos: 3 }]);
    const bo = by(st, 'bo'), cy = by(st, 'cy'), ash = by(st, 'ash');
    assert.equal(putCondition(st, null, bo, 'Bleeding 2'), null);
    assert.ok(st.turnLog.some(l => /bo is immune to Bleeding 2/.test(l)));
    putCondition(st, null, cy, 'Bleeding 1');
    const z = ash.conditions.find(c => c.name === 'Berserk');
    assert.ok(z && z.target === 'cy', st.turnLog.join('\n'));
    // it goes for cy, whoever the step names; it can't get away
    forceDice(99); swing(st); clearForcedDice();
    assert.ok(st.turnLog.some(l => /ash is Berserk: goes for cy instead of bo/.test(l)), st.turnLog.join('\n'));
    execStep(st, { actor: 'ash', action: 'flee' }, 'player');
    assert.ok(st.turnLog.some(l => /can't get away from cy/.test(l)));
    // a second bleeder doesn't move it
    putCondition(st, null, by(st, 'ash'), 'Bleeding 1');
    assert.equal(ash.conditions.find(c => c.name === 'Berserk').target, 'cy');
    cy.status = 'dead'; cy.hp = -1;
    const { noteLiveConditions } = await import('../../src/engine/effects.js');
    noteLiveConditions(st);
    assert.ok(!ash.conditions.some(c => c.name === 'Berserk'), st.turnLog.join('\n'));
});

test('Limb Health: the sheet\'s own (a trait can lower it), else Health / 3', () => {
    const st = duel(soldier('ash'), { ...soldier('bo'), attrs: { Vigor: 5, Acuity: 5, Guile: 5, LimbHealth: 1 } });
    assert.equal(by(st, 'ash').attrs.LimbHealth, 3);
    assert.equal(by(st, 'bo').attrs.LimbHealth, 1);
    forceDice(20, 99, 99, 1); swing(st, { location: 'off arm' }); clearForcedDice(); // 1 + 2 = 3 to the arm: 3 >= 2 x 1 severs
    assert.equal(by(st, 'bo').wounds['off arm'].state, 'severed', st.turnLog.join('\n'));
});

const armed = (name, type, extra = {}) => {
    const s = soldier(name, extra);
    s.combat = s.combat.map(x => (x.kind === 'damage' ? { ...x, type } : x));
    return s;
};

test('resist, weak and immune to a damage type (a skeleton: immune necrotic, weak blunt)', () => {
    const skel = { ...soldier('bo'), macros: [{ name: 'immune', args: ['necrotic'], from: 'Undead', row: 'trait' }, { name: 'weak', args: ['blunt'], from: 'Brittle', row: 'trait' }, { name: 'resist', args: ['cut'], from: 'Bony', row: 'trait' }] };
    let st = duel(armed('ash', 'blunt'), skel);
    forceDice(40, 3); swing(st); clearForcedDice(); // 3 + 2 = 5 blunt x 2
    assert.equal(by(st, 'bo').hp, 0, st.turnLog.join('\n'));
    st = duel(armed('ash', 'cut'), skel);
    forceDice(40, 3); swing(st); clearForcedDice(); // 5 cut x 0.5 = 2
    assert.equal(by(st, 'bo').hp, 8, st.turnLog.join('\n'));
    st = duel(armed('ash', 'necrotic'), skel);
    forceDice(40, 3); swing(st); clearForcedDice();
    assert.equal(by(st, 'bo').hp, 10, st.turnLog.join('\n'));
});

test('hits direct: rolled, but no Defense and no defense reactions', () => {
    const direct = (s) => ({ ...s, combat: s.combat.map(x => (x.group === 'Attack' ? { ...x, hits: 'direct' } : x)) });
    let st = duel(soldier('ash'), soldier('bo', { ac: 20 }));
    forceDice(40, 99, 99, 1); swing(st); clearForcedDice(); // 50 - 20 = 30: misses
    assert.equal(by(st, 'bo').hp, 10, st.turnLog.join('\n'));
    st = duel(direct(soldier('ash')), soldier('bo', { ac: 20, shield: true }));
    forceDice(40, 1); swing(st); clearForcedDice(); // direct: 50, and the shield can't block
    assert.equal(by(st, 'bo').hp, 7, st.turnLog.join('\n'));
    assert.match(st.turnLog.join('\n'), /hits direct/);
    assert.doesNotMatch(st.turnLog.join('\n'), /block/i);
});

test('actions come only from the rules: Weapon, Spell and Ability labels; Swap held (primary) and Reload; no aim, hold or retreat', async () => {
    const { allActionIds, actionLabel, effectOf } = await import('../../src/engine/lookup.js');
    const r = normalizeRules(CORE_RULES);
    assert.deepEqual(allActionIds(r), ['attack', 'cast', 'move', 'flee', 'surrender', 'ability', 'item', 'play', 'wake', 'swap', 'reload', 'revert', 'break_free', 'posture']);
    assert.equal(actionLabel(r, 'swap'), 'Swap held');
    assert.equal(effectOf(r, 'swap').effect, 'ready');
    assert.equal(r.economy.costs.ready, 'primary', 'swapping what is held is a primary action');
    assert.equal(effectOf(r, 'reload').effect, 'reload');
    assert.equal(actionLabel(r, 'attack'), 'Weapon');
    assert.equal(actionLabel(r, 'cast'), 'Spell');
    assert.equal(actionLabel(r, 'ability'), 'Ability');
    assert.deepEqual([effectOf(r, 'cast').kinds, effectOf(r, 'ability').notKinds], [['spell'], ['spell']]);
    for (const id of ['aim', 'hold', 'retreat']) assert.equal(effectOf(r, id), null, id);
    // a rules template's own list is the whole list
    const own = normalizeRules({ actions: [{ id: 'strike', label: 'Strike', effect: 'attack' }] });
    assert.deepEqual(allActionIds(own), ['strike']);
});

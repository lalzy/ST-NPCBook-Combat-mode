// The core effects (src/core/core.js CORE_EFFECTS) in play: actions, what a hit does, control, protection, support,
// traits, and conditions an effect brings with it. Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { normalizeMacroDefs } from '../../src/engine/homebrew.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { leftOf } from '../../src/engine/economy.js';
import { putCondition, conditions } from '../../src/engine/effects.js';
import { runTriggers } from '../../src/engine/triggers.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

// no reactions (parry / dodge) unless asked: the dice are then attack roll, damage
const plain = (name, opts = {}, macros = []) => ({ ...soldier(name, opts), macros });
const on = (name, ...args) => ({ name, args, from: 'Sword', row: 'item' });
const trait = (name, ...args) => ({ name, args, from: 'Trait', row: 'trait' });

function duel(a = plain('ash'), b = plain('bo'), more = []) {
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
const logOf = (st) => st.turnLog.join('\n');
const hit = (st, ...dice) => { st.turnLog = []; forceDice(...dice); swing(st); clearForcedDice(); return logOf(st); };

test('every core effect reads, and the conditions they bring are in the rules', () => {
    const bad = [];
    assert.equal(normalizeMacroDefs(CORE_EFFECTS, bad).length, CORE_EFFECTS.length);
    assert.deepEqual(bad, []);
    const r = normalizeRules({ ...CORE_RULES, macros: CORE_EFFECTS });
    // and again as the rules hold them (a param named like a built-in variable is caught only there)
    normalizeMacroDefs(r.macros, bad);
    assert.deepEqual(bad, []);
    for (const n of ['Burning', 'Shielded', 'Frightened', 'Charmed', 'Taunted', 'Confused', 'Hasted', 'In darkness', 'Sundered']) assert.ok(r.conditions.some(c => c.name === n), n);
    // the rules' own condition of the same name wins
    const r2 = normalizeRules({ ...CORE_RULES, conditions: [...CORE_RULES.conditions, { name: 'Burning', turns: 5 }], macros: CORE_EFFECTS });
    assert.equal(r2.conditions.filter(c => c.name === 'Burning').length, 1);
    assert.equal(r2.conditions.find(c => c.name === 'Burning').turns, 5);
});

test('actions: extra primary, minor becomes primary, extra minor', () => {
    const st = duel(plain('ash', {}, [trait('extra-primary')]), plain('bo', {}, [trait('minor-to-primary')]),
        [{ name: 'cy', ch: plain('cy', {}, [trait('extra-minor')]), side: 'player', controller: 'user', pos: 0 }]);
    assert.deepEqual(leftOf(st.rules, by(st, 'ash')), { primary: 2, minor: 1, tail: 0 });
    assert.deepEqual(leftOf(st.rules, by(st, 'bo')), { primary: 2, minor: 0, tail: 0 });
    assert.deepEqual(leftOf(st.rules, by(st, 'cy')), { primary: 1, minor: 2, tail: 0 });
});

test('on a weapon: armor-pierce, sunder, knockdown, disarm, drain', () => {
    // armor-pierce 10: Defense 20 counts as 10 (50 - 10 = 40: a 39 hits)
    let st = duel(plain('ash', {}, [on('armor-pierce')]), plain('bo', { ac: 20 }));
    assert.match(hit(st, 39, 1), /armor-pierce/);
    assert.ok(by(st, 'bo').hp < 10, logOf(st));
    st = duel(plain('ash', {}, [on('sunder'), on('knockdown')]), plain('bo'));
    hit(st, 30, 1);
    assert.ok(conditions(by(st, 'bo')).some(c => c.name === 'Sundered'), logOf(st));
    assert.equal(by(st, 'bo').posture.name, 'Prone');
    // disarm: the one hit rolls its weapon (Sword 50) to keep hold: 99 fails, 10 keeps it
    st = duel(plain('ash', {}, [on('disarm')]), plain('bo'));
    hit(st, 30, 1, 99);
    assert.match(logOf(st), /bo keeps hold\? Sword Attack .*failure/, logOf(st));
    assert.match(logOf(st), /bo drops Sword/);
    assert.equal(by(st, 'bo').inHand.primary, '');
    st = duel(plain('ash', {}, [on('disarm')]), plain('bo'));
    hit(st, 30, 1, 10);
    assert.match(logOf(st), /bo keeps hold\? .* keeps it/, logOf(st));
    assert.equal(by(st, 'bo').inHand.primary, 'Sword');
    // Iron Grip (no-condition Disarmed): never drops it
    st = duel(plain('ash', {}, [on('disarm')]), plain('bo', {}, [{ name: 'no-condition', args: ['Disarmed'], from: 'Iron Grip', row: 'trait' }]));
    hit(st, 30, 1, 99);
    assert.match(logOf(st), /bo can't be disarmed/, logOf(st));
    assert.equal(by(st, 'bo').inHand.primary, 'Sword');
    st = duel(plain('ash', {}, [on('drain')]), plain('bo'));
    by(st, 'ash').hp = 4;
    hit(st, 30, 3); // 3 + 2 = 5
    assert.equal(by(st, 'ash').hp, 9, logOf(st));
});

test('cleave: taking one down carries on into the next enemy', () => {
    const st = duel(plain('ash', {}, [on('cleave')]), plain('bo'), [{ name: 'cy', ch: plain('cy'), side: 'enemy', controller: 'llm', pos: 1 }]);
    by(st, 'bo').hp = 1;
    const l = hit(st, 30, 1, 30, 1);
    assert.equal(by(st, 'bo').status, 'dead', l);
    assert.match(l, /Cleave/);
    assert.ok(by(st, 'cy').hp < 10, l);
});

test('protection: Arcane Shield (Shielded) stops the next hit and is gone, the second hit of the turn lands; reflect hurts back', () => {
    let st = duel(plain('ash', {}, [trait('extra-primary')]), plain('bo'));
    putCondition(st, by(st, 'bo'), by(st, 'bo'), 'Shielded');
    let l = hit(st, 30); // hit #1: stopped outright, no damage roll
    assert.equal(by(st, 'bo').hp, 10, l);
    assert.match(l, /Shielded stops ash's Sword Attack and is gone/);
    assert.ok(!conditions(by(st, 'bo')).some(c => c.name === 'Shielded'));
    l = hit(st, 30, 1); // hit #2, the same turn: lands (1 + 2 = 3)
    assert.equal(by(st, 'bo').hp, 7, l);
    st = duel(plain('ash'), plain('bo', {}, [trait('reflect')]));
    hit(st, 30, 4); // 6: ash takes 3
    assert.equal(by(st, 'ash').hp, 7, logOf(st));
});

test('control: afraid only gets away, charmed won\'t harm the charmer, taunted goes for the taunter, confused picks at random', () => {
    let st = duel(plain('ash'), plain('bo'));
    forceDice(99); putCondition(st, by(st, 'bo'), by(st, 'ash'), 'Frightened'); clearForcedDice(); // the Guile roll fails
    assert.match(hit(st, 30, 1), /Frightened of bo: can only get away/);
    assert.equal(by(st, 'bo').hp, 10);
    st = duel(plain('ash'), plain('bo'));
    forceDice(99); putCondition(st, by(st, 'bo'), by(st, 'ash'), 'Charmed'); clearForcedDice();
    assert.match(hit(st, 30, 1), /won't harm them/);
    // taunted by cy: the swing at bo goes at cy
    st = duel(plain('ash'), plain('bo'), [{ name: 'cy', ch: plain('cy'), side: 'enemy', controller: 'llm', pos: 1 }]);
    forceDice(99); putCondition(st, by(st, 'cy'), by(st, 'ash'), 'Taunted'); clearForcedDice();
    assert.match(hit(st, 30, 1), /Taunted: goes for cy/);
    // a resisted condition isn't put on
    st = duel(plain('ash'), plain('bo'));
    forceDice(1); assert.equal(putCondition(st, by(st, 'bo'), by(st, 'ash'), 'Frightened'), null); clearForcedDice();
    st = duel(plain('ash'), plain('bo'), [{ name: 'cy', ch: plain('cy'), side: 'player', controller: 'user', pos: 0 }]);
    forceDice(99); putCondition(st, by(st, 'bo'), by(st, 'ash'), 'Confused'); clearForcedDice();
    st.turnLog = []; forceDice(2, 30, 1); swing(st); clearForcedDice(); // the random pick: 2 of [bo, cy] = cy
    assert.match(logOf(st), /Confused: goes for cy/);
});

test('support: heal, rest, revive, dispel, cleanse (on an ally, with an ability)', () => {
    const helper = (fx) => ({ ...plain('ash', {}, [{ name: fx, args: [], from: 'Mend', row: 'ability' }]), combat: [...plain('ash').combat,
        { group: 'Abilities', kind: 'roll', name: 'Mend', target: 60, ability: 'spell', attack: true, use: 'ranged', aim: 'ally', range: 10, hits: 'auto' }] });
    const ally = { name: 'cy', ch: plain('cy'), side: 'player', controller: 'user', pos: 0 };
    const cast = (st) => { st.turnLog = []; forceDice(3); playerAction(st, { actor: 'ash', action: 'cast', target: 'cy', weapon: 'Mend' }); clearForcedDice(); return logOf(st); };
    let st = duel(helper('heal'), plain('bo'), [ally]);
    by(st, 'cy').hp = 2;
    cast(st);
    assert.equal(by(st, 'cy').hp, 5, logOf(st));
    st = duel(helper('rest'), plain('bo'), [ally]);
    by(st, 'cy').fp = 5;
    cast(st);
    assert.equal(by(st, 'cy').fp, 10, logOf(st));
    st = duel(helper('cleanse'), plain('bo'), [ally]);
    putCondition(st, by(st, 'bo'), by(st, 'cy'), 'Bleeding 2');
    putCondition(st, by(st, 'bo'), by(st, 'cy'), 'Burning');
    putCondition(st, by(st, 'cy'), by(st, 'cy'), 'Blessed');
    cast(st);
    assert.deepEqual(conditions(by(st, 'cy')).map(c => c.name), ['Blessed'], logOf(st));
    st = duel(helper('dispel'), plain('bo'), [ally]);
    putCondition(st, by(st, 'cy'), by(st, 'cy'), 'Blessed');
    cast(st);
    assert.equal(conditions(by(st, 'cy')).length, 0, logOf(st));
});

test('traits: regeneration heals each turn; an aura puts its condition on allies near it', () => {
    const st = duel(plain('ash', {}, [trait('regeneration', '2'), trait('aura')]), plain('bo'), [{ name: 'cy', ch: plain('cy'), side: 'player', controller: 'user', pos: 1 }]);
    by(st, 'ash').hp = 5;
    runTriggers(st, 'turnStart', { subject: by(st, 'ash'), other: null, vars: {} });
    assert.equal(by(st, 'ash').hp, 7, logOf(st));
    assert.ok(conditions(by(st, 'cy')).some(c => c.name === 'Inspired'), logOf(st));
    assert.ok(!conditions(by(st, 'bo')).some(c => c.name === 'Inspired'), 'not on enemies');
});

test('teleport: the user moves away from its nearest enemy', () => {
    const a = { ...plain('ash', {}, [{ name: 'teleport', args: ['6'], from: 'Blink', row: 'ability' }]), combat: [...plain('ash').combat,
        { group: 'Abilities', kind: 'roll', name: 'Blink', target: 60, ability: 'spell', attack: true, use: 'ranged', aim: 'self', hits: 'auto' }] };
    const st = duel(a, plain('bo'));
    playerAction(st, { actor: 'ash', action: 'cast', target: 'ash', weapon: 'Blink' });
    assert.equal(Math.abs(by(st, 'ash').pos - by(st, 'bo').pos), 7, logOf(st));
});

test('revive wakes someone passed out; darkness puts its condition on everyone in the area', () => {
    const caster = (fx, args = []) => ({ ...plain('ash', {}, [{ name: fx, args, from: 'Spell', row: 'ability' }]), combat: [...plain('ash').combat,
        { group: 'Abilities', kind: 'roll', name: 'Spell', target: 60, ability: 'spell', attack: true, use: 'ranged', aim: 'any', range: 20, hits: 'auto' }] });
    let st = duel(caster('revive'), plain('bo'), [{ name: 'cy', ch: plain('cy'), side: 'player', controller: 'user', pos: 0 }]);
    const cy = by(st, 'cy');
    cy.status = 'down'; cy.exhausted = true;
    playerAction(st, { actor: 'ash', action: 'cast', target: 'cy', weapon: 'Spell' });
    assert.equal(cy.status, 'ok', logOf(st));
    st = duel(caster('darkness'), plain('bo'), [{ name: 'cy', ch: plain('cy'), side: 'enemy', controller: 'llm', pos: 2 }]);
    playerAction(st, { actor: 'ash', action: 'cast', target: 'bo', weapon: 'Spell' });
    assert.ok(conditions(by(st, 'bo')).some(c => c.name === 'In darkness'), logOf(st));
    assert.ok(conditions(by(st, 'cy')).some(c => c.name === 'In darkness'), logOf(st));
});

test('temporary: a combatant with it is gone after its rounds (vanish = desummoned, die = dies)', async () => {
    const { tickSummons } = await import('../../src/engine/scenario.js');
    const st = duel(plain('ash'), plain('bo', {}, [trait('temporary', '2')]), [{ name: 'cy', ch: plain('cy', {}, [trait('temporary', '1', 'die')]), side: 'enemy', controller: 'llm', pos: 2 }]);
    const bo = by(st, 'bo'), cy = by(st, 'cy');
    assert.equal(bo.leavesIn, 2);
    assert.equal(cy.leaveAs, 'die');
    st.turnLog = [];
    tickSummons(st);
    assert.equal(cy.status, 'dead');
    assert.equal(bo.status, 'ok');
    tickSummons(st);
    assert.equal(bo.status, 'fled');
    assert.ok(bo.desummoned);
    assert.match(logOf(st), /bo vanishes: its time is up \(desummoned\)/);
    assert.match(logOf(st), /cy dies: its time is up/);
});

test('a core summon spell: the creature joins for its rounds; a Summoned creature vanishes on its own', async () => {
    const { hooks } = await import('../../src/engine/hooks.js');
    const { tickSummons } = await import('../../src/engine/scenario.js');
    hooks.summon = (name) => ({ ...plain(name.toLowerCase()), name, macros: name === 'Wraith' ? [trait('temporary', '1', 'vanish')] : [] });
    try {
        const caster = { ...plain('ash'), macros: [{ name: 'summon', args: ['Skeleton', '2', '3'], from: 'Raise Dead', row: 'ability' }],
            combat: [{ group: 'Abilities', kind: 'roll', name: 'Raise Dead', target: 90, ability: 'spell', attack: true, aim: 'self', hits: 'auto', cost: 1, resource: 'Fatigue' }, ...plain('ash').combat] };
        const st = duel(caster);
        forceDice(5);
        playerAction(st, { actor: 'ash', action: 'cast', target: 'ash', weapon: 'Raise Dead' });
        clearForcedDice();
        const sk = st.combatants.filter(c => c.name === 'Skeleton');
        assert.equal(sk.length, 2, logOf(st));
        assert.ok(sk.every(c => c.leavesIn === 3 && c.side === 'player'));
        const { summon } = await import('../../src/engine/scenario.js');
        const [w] = summon(st, { name: 'Wraith', count: 1, turns: 5 }, by(st, 'ash'));
        assert.equal(w.leavesIn, 1); // its own temporary is shorter than the spell's rounds
        tickSummons(st);
        assert.equal(w.status, 'fled');
        assert.ok(w.desummoned);
    } finally { hooks.summon = null; }
});

test('move: − moves away from the target; flee at 30 yards gets away and ends the fight (ran away)', () => {
    const st = duel();
    playerAction(st, { actor: 'ash', action: 'move', target: 'bo', yards: 5, dir: '-' });
    assert.equal(Math.abs(by(st, 'ash').pos - by(st, 'bo').pos), 6, logOf(st));
    const st2 = duel();
    by(st2, 'ash').pos = -26;
    playerAction(st2, { actor: 'ash', action: 'flee' });
    assert.equal(by(st2, 'ash').status, 'fled');
    assert.equal(st2.phase, 'over');
    assert.deepEqual(st2.ranAway, ['ash']);
    assert.match(logOf(st2), /Combat over: ash ran away/);
});

test('an item attack with its own charges: one a use, refused when out; the pool remembers what to write back', async () => {
    const { chargesBack } = await import('../../src/ui/heldBack.js');
    const a = plain('ash');
    a.combat = a.combat.map(r => (r.name === 'Sword Attack' ? { ...r, charges: { pool: 'Sword Attack charges', left: 1, max: 3, recharge: '' } } : r));
    const st = duel(a);
    const ash = by(st, 'ash');
    const p = ash.pools.find(x => x.name === 'Sword Attack charges');
    assert.deepEqual([p.cur, p.max, p.kind, p.attack, p.item], [1, 3, 'charges', 'Sword Attack', 'Sword']);
    hit(st, 5, 3);
    assert.equal(p.cur, 0, logOf(st));
    st.turnLog = [];
    ash.acted = false; ash.economy = undefined;
    swing(st);
    assert.match(logOf(st), /out of|not enough|Sword Attack charges/, logOf(st));
    const calls = [];
    window.NPCBookSheet = { setAttackCharges: (...x) => { calls.push(x); return true; } };
    ash.npcId = 'ash';
    try { assert.equal(chargesBack(st), 1); } finally { delete window.NPCBookSheet; }
    assert.deepEqual(calls, [['ash', 'Sword', 'Sword Attack', 0]]);
});

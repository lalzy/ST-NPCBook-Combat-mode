// resolve.js helpers the flows reach rarely: who a wave runs into first (firstInPath), the aim bonus (pack, rules,
// or the rules' aiming.bonus formula), weaponAbility (an ability struck with a weapon) and hasDamage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstInPath, aimBonus, aimBonusFor, weaponAbility, hasDamage } from '../../src/engine/resolve.js';

const C = (id, side, pos, status = 'ok') => ({ id, side, pos, status, attrs: {} });

test('firstInPath: nearest foe toward the target within reach / range; allies and the fallen are passed', () => {
    const a = C('a', 'player', 0);
    const ally = C('ally', 'player', 2);
    const near = C('near', 'enemy', 3);
    const down = C('down', 'enemy', 1, 'dead');
    const t = C('t', 'enemy', 8);
    const behind = C('behind', 'enemy', -2);
    const st = { combatants: [a, ally, near, down, t, behind] };
    assert.equal(firstInPath(st, a, t, { ranged: true, range: 20 }), near);
    assert.equal(firstInPath(st, a, behind, { ranged: true, range: 20 }), behind); // the other way
    assert.equal(firstInPath(st, a, t, { ranged: true, range: 2 }), null); // nobody within 2
    assert.equal(firstInPath(st, a, t, { ranged: false, reach: 3 }), near); // melee: reach
    assert.equal(firstInPath(st, a, t, { ranged: false }), null); // reach defaults to 1
    near.status = 'dead';
    assert.equal(firstInPath(st, a, t, { ranged: true, range: 20 }), t);
});

test('aimBonus: the pack’s aim, else the rules’ aimBonus, else 0', () => {
    assert.equal(aimBonus({ pack: { aim: 3 }, rules: { aimBonus: 1 } }), 3);
    assert.equal(aimBonus({ pack: {}, rules: { aimBonus: 1 } }), 1);
    assert.equal(aimBonus({ pack: {}, rules: {} }), 0);
    assert.equal(aimBonus({ pack: { aim: 0 }, rules: { aimBonus: 4 } }), 0); // the pack's 0 wins
});

test('aimBonusFor: rules.aiming.bonus with {ACC} and {TURNS} (at least 1), else aimBonus', () => {
    const st = (bonus) => ({ pack: { aim: 2 }, rules: bonus ? { aiming: { bonus } } : {} });
    assert.equal(aimBonusFor(st(null), {}, { acc: 5 }), 2);
    assert.equal(aimBonusFor(st('{ACC} + {TURNS}'), { attrs: {} }, { acc: 3 }), 4);
    assert.equal(aimBonusFor(st('{ACC} + {TURNS}'), { attrs: {}, aimTurns: 3 }, { acc: 3 }), 6);
    assert.equal(aimBonusFor(st('{ACC} * 10'), { attrs: {} }, {}), 0); // no accuracy: 0
});

test('weaponAbility: the weapon strikes under the ability’s name, cost and limits; list effects add up', () => {
    const mw = { name: 'Sword', skill: 14, reach: 1, damage: { n: 2 }, uses: ['melee'], keywords: ['blade'], skillName: 'Blades', hb: { push: [1], condition: ['bleeding'] } };
    const w = { name: 'Power Strike', cost: 2, resource: 'FP', ability: 'power', perTurn: 1, perFight: 3, keywords: ['strike', 'blade'], hb: { withWeapon: true, condition: ['stunned'], dmgMod: 2 } };
    const x = weaponAbility(w, mw);
    assert.equal(x.name, 'Power Strike (Sword)');
    assert.deepEqual([x.skill, x.reach, x.damage], [14, 1, { n: 2 }]);
    assert.deepEqual([x.cost, x.resource, x.perTurn, x.perFight, x.viaAbility, x.skillName], [2, 'FP', 1, 3, 'Power Strike', 'Blades']);
    assert.equal(x.ability, undefined); // a weapon attack: it can be defended against
    assert.deepEqual(x.hb.condition, ['bleeding', 'stunned']);
    assert.deepEqual(x.hb.push, [1]);
    assert.equal(x.hb.dmgMod, 2);
    assert.equal('withWeapon' in x.hb, false);
    assert.deepEqual(x.keywords, ['blade', 'strike']);
    x.uses.push('x');
    assert.deepEqual(mw.uses, ['melee']); // a copy
});

test('hasDamage: a damage roll or damage parts', () => {
    assert.equal(hasDamage({ damage: { n: 1 } }), true);
    assert.equal(hasDamage({}), false);
    assert.equal(hasDamage(null), false);
});

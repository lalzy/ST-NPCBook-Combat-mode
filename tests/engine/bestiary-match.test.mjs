// Matching a new enemy to the Bestiary by what it is (goblin ~ goblin), at a 20% threshold.
import test from 'node:test';
import assert from 'node:assert/strict';
import { kindScore, kindCandidates, nameNewEnemy } from '../../src/bestiary/claim.js';

const grunt = { id: 'grunt_the_goblin', name: 'Grunt the Goblin' };
const pool = { grunt_the_goblin: grunt, kobold: { id: 'kobold', name: 'Kobold' }, kobbla: { id: 'kobbla', name: 'Kobbla' },
    bandit_leader: { id: 'bandit_leader', name: 'Bandit Leader' }, seraphina: { id: 'seraphina', name: 'Seraphina' } };
const ids = (e) => kindCandidates(e, pool).map(c => c.id);

test('a goblin is a goblin', () => {
    assert.equal(kindScore({ name: 'Goblin Scout', id: 'goblin_scout' }, grunt), 1);
    assert.deepEqual(ids({ name: 'Goblin Scout' }), ['grunt_the_goblin']);
    assert.deepEqual(ids({ name: 'Gob' }), ['grunt_the_goblin']);
});

test('kob is a kobold or Kobbla, not a goblin', () => assert.deepEqual(ids({ name: 'Kob' }).sort(), ['kobbla', 'kobold']));

test('all bandits are bandits', () => {
    for (const n of ['Bandit Warrior', 'Bandit Fighter', 'Bandit #23']) assert.deepEqual(ids({ name: n }), ['bandit_leader']);
});

test('people and other creatures do not match', () => {
    assert.deepEqual(ids({ name: 'Grey Wolf' }), []);
    assert.deepEqual(ids({ name: 'Mara' }), []);
});

test('dead instances are not offered', () => assert.deepEqual(kindCandidates({ name: 'Goblin' }, { g: { id: 'g', name: 'Goblin', dead: true } }), []));

test('a new enemy without a name gets one from its id', () => {
    assert.equal(nameNewEnemy({ id: 'goblin', new: true, enemy: true }).name, 'Goblin');
    assert.equal(nameNewEnemy({ id: 'to_be_allocated', new: true, enemy: true, traits: { race: 'goblin' } }).name, 'Goblin');
    assert.equal(nameNewEnemy({ id: 'mara', new: true, enemy: false }), undefined);
});

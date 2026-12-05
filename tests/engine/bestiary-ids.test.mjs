// Bestiary card ids (src/bestiary/store.js): unique across every template's Bestiary and NPC Book's libraries, made with
// NPC Book's own slugify / uniqueId.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULE } from '../../src/core/constants.js';
import { putCard, idTaken, uniqueId, cardIdFor, validId } from '../../src/bestiary/store.js';
import { fakeNpcBook } from '../fixtures/npcbook.mjs';

const fresh = (library = {}) => {
    window.NPCBook = fakeNpcBook({ library });
    const es = { [MODULE]: { rulesTemplates: { active: 'test:a', items: {} }, bestiaryBy: {} } };
    globalThis.SillyTavern = { getContext: () => ({ extensionSettings: es, saveSettingsDebounced() {} }) };
    return es;
};

test('idTaken: the Bestiary of any template, or NPC Book (its NPC Library / extension libraries)', () => {
    const es = fresh({ mara: { id: 'mara' } });
    putCard({ id: 'goblin', name: 'Goblin' });
    assert.equal(idTaken('goblin'), true);
    assert.equal(idTaken('mara'), true);
    assert.equal(idTaken('orc'), false);
    assert.equal(idTaken(''), false);
    es[MODULE].rulesTemplates.active = 'test:b'; // another template: the first one's cards still count
    assert.equal(idTaken('goblin'), true);
});

test('uniqueId: a slug of the name, _2, _3… while taken anywhere', () => {
    fresh({ bandit: { id: 'bandit' } });
    assert.equal(uniqueId('Cave Troll'), 'cave_troll');
    putCard({ id: 'goblin', name: 'Goblin' });
    assert.equal(uniqueId('Goblin'), 'goblin_2');
    putCard({ id: 'goblin_2', name: 'Goblin' });
    assert.equal(uniqueId('goblin'), 'goblin_3');
    assert.equal(uniqueId('Bandit'), 'bandit_2'); // taken in NPC Book's library
});

test('cardIdFor: a valid id as it is (lower case), else its slug; validId', () => {
    fresh();
    assert.equal(cardIdFor('Goblin_Scout'), 'goblin_scout');
    assert.equal(cardIdFor('goblin#1'), 'goblin_1');
    assert.equal(cardIdFor('  Grey Wolf '), 'grey_wolf');
    assert.equal(validId('goblin-2'), true);
    assert.equal(validId('_goblin'), false);
    assert.equal(validId('Goblin'), false);
});

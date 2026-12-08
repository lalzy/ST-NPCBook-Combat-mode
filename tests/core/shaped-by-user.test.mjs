// MONSTERS.md: the Neck's shape matches the user's sexual preference (the user's gender and sexuality, NPC Book's persona).
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { CORE_RULES, neckAppearance } from '../../src/core/core.js';

test('the Core rules shape the Neck by the user (shapedByUser)', () => {
    assert.deepEqual(normalizeRules(CORE_RULES).shapedByUser, ['neck']);
});

test('a Neck takes the shape the user is drawn to', () => {
    assert.equal(neckAppearance({ gender: 'female', sexuality: 'heterosexual' }), 'male');
    assert.equal(neckAppearance({ gender: 'male', sexuality: 'heterosexual' }), 'female');
    assert.equal(neckAppearance({ gender: 'female', sexuality: 'lesbian' }), 'female');
    assert.equal(neckAppearance({ gender: 'male', sexuality: 'gay' }), 'male');
    // no sexuality: the opposite of the user's gender
    assert.equal(neckAppearance({ gender: 'female', sexuality: '' }), 'male');
    // nothing filled: either
    assert.equal(neckAppearance({ gender: '', sexuality: '' }, () => 0.1), 'male');
    assert.equal(neckAppearance({ gender: '', sexuality: '' }, () => 0.9), 'female');
});

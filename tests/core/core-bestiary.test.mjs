// The Core Bestiary: the creatures the Core spells bring in by name go in the Core template's Bestiary, once each.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULE, SHEET_ID } from '../../src/core/constants.js';
import { CORE_BESTIARY, CORE_EFFECTS } from '../../src/core/core.js';
import { bestiary, seedTemplateBestiary, removeCard } from '../../src/bestiary/store.js';
import { fakeNpcBook } from '../fixtures/npcbook.mjs';
import { CORE_RACES, CORE_ABILITIES } from '../../../NPC-Book-character-sheet/src/library/core.js';

const withSettings = (stored) => {
    window.NPCBook = fakeNpcBook(); // an empty NPC Library: ids are only taken in the Bestiary
    const es = { [MODULE]: stored };
    globalThis.SillyTavern = { getContext: () => ({ extensionSettings: es, saveSettingsDebounced() {} }) };
    return es;
};
const RACES = CORE_RACES.map(r => r.name);
const fakeSheet = { extId: SHEET_ID, creatureSheet: ({ race, level }) => (RACES.includes(race) ? { enabled: true, created: true, race, level } : null) };

test('every creature a Core spell or effect brings in by name is in the Core Bestiary, of a Core race', () => {
    const names = CORE_BESTIARY.map(e => e.name);
    for (const e of CORE_BESTIARY) assert.ok(RACES.includes(e.race), `${e.name}: race ${e.race}`);
    const wanted = new Set();
    for (const a of CORE_ABILITIES) {
        const fx = String(a.effects || '');
        for (const m of fx.matchAll(/(?:^|;)\s*summon ([^,;]+),/g)) wanted.add(m[1].trim());
        for (const m of fx.matchAll(/(?:^|;)\s*place ([^,;]+)/g)) wanted.add(m[1].trim().replace(/\s+\d+$/, ''));
    }
    for (const d of CORE_EFFECTS) for (const c of d.conditions || []) if (c.onExpire?.rise) wanted.add(c.onExpire.rise);
    const animate = CORE_EFFECTS.find(d => d.name === 'animate-corpse');
    for (const v of Object.values(animate.defaults || {})) wanted.add(v);
    wanted.delete('Patron'); // each contract names its own
    for (const n of wanted) assert.ok(names.includes(n), `${n} is in the Core Bestiary`);
});

test("seeding: the Core template's Bestiary gets each creature once, with a sheet of its race; none can be deleted", () => {
    withSettings(undefined);
    assert.equal(seedTemplateBestiary(null), 0, 'no character sheet: nothing yet');
    assert.equal(Object.keys(bestiary()).length, 0);
    assert.equal(seedTemplateBestiary(fakeSheet), CORE_BESTIARY.length);
    const wall = bestiary().ice_wall;
    assert.equal(wall.name, 'Ice Wall');
    assert.deepEqual(wall.traits, { Race: 'Ice Wall' });
    assert.equal(wall.ext[SHEET_ID].race, 'Ice Wall');
    assert.equal(wall.kind, 'enemy');
    assert.equal(bestiary().giant_spider.ext[SHEET_ID].race, 'Spider');
    assert.equal(wall.builtIn, true);
    assert.equal(removeCard('ice_wall'), false, 'a template creature can\'t be deleted');
    assert.ok(bestiary().ice_wall);
    assert.equal(seedTemplateBestiary(fakeSheet), 0, 'each goes in once');
});

test('the Bestiary belongs to the rules template: another template has none of the Core creatures', () => {
    const es = withSettings(undefined);
    seedTemplateBestiary(fakeSheet);
    es[MODULE].rulesTemplates.active = 'builtin:none';
    assert.equal(seedTemplateBestiary(fakeSheet), 0, 'the None template brings no creatures');
    assert.equal(Object.keys(bestiary()).length, 0);
    es[MODULE].rulesTemplates.active = 'builtin:core';
    assert.equal(Object.keys(bestiary()).length, CORE_BESTIARY.length);
});

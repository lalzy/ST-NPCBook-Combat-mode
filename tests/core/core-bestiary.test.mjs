// The Core Bestiary: the creatures the Core spells bring in by name go in the Core template's bestiary library, once
// each, and the Bestiary shows them live from there (src/bestiary/library.js). Flush current Bestiary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULE, SHEET_ID } from '../../src/core/constants.js';
import { CORE_BESTIARY, CORE_EFFECTS } from '../../src/core/core.js';
import { bestiary, removeCard, putCard, getCard, flushBestiary } from '../../src/bestiary/store.js';
import { seedCoreCreatures, creatureList, getCreature, putCreature, removeCreature, restoreCoreCreatures } from '../../src/bestiary/library.js';
import { settings as settingsOf } from '../../src/core/settings.js';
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

test("the bestiary library: the Core template's creatures go in once each; the Bestiary shows them live, with a sheet of their race; none can be deleted there", () => {
    withSettings(undefined);
    window.NPCBookSheet = null;
    assert.equal(seedCoreCreatures(), CORE_BESTIARY.length);
    assert.equal(creatureList().length, CORE_BESTIARY.length);
    assert.equal(seedCoreCreatures(), 0, 'each goes in once');
    assert.equal(Object.keys(bestiary()).length, 0, 'no character sheet: no cards yet');
    window.NPCBookSheet = fakeSheet;
    assert.equal(Object.keys(bestiary()).length, CORE_BESTIARY.length);
    const wall = bestiary().ice_wall;
    assert.equal(wall.name, 'Ice Wall');
    assert.deepEqual(wall.traits, { Race: 'Ice Wall' });
    assert.equal(wall.ext[SHEET_ID].race, 'Ice Wall');
    assert.equal(wall.kind, 'enemy');
    assert.equal(bestiary().giant_spider.ext[SHEET_ID].race, 'Spider');
    assert.equal(wall.builtIn, true);
    assert.equal(removeCard('ice_wall'), false, 'a library creature can\'t be deleted from the Bestiary');
    assert.ok(bestiary().ice_wall);
    // nothing of it is stored in the Bestiary: a change in the library is what the Bestiary shows
    assert.equal(Object.keys(settingsOf().bestiaryBy['builtin:core'] || {}).length, 0);
    putCreature({ ...getCreature('ice_wall'), level: 7, description: 'Colder.' }, 'ice_wall');
    assert.equal(bestiary().ice_wall.ext[SHEET_ID].level, 7);
    assert.equal(bestiary().ice_wall.description, 'Colder.');
    // a card read is a copy: changing it changes nothing
    bestiary().ice_wall.name = 'Oops';
    assert.equal(bestiary().ice_wall.name, 'Ice Wall');
    removeCreature('ice_wall');
    assert.equal(bestiary().ice_wall, undefined, 'gone from the library, gone from the Bestiary');
    restoreCoreCreatures();
    assert.equal(bestiary().ice_wall.ext[SHEET_ID].level, CORE_BESTIARY.find(e => e.id === 'ice_wall').level, 'restored as it ships');
    delete window.NPCBookSheet;
});

test('Flush current Bestiary: every kept card goes (your own, the AI\'s, your edit of a library creature); the library creatures stay as the library has them', () => {
    withSettings(undefined);
    window.NPCBookSheet = fakeSheet;
    seedCoreCreatures();
    putCard({ id: 'goblin_x', name: 'Goblin X', traits: {}, ext: {}, auto: true });
    putCard({ ...getCard('ice_wall'), description: 'My own wall.' });
    assert.equal(getCard('ice_wall').description, 'My own wall.', 'your copy wins');
    assert.equal(getCard('ice_wall').builtIn, undefined, 'your copy is yours');
    assert.equal(flushBestiary(), 2);
    assert.equal(getCard('goblin_x'), null);
    assert.equal(getCard('ice_wall').description, CORE_BESTIARY.find(e => e.id === 'ice_wall').description);
    assert.equal(getCard('ice_wall').builtIn, true);
    delete window.NPCBookSheet;
});

test('the bestiary library belongs to the rules template: another template has none of the Core creatures', () => {
    const es = withSettings(undefined);
    window.NPCBookSheet = fakeSheet;
    seedCoreCreatures();
    es[MODULE].rulesTemplates.active = 'builtin:none';
    assert.equal(seedCoreCreatures(), 0, 'the None template brings no creatures');
    assert.equal(Object.keys(bestiary()).length, 0);
    es[MODULE].rulesTemplates.active = 'builtin:core';
    assert.equal(Object.keys(bestiary()).length, CORE_BESTIARY.length);
    delete window.NPCBookSheet;
});

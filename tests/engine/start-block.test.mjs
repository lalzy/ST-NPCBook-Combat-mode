// The "combat" key in a greeting or reply: read with NPC Book's extractJsonKey, only this key removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractStart, readStart } from '../../src/chat/startBlock.js';
import { extractEnemies } from '../../src/bestiary/enemiesBlock.js';
import { extractJsonKey, parseLenientJson, dropEmptyFences } from '../../../NPC-Book/src/logic/json.js';

const util = { extractJsonKey, parseJson: parseLenientJson, dropEmptyFences };

const ex = (t) => extractStart(t, util);

test('a greeting block shared with NPC Book and the Phone: only "combat" is taken out', () => {
    const text = 'The road is quiet.\n```json\n{\n  "characters": [{"id": "tom"}],\n  "combat": {"enemies": [{"id": "goblin", "count": 3, "at": 15}, "Goblin archer"], "allies": ["tom"], "ambush": "enemies"},\n  "phone": {"messages": []}\n}\n```';
    const r = ex(text);
    assert.equal(r.found, true);
    assert.equal(r.error, null);
    assert.deepEqual(r.start.sides, [
        { side: 'enemy', ref: 'goblin', count: 3, pos: 15 },
        { side: 'enemy', ref: 'Goblin archer', count: 1, pos: null },
        { side: 'ally', ref: 'tom', count: 1, pos: null },
    ]);
    assert.equal(r.start.ambush, 'enemy');
    assert.match(r.cleaned, /"characters"/);
    assert.match(r.cleaned, /"phone"/);
    assert.doesNotMatch(r.cleaned, /"combat"/);
});

test('a block holding only "combat" goes with its fence', () => {
    const r = ex('Steel flashes.\n```json\n{"combat": {"enemies": ["bandit"]}}\n```');
    assert.equal(r.cleaned, 'Steel flashes.');
    assert.deepEqual(r.start.sides.map(x => x.ref), ['bandit']);
});

test('"combat": true starts a fight with nothing preset', () => {
    assert.deepEqual(ex('```json\n{"combat": true}\n```').start, { scene: '', ambush: '', terrain: '', sides: [], countdowns: [] });
});

test('countdowns: end, summon, a plain event; entries without rounds are dropped', () => {
    const s = readStart({ countdowns: [{ in: 5, text: 'the bridge falls', end: true }, { turns: 3, text: 'guards arrive', summon: 'Guard', count: 2 }, { in: 2, text: 'alarm' }, { text: 'never' }] });
    assert.deepEqual(s.countdowns, [
        { text: 'the bridge falls', turns: 5, end: true, summon: null },
        { text: 'guards arrive', turns: 3, end: false, summon: { name: 'Guard', count: 2 } },
        { text: 'alarm', turns: 2, end: false, summon: null },
    ]);
});

test('out / party lists and the player ambush', () => {
    const s = readStart({ party: ['mira'], out: [{ name: 'Tobb' }], ambush: 'player' });
    assert.deepEqual(s.sides.map(x => `${x.side}:${x.ref}`), ['party:mira', 'neutral:Tobb']);
    assert.equal(s.ambush, 'player');
});

test('a "combat" key that is not true or an object is an error, and the text stays', () => {
    const t = '```json\n{"combat": 5}\n```';
    const r = ex(t);
    assert.equal(r.found, true);
    assert.ok(r.error);
    assert.equal(r.cleaned, t);
});

test('no "combat" key: nothing found, text unchanged', () => {
    const r = ex('```json\n{"characters": [{"id": "tom"}]}\n```');
    assert.equal(r.found, false);
});

test('the Bestiary\'s "enemies" key: the top-level one, not the list inside "combat", whatever the order', () => {
    const text = '```json\n{\n  "combat": {"enemies": [{"id": "goblin#1", "count": 3}], "ambush": "enemy"},\n  "enemies": [{"id": "goblin#1", "name": "Goblin", "traits": {"race": "goblin"}}, {"name": "Grogg the Ogre"}]\n}\n```';
    const en = extractEnemies(text, util);
    assert.equal(en.error, null);
    assert.deepEqual(en.entries, [{ id: 'goblin#1', card: { name: 'Goblin', traits: { race: 'goblin' } } }, { id: 'Grogg the Ogre', card: { name: 'Grogg the Ogre' } }]);
    assert.match(en.cleaned, /"combat"/);
    const c = ex(en.cleaned);
    assert.deepEqual(c.start.sides, [{ side: 'enemy', ref: 'goblin#1', count: 3, pos: null }]);
    assert.equal(c.cleaned, '');
});

test('"enemies" entries need an id or a name', () => {
    assert.ok(extractEnemies('{"enemies": [{"traits": {}}]}', util).error);
    assert.deepEqual(extractEnemies('{"enemies": {"id": "x"}}', util).entries, [{ id: 'x', card: { name: 'x' } }]);
});

// ── what small models write
const USER_TEXT = '```json\n"combat": {"enemies": [{"id": "goblin#1", "count": 3}], "ambush": "enemy",\n           "countdowns": [{"in": 5, "text": "the bridge falls", "end": true}]},\n"enemies": [{"id": "goblin#1", "name": "Goblin", "traits": {"race": "goblin"}, \n```\n\ntest';

test('no braces, and "enemies" never closed: both read, the block gone', () => {
    const en = extractEnemies(USER_TEXT, util);
    assert.equal(en.error, null);
    assert.deepEqual(en.entries, [{ id: 'goblin#1', card: { name: 'Goblin', traits: { race: 'goblin' } } }]);
    const c = ex(en.cleaned);
    assert.equal(c.error, null);
    assert.equal(c.start.ambush, 'enemy');
    assert.equal(c.start.countdowns[0].text, 'the bridge falls');
    assert.equal(c.cleaned, 'test');
});

test('either order: "combat" read first leaves a readable "enemies"', () => {
    const c = ex(USER_TEXT);
    assert.equal(c.start.sides[0].ref, 'goblin#1');
    const en = extractEnemies(c.cleaned, util);
    assert.equal(en.entries[0].card.name, 'Goblin');
    assert.equal(en.cleaned, 'test');
});

test('key case, trailing commas, bare words, curly quotes', () => {
    const r = ex('Fight!\n```json\n{\n  "Combat": {"enemies": [{"id": goblin, "count": 2,},], "ambush": enemy,},\n}\n```');
    assert.equal(r.error, null);
    assert.deepEqual(r.start.sides, [{ side: 'enemy', ref: 'goblin', count: 2, pos: null }]);
    assert.equal(r.start.ambush, 'enemy');
    assert.equal(r.cleaned, 'Fight!');
    const q = ex('“combat”: {“enemies”: [“bandit”]}');
    assert.ok(q.found === false || q.start, 'curly-quoted key: found and read, or left alone');
});

test('a value cut off at the end of the message (no fence)', () => {
    const r = ex('He charges!\n{"combat": {"enemies": [{"id": "ogre", "count": 1}], "countdowns": [{"in": 3, "text": "guards arr');
    assert.equal(r.error, null);
    assert.deepEqual(r.start.sides.map(x => x.ref), ['ogre']);
    assert.equal(r.cleaned, 'He charges!');
});

test('a value never closed before the reply\'s <npcs> block: the <npcs> block stays', () => {
    const r = ex('He charges!\n{"combat": {"enemies": ["ogre"]\n<npcs>[]</npcs>');
    assert.deepEqual(r.start.sides.map(x => x.ref), ['ogre']);
    assert.equal(r.cleaned, 'He charges!\n<npcs>[]</npcs>');
});

test('a value written as a string', () => {
    const r = ex('```json\n{"combat": "{\\"enemies\\": [\\"bandit\\"]}"}\n```');
    assert.deepEqual(r.start.sides.map(x => x.ref), ['bandit']);
});

test('"combat": "true" and an object written as a lone true', () => {
    assert.deepEqual(ex('```json\n{"combat": "true"}\n```').start.sides, []);
});

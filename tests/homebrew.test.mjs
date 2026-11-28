// Home-brew macros: {{haste}}, {{immunity cold}}… defined in rule data (Combat rules pack `macros`, or the sheet
// rules' definitions sent as `macroDefs`), never in the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../src/core/rules.js';
import { normalizePack } from '../../RollDice/src/system/packs.js';
import { buildCombatant, assignIds } from '../src/engine/combatants.js';
import { createCombat } from '../src/engine/state.js';
import { forceDice, clearForcedDice } from '../src/engine/dice.js';
import { applyDamage, defenseNumber } from '../src/engine/resolve.js';
import { actionsOf } from '../src/engine/lookup.js';
import { buildPrompt } from '../src/llm/prompt.js';
import { normalizeMacroDefs, macroArgs } from '../src/engine/homebrew.js';
import { macrosIn } from '../../NPC-Book-character-sheet/src/engine/macros.js';

const D20 = normalizePack({ id: 'd20-hb', base: GENERIC_D20 });

const HOMEBREW = {
    macros: [
        { name: 'extra-turn', params: ['n'], defaults: { n: '1' }, text: '{N} extra action(s) a turn', actions: 'max(1, floor({N}))' },
        { name: 'haste', params: ['times'], defaults: { times: '2' }, text: 'actions x{times}', actionsTimes: '{TIMES}' },
        { name: 'immunity', aliases: ['immune'], params: ['keyword'], text: 'immune to {keyword}', immune: ['{keyword}'] },
        { name: 'resist', params: ['keyword', 'mult'], defaults: { mult: '0.5' }, damageTaken: [{ match: '{keyword}', mult: '{MULT}' }] },
        { name: 'tough', params: ['n'], defaults: { n: '1' }, mods: { dr: '{N}', defense: '1' } },
    ],
};

const fighter = (over = {}) => ({
    key: 'npc-book-sheet:kara', sourceId: 'npc-book-sheet', name: 'Kara (you)', hp: 20, move: 6, speed: 6, ac: 12,
    attrs: { Str: 10, Dex: 10 },
    combat: [
        { group: 'Attack', name: 'Frost Bolt', target: 5 },
        { group: 'Damage', kind: 'damage', name: 'Frost Bolt Damage', n: 0, sides: 6, add: 6, type: 'cold' },
        { group: 'Attack', name: 'Mace Attack', target: 5 },
        { group: 'Damage', kind: 'damage', name: 'Mace Damage', n: 0, sides: 6, add: 6, type: 'bludgeoning', note: 'flaming' },
    ],
    ...over,
});
const yeti = (macros, over = {}) => ({
    key: 'npc-book-sheet:yeti', sourceId: 'npc-book-sheet', name: 'Yeti', hp: 30, move: 6, speed: 5, ac: 10, dr: 0,
    attrs: { Str: 10, Dex: 10 }, macros: macros.flatMap(t => macrosIn(t).map(m => ({ ...m, from: 'Trait' }))),
    combat: [{ group: 'Attack', name: 'Claw Attack', target: 4 }, { group: 'Damage', kind: 'damage', name: 'Claw Damage', n: 0, sides: 6, add: 3, type: 'slashing' }],
    ...over,
});

function fight(b, rules = HOMEBREW, a = fighter()) {
    const r = normalizeRules(rules);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, r, D20));
    return createCombat({ title: 'T', scene: 'S', combatants, rules: r, pack: D20, first: 'player' });
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const weapon = (c, name) => c.weapons.find(w => w.name.startsWith(name));

test('macro text: {{name}}, {{name:arg}}, {{name arg}} and several args', () => {
    assert.deepEqual(macrosIn('{{haste}}').map(m => [m.name, m.args]), [['haste', []]]);
    assert.deepEqual(macrosIn('Snow-born {{immunity cold}}').map(m => [m.name, m.args]), [['immunity', ['cold']]]);
    assert.deepEqual(macrosIn('{{extra-turn:2}}')[0].arg, '2');
    assert.deepEqual(macrosIn('{{resist fire, 0.25}}')[0].args, ['fire', '0.25']);
    assert.deepEqual(macroArgs({ name: 'x', arg: 'cold fire' }), ['cold', 'fire']); // older sources: only `arg`
});

test('{{haste}}: actions a turn doubled by the definition (and {{haste 3}} triples)', () => {
    assert.equal(actionsOf(by(fight(yeti(['{{haste}}'])), 'yeti')), 2);
    assert.equal(actionsOf(by(fight(yeti(['{{haste 3}}'])), 'yeti')), 3);
    // with an extra turn too: (1 + 1) × 2
    assert.equal(actionsOf(by(fight(yeti(['{{haste}}', '{{extra-turn}}'])), 'yeti')), 4);
    // not defined: does nothing
    assert.equal(actionsOf(by(fight(yeti(['{{haste}}']), {}), 'yeti')), 1);
    assert.match(buildPrompt(fight(yeti(['{{haste}}']))), /home-brew: haste \(actions x2\)/);
});

test('{{immunity cold}}: a cold attack does nothing, other attacks still hurt', () => {
    const st = fight(yeti(['{{immunity cold}}']));
    const a = by(st, 'kara'), t = by(st, 'yeti');
    applyDamage(st, a, t, weapon(a, 'Frost Bolt'));
    assert.equal(t.hp, 30); // damage on its own is stopped too
    st.turnLog = [];
    forceDice(15);
    // a full attack through the engine
    const { attack } = awaitImport;
    attack(st, a, t, weapon(a, 'Frost Bolt'), 0);
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /yeti is immune to cold/.test(l)), st.turnLog.join('\n'));
    assert.equal(t.hp, 30);
    forceDice(15);
    attack(st, a, t, weapon(a, 'Mace'), 0);
    clearForcedDice();
    assert.equal(t.hp, 24);
});

test('{{immune fire}} alias, an effect written on the weapon counts, several keywords at once', () => {
    // the Mace's own effect "flaming" (sheet: effects field, from = the item): a keyword of its attack
    const st = fight(yeti(['{{immune flaming cold}}']), HOMEBREW, fighter({ macros: [{ name: 'flaming', arg: '', args: [], from: 'Mace', row: 'item' }] }));
    const a = by(st, 'kara'), t = by(st, 'yeti');
    forceDice(15, 15);
    awaitImport.attack(st, a, t, weapon(a, 'Mace'), 0);
    awaitImport.attack(st, a, t, weapon(a, 'Frost Bolt'), 0);
    clearForcedDice();
    assert.equal(t.hp, 30);
    assert.equal(st.turnLog.filter(l => /is immune to/.test(l)).length, 2);
});

test('names and notes words are never keywords: "Mace" with "flaming" in its notes is not flaming', () => {
    const st = fight(yeti(['{{immune flaming}}']));
    const a = by(st, 'kara'), t = by(st, 'yeti');
    forceDice(15);
    awaitImport.attack(st, a, t, weapon(a, 'Mace'), 0);
    clearForcedDice();
    assert.ok(t.hp < 30, st.turnLog.join('\n'));
    assert.ok(!st.turnLog.some(l => /is immune to/.test(l)));
});

test('damageTaken: {{resist cold}} halves, {{resist cold 2}} doubles', () => {
    let st = fight(yeti(['{{resist cold}}']));
    applyDamage(st, by(st, 'kara'), by(st, 'yeti'), weapon(by(st, 'kara'), 'Frost Bolt'));
    assert.equal(by(st, 'yeti').hp, 27);
    assert.ok(st.turnLog.some(l => /× 0\.5 \(resist cold\)/.test(l)));
    st = fight(yeti(['{{resist cold 2}}']));
    applyDamage(st, by(st, 'kara'), by(st, 'yeti'), weapon(by(st, 'kara'), 'Frost Bolt'));
    assert.equal(by(st, 'yeti').hp, 18);
});

test('mods: always-on modifiers ({{tough 2}}: +2 DR, +1 defense)', () => {
    const st = fight(yeti(['{{tough 2}}']));
    const t = by(st, 'yeti');
    assert.equal(defenseNumber(st, t), 11);
    const pack = normalizePack({ id: 'd6-hb', base: CLASSIC_3D6 });
    const st2 = (() => {
        const r = normalizeRules(HOMEBREW);
        const e = assignIds([{ name: 'Kara', ch: fighter(), side: 'player', controller: 'user', pos: 0 }, { name: 'Yeti', ch: yeti(['{{tough 2}}']), side: 'enemy', controller: 'llm', pos: 1 }]);
        return createCombat({ title: 'T', scene: 'S', combatants: e.map(x => buildCombatant(x.ch, x, r, pack)), rules: r, pack, first: 'player' });
    })();
    applyDamage(st2, by(st2, 'kara'), by(st2, 'yeti'), weapon(by(st2, 'kara'), 'Mace'));
    assert.equal(by(st2, 'yeti').hp, 26); // 6 − DR 2
});

test('definitions sent with the character (sheet rules macroDefs); the Combat pack wins on the same name', () => {
    const defs = [{ name: 'haste', actionsTimes: '3' }, { name: 'frostborn', immune: ['cold'] }];
    let st = fight(yeti(['{{haste}}', '{{frostborn}}'], { macroDefs: defs }), {});
    assert.equal(actionsOf(by(st, 'yeti')), 3);
    assert.deepEqual(by(st, 'yeti').homebrew.immune, ['cold']);
    st = fight(yeti(['{{haste}}'], { macroDefs: defs }));
    assert.equal(actionsOf(by(st, 'yeti')), 2);
});

test('{{extra-turn}} does nothing without a definition; a rules macro of that name gives it meaning', () => {
    assert.equal(actionsOf(by(fight(yeti(['{{extra-turn:2}}']), {}), 'yeti')), 1);
    assert.equal(actionsOf(by(fight(yeti(['{{extra-turn:2}}'])), 'yeti')), 3);
    assert.equal(actionsOf(by(fight(yeti(['{{extra-turn}}']), { macros: [{ name: 'extra-turn', actions: '5' }] }), 'yeti')), 6);
});

test('bad definitions are dropped or reported', () => {
    const bad = [];
    const defs = normalizeMacroDefs([{ name: 'bad name' }, { name: 'ok', actions: 'floor(' }, { name: 'p', params: ['n'], actions: '{N} + 1' }], bad);
    assert.deepEqual(defs.map(d => d.name), ['ok', 'p']);
    assert.equal(defs[0].actions, '');
    assert.equal(bad.length, 1);
    assert.match(bad[0], /macros "ok" actions/);
});

// resolve.attack is exported; imported here so the tests read in order
import * as awaitImport from '../src/engine/resolve.js';
import { CLASSIC_3D6, GENERIC_D20 } from '../../RollDice/tests/fixtures/packs.mjs';

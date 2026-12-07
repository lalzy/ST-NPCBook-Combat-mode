// Effects API 2: the damage effect (several per attack, each with its own damage type), damage-type effects, and the
// ui an effect declares for the character sheet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { FIXTURE_PACKS } from '../../../RollDice/tests/fixtures/packs.mjs';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { applyDamage, damageParts } from '../../src/engine/resolve.js';
import { normalizeMacroDef } from '../../src/engine/homebrew.js';
import { CORE_EFFECTS } from '../../src/core/core.js';
import { effectSummary } from '../../src/effects/library.js';

const PACK = normalizePack(structuredClone(FIXTURE_PACKS.find(p => p.id === 'generic-default')));
const RULES = { macros: CORE_EFFECTS };

// the sword of cold: attack Swing with two damage effects and no damage of its own
const knight = (macros) => ({
    key: 'npc-book-sheet:knight', sourceId: 'npc-book-sheet', name: 'Knight', hp: 20, move: 6, speed: 6,
    attrs: { Vigor: 5 },
    combat: [{ group: 'Attack', name: 'Sword of cold Swing', target: 15, item: 'Sword of cold' }],
    macros,
});
const SWORD = [
    { name: 'damage', args: ['1d8', 'damage-cut'], from: 'Sword of cold Swing', row: 'attack' },
    { name: 'damage', args: ['3', 'damage-cold'], from: 'Sword of cold Swing', row: 'attack' },
];
const foe = (traits) => ({
    key: 'npc-book-sheet:foe', sourceId: 'npc-book-sheet', name: 'Foe', hp: 40, move: 6, speed: 5, dr: 0, attrs: { Vigor: 5 },
    combat: [{ group: 'Attack', name: 'Claw Attack', target: 4 }, { group: 'Damage', kind: 'damage', name: 'Claw Damage', n: 0, sides: 6, add: 1, type: 'cut' }],
    macros: traits.map(([name, ...args]) => ({ name, args, from: 'Trait', row: 'trait' })),
});
function fight(traits) {
    const r = normalizeRules(RULES);
    const entries = assignIds([
        { name: 'Knight', ch: knight(SWORD), side: 'player', controller: 'user', pos: 0 },
        { name: 'Foe', ch: foe(traits), side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, r, PACK));
    return createCombat({ title: 'T', scene: 'S', combatants, rules: r, pack: PACK, first: 'player' });
}
const by = (st, id) => st.combatants.find(c => c.id === id);

test('damage effects: each is a damage part with its own type (damage-cold → cold)', () => {
    const st = fight([]);
    const w = by(st, 'knight').weapons[0];
    assert.deepEqual(damageParts(w).map(p => [p.n, p.sides, p.add, p.type]), [[1, 8, 0, 'cut'], [0, 6, 3, 'cold']]);
    // the dice and types are not the attack's keywords (an immunity to cold must not stop the whole swing)
    assert.ok(!(w.keywords || []).includes('damage-cold'));
});

test('sword of cold: rolls the cut and adds the static cold', () => {
    const st = fight([]);
    forceDice(5);
    applyDamage(st, by(st, 'knight'), by(st, 'foe'), by(st, 'knight').weapons[0]);
    clearForcedDice();
    assert.equal(by(st, 'foe').hp, 40 - 5 - 3);
});

test('a cold-immune enemy takes the cut and ignores the cold', () => {
    const st = fight([['immune', 'damage-cold']]);
    forceDice(5);
    applyDamage(st, by(st, 'knight'), by(st, 'foe'), by(st, 'knight').weapons[0]);
    clearForcedDice();
    assert.equal(by(st, 'foe').hp, 35);
    assert.ok(st.turnLog.some(l => /immune to cold/.test(l)), st.turnLog.join('\n'));
});

test('immune to both cold and cut: nothing gets through; a plain word works too', () => {
    const st = fight([['immune', 'cold'], ['immune', 'damage-cut']]);
    forceDice(5);
    applyDamage(st, by(st, 'knight'), by(st, 'foe'), by(st, 'knight').weapons[0]);
    clearForcedDice();
    assert.equal(by(st, 'foe').hp, 40);
});

test('resist cold halves only the cold part', () => {
    const st = fight([['resist', 'damage-cold', '0.5']]);
    forceDice(5);
    applyDamage(st, by(st, 'knight'), by(st, 'foe'), by(st, 'knight').weapons[0]);
    clearForcedDice();
    assert.equal(by(st, 'foe').hp, 40 - 5 - 1); // 3 × 0.5 → 1
});

test('effect ui: fields per param and the ability fields it uses; damage-type kind', () => {
    const dmg = normalizeMacroDef(CORE_EFFECTS.find(d => d.name === 'damage'));
    assert.deepEqual(dmg.ui, { fields: { dice: 'dice', type: 'damageType' }, uses: ['successRoll'] });
    const cold = normalizeMacroDef(CORE_EFFECTS.find(d => d.name === 'damage-cold'));
    assert.deepEqual([cold.kind, cold.damageType], ['damage-type', 'cold']);
    assert.deepEqual(normalizeMacroDef({ name: 'x', params: ['a'], ui: { fields: { a: 'bogus' }, uses: ['dc', 'nope'] } }).ui, { fields: {}, uses: ['dc'] });
    const s = effectSummary(CORE_EFFECTS.find(d => d.name === 'heal'));
    assert.deepEqual(s.ui, { fields: { dice: 'dice' }, uses: ['successRoll', 'target'], aim: 'ally' });
    assert.equal(s.defaults.dice, '1d6');
});

test('an ability that does nothing by itself (fx none) but has a damage effect does that damage on a hit', async () => {
    const { attack } = await import('../../src/engine/resolve.js');
    const r = normalizeRules(RULES);
    const mage = { key: 'npc-book-sheet:mage', sourceId: 'npc-book-sheet', name: 'Mage', hp: 20, move: 6, speed: 6, attrs: { Acuity: 5 },
        combat: [{ group: 'Abilities', name: 'Frost Shard', target: 15, ability: 'spell', use: 'ranged', hits: 'roll' }],
        macros: [{ name: 'damage', args: ['4', 'damage-cold'], from: 'Frost Shard', row: 'ability' }] };
    const entries = assignIds([
        { name: 'Mage', ch: mage, side: 'player', controller: 'user', pos: 0 },
        { name: 'Foe', ch: foe([]), side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const st = createCombat({ title: 'T', scene: 'S', combatants: entries.map(e => buildCombatant(e.ch, e, r, PACK)), rules: r, pack: PACK, first: 'player' });
    forceDice(2, 2, 2, 6, 6, 6, 6, 6, 6);
    attack(st, by(st, 'mage'), by(st, 'foe'), by(st, 'mage').weapons[0], 0);
    clearForcedDice();
    assert.equal(by(st, 'foe').hp, 36, st.turnLog.join('\n'));
});

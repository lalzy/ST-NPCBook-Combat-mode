// The character sheet's item blocks in a fight: a sheet made with the sheet's own Generic (default) rules, sent the way
// its Roll Dice source sends it, then played with Combat Mode's Generic (default) rules and Roll Dice's Generic pack.
// Needs the sibling NPC-Book-character-sheet and RollDice folders (like setup-system.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setRules, compute, combatActions, totalDR, armorList, role, currentEntry, setCurrent, normalizeSheet } from '../../../NPC-Book-character-sheet/src/engine/index.js';
import { spentBack } from '../../src/ui/heldBack.js';
import { GENERIC_RULES as SHEET_GENERIC } from '../../../NPC-Book-character-sheet/tests/fixtures/generic-rules.mjs';
import { rollablesFor } from '../../../NPC-Book-character-sheet/src/integrations/rollDice/rollables.js';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { GENERIC } from '../../../RollDice/tests/fixtures/packs.mjs';
import { GENERIC_RULES } from '../fixtures/generic-rules.mjs';
import { BUILT_INS } from '../../src/core/builtins.js';
import { normalizeRules, fillRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds, itemPools } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { playerAction, startPlayerTurn, setReview } from '../../src/engine/turns.js';
import { parseReply } from '../../src/llm/parse.js';
import { validateReview } from '../../src/engine/validate.js';
import { canAfford, pool } from '../../src/engine/lookup.js';
import { buildSummary } from '../../src/ui/summary.js';
import { locationArmor, findLocation } from '../../src/engine/locations.js';

setRules(SHEET_GENERIC);
const PACK = normalizePack(structuredClone(GENERIC));
const byId = (st, id) => st.combatants.find(c => c.id === id);

/** What the sheet's Roll Dice source sends for a sheet (integrations/rollDice/source.js entryFor, without SillyTavern). */
function entry(sheet, key, name) {
    const c = compute(sheet);
    return {
        key: `NPC_Book_character_sheet:${key}`, sourceId: 'NPC_Book_character_sheet', name,
        rollables: rollablesFor(sheet), combat: combatActions(sheet), dr: totalDR(sheet), armor: armorList(sheet),
        hp: c.values[role('health')] ?? null, fp: c.values[role('stamina')] ?? null, move: c.move, speed: c.values[role('speed')] ?? null,
        ac: c.ac ?? null, attrs: { ...c.attrVal }, resources: c.resources, macros: [], macroDefs: [],
        hpName: role('health') || '', current: currentEntry(sheet),
    };
}

const archer = () => ({
    enabled: true,
    attrs: { BOD: 10, AGI: 12, MND: 10, SPI: 10 },
    skills: [{ name: 'Bow', attr: 'AGI', level: 14 }, { name: 'Sword', attr: 'AGI', level: 12 }],
    equipment: [
        { name: 'Bow', qty: 1, category: 'weapon', blocks: [
            { type: 'attack', roll: 'skill', skill: 'Bow', use: 'ranged', range: 100, damage: 'thr+1 imp' },
            { type: 'consumes', from: 'item', item: 'Arrows', per: 1 },
        ] },
        { name: 'Arrows', qty: 2, category: 'ammo', blocks: [] },
        { name: 'Magic wand', qty: 1, category: 'wand', blocks: [
            { type: 'ability', name: 'Firebolt', kind: 'spell', roll: 'fixed', level: '12', use: 'ranged', range: 30, damage: '2d fire', cost: 1, resource: 'charges:Charges' },
            { type: 'charges', name: 'Charges', left: 1, max: 10 },
        ] },
        { name: 'Rage blade', qty: 1, category: 'weapon', blocks: [
            { type: 'attack', roll: 'skill', skill: 'Sword', use: 'melee', damage: 'sw cut' },
            { type: 'consumes', from: 'pool', pool: 'FP', per: 2 },
        ] },
        { name: 'Helmet', qty: 1, category: 'armor', blocks: [{ type: 'defense', kind: 'armor', value: 3, slots: 'head' }] },
        { name: 'Cloak', qty: 1, category: 'armor', blocks: [{ type: 'defense', kind: 'armor', value: 1, slots: 'all' }] },
    ],
});
const brute = () => ({ enabled: true, attrs: { BOD: 10, AGI: 10, MND: 10, SPI: 10 }, skills: [], equipment: [] });

function fight({ a = archer(), dist = 20 } = {}) {
    const rules = normalizeRules(GENERIC_RULES);
    const entries = assignIds([
        { name: 'Ria', ch: entry(a, 'user', 'Ria (you)'), side: 'player', controller: 'user', pos: 0 },
        { name: 'Brute', ch: entry(brute(), 'brute', 'Brute'), side: 'enemy', controller: 'llm', pos: dist },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, rules, PACK));
    const st = createCombat({ title: 'T', scene: 'S', combatants, rules, pack: PACK, first: 'player' });
    setReview(st, validateReview(st, parseReply('NARRATION:\nGo.\nREACTIONS:\n', st)));
    startPlayerTurn(st);
    return st;
}

test('Core and None ship; the old Generic rules (a test fixture now) still read without problems', () => {
    assert.deepEqual(BUILT_INS.map(b => b.id), ['builtin:core', 'builtin:none']);
    const r = normalizeRules(fillRules(GENERIC_RULES));
    assert.equal(r.name, 'Generic (default)');
    assert.equal(r.deathAtHp, '-{HPMAX}');
    assert.deepEqual(r.initiative, { mode: 'stat', stat: 'Speed', ties: 'side', dice: '' });
    assert.equal(r.hitLocations.armor, 'location');
    assert.deepEqual(r.hitLocations.list.map(l => l.name), ['head', 'shoulders', 'torso', 'arms', 'hands', 'legs', 'feet']);
    assert.equal(r.castBreak.mod, '-{INJURY}');
    assert.equal(r.injuryRolls.length, 1);
    assert.equal(r.aiming.bonus, '{TURNS}');
    assert.equal(r.rangeMods[0].table.length, 5);
});








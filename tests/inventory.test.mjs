// The character sheet's item blocks in a fight: a sheet made with the sheet's own Generic (default) rules, sent the way
// its Roll Dice source sends it, then played with Combat Mode's Generic (default) rules and Roll Dice's Generic pack.
// Needs the sibling NPC-Book-character-sheet and RollDice folders (like setup-system.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { setRules, compute, combatActions, totalDR, armorList, role, currentEntry, setCurrent, normalizeSheet } from '../../NPC-Book-character-sheet/src/engine/index.js';
import { spentBack } from '../src/ui/heldBack.js';
import { GENERIC_RULES as SHEET_GENERIC } from '../../NPC-Book-character-sheet/tests/fixtures/generic-rules.mjs';
import { rollablesFor } from '../../NPC-Book-character-sheet/src/integrations/rollDice/rollables.js';
import { normalizePack } from '../../RollDice/src/system/packs.js';
import { GENERIC } from '../../RollDice/tests/fixtures/packs.mjs';
import { GENERIC_RULES } from './fixtures/generic-rules.mjs';
import { BUILT_INS } from '../src/core/builtins.js';
import { normalizeRules, fillRules } from '../src/core/rules.js';
import { buildCombatant, assignIds, itemPools } from '../src/engine/combatants.js';
import { createCombat } from '../src/engine/state.js';
import { forceDice, clearForcedDice } from '../src/engine/dice.js';
import { playerAction, startPlayerTurn, setReview } from '../src/engine/turns.js';
import { parseReply } from '../src/llm/parse.js';
import { validateReview } from '../src/engine/validate.js';
import { canAfford, pool } from '../src/engine/lookup.js';
import { buildSummary } from '../src/ui/summary.js';
import { locationArmor, findLocation } from '../src/engine/locations.js';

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

test('item attacks, ammo, pool costs and item charges come through from the sheet', () => {
    const st = fight();
    const ria = byId(st, 'ria');
    const bow = ria.weapons.find(w => /^Bow/.test(w.name));
    assert.equal(bow.ranged, true);
    assert.equal(bow.range, 100);
    assert.equal(bow.item, 'Bow');
    assert.deepEqual(bow.uses, [{ resource: 'Arrows', cost: 1, ammo: true }]);
    const blade = ria.weapons.find(w => /^Rage blade/.test(w.name));
    assert.deepEqual(blade.uses, [{ resource: 'FP', cost: 2 }]);
    const bolt = ria.weapons.find(w => /^Firebolt/.test(w.name));
    assert.equal(bolt.resource, 'Charges (Magic wand)');
    assert.equal(bolt.cost, 1);
    // ammo and charges are resources of their own (FP stays the first)
    assert.equal(ria.fpName, 'FP');
    assert.deepEqual(ria.pools.filter(p => p.kind).map(p => [p.name, p.cur, p.max, p.kind]), [['Arrows', 2, 2, 'ammo'], ['Charges (Magic wand)', 1, 10, 'charges']]);
    // armor on "all" counts everywhere; the helmet only on the head
    assert.deepEqual(ria.armor.map(a => [a.name, a.dr, a.covers]), [['Helmet', 3, ['head']], ['Cloak', 1, []]]);
    assert.equal(locationArmor(st, ria, findLocation(st, 'head', ria), ria.dr, 0), 4);
    assert.equal(locationArmor(st, ria, findLocation(st, 'torso', ria), ria.dr, 0), 1);
});

test('each shot uses up ammo; out of ammo the attack is skipped', () => {
    const st = fight();
    const ria = byId(st, 'ria');
    forceDice(3, 3, 3, 6, 6, 6, 1, 5);
    playerAction(st, { actor: 'ria', action: 'attack', target: 'brute', weapon: 'Bow' });
    clearForcedDice();
    assert.equal(pool(ria, 'Arrows').cur, 1, st.turnLog.join('\n'));
    assert.ok(st.turnLog.some(l => /ria uses 1 Arrows on Bow.* · Arrows 1\/2/.test(l)), st.turnLog.join('\n'));
    pool(ria, 'Arrows').set(0);
    assert.equal(canAfford(ria, ria.weapons.find(w => /^Bow/.test(w.name))), false);
    ria.acted = false;
    const hp = byId(st, 'brute').hp;
    playerAction(st, { actor: 'ria', action: 'attack', target: 'brute', weapon: 'Bow' });
    assert.ok(st.turnLog.some(l => /Bow.*: out of Arrows \(needs 1, has 0\) · step skipped/.test(l)), st.turnLog.join('\n'));
    assert.equal(byId(st, 'brute').hp, hp);
    assert.match(buildSummary(st), /Ria.*Arrows 0 left \(used 2\)/);
});

test('an item ability spends its own charges, never FP; empty, it is skipped', () => {
    const st = fight();
    const ria = byId(st, 'ria');
    const fp = ria.fp;
    forceDice(3, 3, 3, 6, 6, 6, 3, 3, 1);
    playerAction(st, { actor: 'ria', action: 'cast', target: 'brute', weapon: 'Firebolt' });
    clearForcedDice();
    assert.equal(pool(ria, 'Charges (Magic wand)').cur, 0);
    assert.equal(ria.fp, fp);
    ria.acted = false;
    playerAction(st, { actor: 'ria', action: 'cast', target: 'brute', weapon: 'Firebolt' });
    assert.ok(st.turnLog.some(l => /Firebolt.*: not enough Charges \(Magic wand\) \(needs 1, has 0\)/.test(l)), st.turnLog.join('\n'));
});

test('a Consumes block on a resource pool spends it per attack', () => {
    const st = fight({ dist: 1 });
    const ria = byId(st, 'ria');
    const fp = ria.fp;
    forceDice(3, 3, 3, 6, 6, 6, 5, 1);
    playerAction(st, { actor: 'ria', action: 'attack', target: 'brute', weapon: 'Rage blade' });
    clearForcedDice();
    assert.equal(ria.fp, fp - 2);
});

test('unlimited item charges are not tracked and cost nothing', () => {
    const a = archer();
    a.equipment[2].blocks[1].left = '';
    const pools = itemPools(entry(a, 'user', 'Ria'));
    assert.deepEqual(pools.find(p => p.kind === 'charges'), { name: 'Charges (Magic wand)', cur: 0, max: 0, kind: 'charges', item: 'Magic wand' });
    const st = fight({ a });
    const ria = byId(st, 'ria');
    const fp = ria.fp;
    forceDice(3, 3, 3, 6, 6, 6, 3, 3, 1);
    playerAction(st, { actor: 'ria', action: 'cast', target: 'brute', weapon: 'Firebolt' });
    clearForcedDice();
    assert.equal(ria.fp, fp);
});

test('Roll Dice handshake: Combat Mode tells Roll Dice it is running', async () => {
    const { announceCombat } = await import('../src/bridge/rolldice.js');
    const { setCombatActive, combatActive } = await import('../../RollDice/src/core/sources.js');
    setCombatActive(null);
    announceCombat({ setCombatActive });
    assert.equal(combatActive(), true);
    setCombatActive(null);
    assert.doesNotThrow(() => announceCombat(null));
});

test('after a fight (End & send summary): health, resources, ammo and item charges go back to the sheet; the next fight starts from them', () => {
    const sheet = normalizeSheet(archer());
    const st = fight({ a: sheet });
    const ria = byId(st, 'ria');
    ria.hp -= 5;
    ria.fp -= 2;
    ria.pools.find(p => p.name === 'Arrows').cur = 1;
    ria.pools.find(p => p.name === 'Charges (Magic wand)').cur = 0;
    const calls = [];
    globalThis.window = { NPCBookSheet: {
        setCurrent: (k, v) => { calls.push(['current', k, v]); return setCurrent(sheet, v); },
        setItemQty: (k, item, q) => { calls.push(['qty', k, item, q]); sheet.equipment.find(e => e.name === item).qty = q; return true; },
        setItemCharges: (k, item, name, left) => { calls.push(['charges', k, item, name, left]); sheet.equipment.find(e => e.name === item).blocks.find(b => b.type === 'charges' && b.name === name).left = left; return true; },
    } };
    try { spentBack(st); } finally { delete globalThis.window; }
    assert.deepEqual(calls.map(x => x.slice(0, 2)), [['current', 'user'], ['qty', 'user'], ['charges', 'user']]);
    assert.equal(calls[0][2][role('health')], ria.hp);
    assert.equal(calls[0][2].FP, ria.fp);
    assert.equal(sheet.equipment.find(e => e.name === 'Arrows').qty, 1);
    assert.equal(sheet.equipment.find(e => e.name === 'Magic wand').blocks[1].left, 0);
    assert.deepEqual(currentEntry(sheet), { hp: ria.hp, resources: { FP: ria.fp } });
    // the next fight starts hurt and tired, with one arrow
    const next = byId(fight({ a: sheet }), 'ria');
    assert.equal(next.hp, ria.hp);
    assert.equal(next.maxHp, ria.maxHp);
    assert.equal(next.fp, ria.fp);
    assert.equal(next.pools.find(p => p.name === 'Arrows').cur, 1);
});

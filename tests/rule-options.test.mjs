// Rule options that used to be fixed in the code: retreat per defense, per-defense modifiers (macros and action
// modes), dice in a macro's damage modifier, critical ranges that move with skill, and moving data saved under old keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../src/core/rules.js';
import { normalizePack } from '../../RollDice/src/system/packs.js';
import { read } from '../../RollDice/src/system/resolve.js';
import { buildCombatant, assignIds } from '../src/engine/combatants.js';
import { createCombat } from '../src/engine/state.js';
import { forceDice, clearForcedDice } from '../src/engine/dice.js';
import { finishDefense, retreatBonus, retreatText, defenseMod, applyDamage } from '../src/engine/resolve.js';
import { normalizeMacroDefs } from '../src/engine/homebrew.js';
import { packFor, setSystem } from '../src/engine/system.js';
import { systemApi } from '../../RollDice/src/system/index.js';
import { playerAction, startPlayerTurn, setReview } from '../src/engine/turns.js';
import { parseReply } from '../src/llm/parse.js';
import { validateReview } from '../src/engine/validate.js';
import { migrateSettings, migrateChatMeta, messageData } from '../src/core/migrate.js';
import { MODULE, SHEET_ID } from '../src/core/constants.js';

const pack = normalizePack({ id: 'd6-opt', base: 'classic-3d6', defense: { retreat: true } });
const by = (st, id) => st.combatants.find(c => c.id === id);
const def = (c, name) => c.defenses.find(d => d.name.startsWith(name));

const kara = (over = {}) => ({
    key: `${SHEET_ID}:kara`, sourceId: SHEET_ID, name: 'Kara (you)', hp: 12, move: 6, speed: 6, dr: 0,
    attrs: { Str: 12, Dex: 12 },
    combat: [
        { group: 'Attack', name: 'Sword Attack', target: 14 },
        { group: 'Damage', kind: 'damage', name: 'Sword Damage', n: 0, sides: 6, add: 5, type: 'cut' },
        { group: 'Defense', name: 'Parry (Sword)', target: 10 },
        { group: 'Defense', name: 'Block (Shield)', target: 10 },
        { group: 'Defense', name: 'Dodge', target: 10 },
    ],
    ...over,
});
const brute = (over = {}) => ({
    key: `${SHEET_ID}:brute`, sourceId: SHEET_ID, name: 'Brute', hp: 30, move: 5, speed: 5, dr: 0, attrs: { Str: 12, Dex: 10 },
    combat: [{ group: 'Attack', name: 'Axe Attack', target: 12 }, { group: 'Damage', kind: 'damage', name: 'Axe Damage', n: 0, sides: 6, add: 4, type: 'cut' }],
    ...over,
});

function fight({ rules = {}, p = pack, a = kara(), b = brute() } = {}) {
    const r = normalizeRules(rules);
    const e = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    return createCombat({ title: 'T', scene: 'S', combatants: e.map(x => buildCombatant(x.ch, x, r, p)), rules: r, pack: p, first: 'player' });
}
/** Brute's axe hits Kara and waits for her defense. */
const pendingHit = (st) => { st.pending = { type: 'defend', attacker: 'brute', target: 'kara', weapon: { ...by(st, 'brute').weapons[0] }, margin: 1, crit: null }; st.turnLog = []; };

test('retreat: one number adds to every defense', () => {
    const st = fight({ rules: { retreatBonus: 3 } });
    const k = by(st, 'kara');
    assert.equal(retreatBonus(st, def(k, 'Dodge')), 3);
    assert.equal(retreatBonus(st, def(k, 'Block')), 3);
    assert.equal(retreatText(st), '+3');
});

test('retreat: per defense ({ dodge: 3, parry: 1, block: 1 })', () => {
    const st = fight({ rules: { retreatBonus: { Dodge: 3, parry: 1, block: 1 } } });
    const k = by(st, 'kara');
    assert.equal(retreatBonus(st, def(k, 'Dodge')), 3);
    assert.equal(retreatBonus(st, def(k, 'Parry')), 1);
    assert.equal(retreatBonus(st, def(k, 'Block')), 1);
    assert.match(retreatText(st), /\+3 dodge, \+1 parry, \+1 block/);
    // Parry 10 + 1 = 11 against a roll of 11: made only with the parry's own bonus
    pendingHit(st); forceDice(4, 4, 3);
    finishDefense(st, 'Parry (Sword)', { retreat: true });
    clearForcedDice();
    assert.equal(k.hp, 12, st.turnLog.join('\n'));
    assert.equal(retreatBonus(fight({ rules: { retreatBonus: { dodge: 3 } }, p: normalizePack({ id: 'x', base: 'classic-3d6' }) }), def(k, 'Dodge')), 0, 'off when the pack has no retreat');
});

test('macro mods: a key named after a defense modifies that defense only (shield bonus on Block)', () => {
    const macros = [{ name: 'shield-db', params: ['n'], defaults: { n: '2' }, mods: { block: '{N}' } }];
    const st = fight({ rules: { macros }, a: kara({ macros: [{ name: 'shield-db', args: ['2'], from: 'Item' }] }) });
    const k = by(st, 'kara');
    assert.equal(defenseMod(st, k, def(k, 'Block')), 2);
    assert.equal(defenseMod(st, k, def(k, 'Parry')), 0);
    assert.equal(defenseMod(st, k, def(k, 'Dodge')), 0);
    // Block 10 + 2 = 12 against 12: made
    pendingHit(st); forceDice(4, 4, 4);
    finishDefense(st, 'Block (Shield)', {});
    clearForcedDice();
    assert.equal(k.hp, 12, st.turnLog.join('\n'));
});

test('action modes: per-defense modifiers (all-out defense +2 dodge only)', () => {
    const rules = { actions: [{ id: 'all_out_defense', effect: 'maneuver', self: { dodge: 2 } }] };
    const st = fight({ rules });
    setReview(st, validateReview(st, parseReply('NARRATION:\nGo.\nREACTIONS:\n', st)));
    startPlayerTurn(st);
    const k = by(st, 'kara');
    playerAction(st, { actor: 'kara', action: 'all_out_defense' });
    assert.equal(defenseMod(st, k, def(k, 'Dodge')), 2);
    assert.equal(defenseMod(st, k, def(k, 'Parry')), 0);
});

test('macro mods.damage takes dice: {{flame}} adds 1d6 to every damage roll', () => {
    const macros = [{ name: 'flame', params: ['n'], defaults: { n: '1' }, mods: { damage: '{N}d6 + 1' } }];
    const bad = [];
    const [d] = normalizeMacroDefs(macros, bad);
    assert.deepEqual(bad, []);
    assert.deepEqual(d.damageDice, [{ count: '{N}', sides: 6 }]);
    const st = fight({ rules: { macros }, a: kara({ macros: [{ name: 'flame', args: ['2'], from: 'Item' }] }) });
    forceDice(3, 4);
    applyDamage(st, by(st, 'kara'), by(st, 'brute'), by(st, 'kara').weapons[0]);
    clearForcedDice();
    assert.equal(by(st, 'brute').hp, 30 - (5 + 1 + 3 + 4));
    const bad2 = [];
    normalizeMacroDefs([{ name: 'x', mods: { damage: '-1d6' } }], bad2);
    assert.ok(bad2.some(b => /dice can only be added/.test(b)));
});

test('critical ranges move with skill: critSuccessMax / critFailureMin as {SKILL} formulas', () => {
    setSystem({ ...systemApi(), get: () => normalizePack({ id: 'c', base: 'classic-3d6', crit: { mode: 'total', success: '3-4', failure: '18' } }) });
    const rules = normalizeRules({ critSuccessMax: '4 + min(2, max(0, {SKILL} - 14))', critFailureMin: 'min(17 + min(1, max(0, {SKILL} - 15)), {SKILL} + 10)' });
    const p = packFor(rules, 'c');
    assert.equal(read(p, [5], 14).crit, null);
    assert.equal(read(p, [5], 15).crit, 'success');
    assert.equal(read(p, [6], 16).crit, 'success');
    assert.equal(read(p, [17], 12).crit, 'failure');
    assert.equal(read(p, [17], 16).crit, null);
    assert.equal(read(p, [16], 6).crit, 'failure');
    const fixed = packFor(normalizeRules({ critSuccessMax: 5 }), 'c');
    assert.equal(fixed.crit.success, '3-5');
    assert.equal(normalizeRules({ critSuccessMax: 'nonsense(' }).critSuccessMax, null);
    setSystem(systemApi());
});

test('saved data under the old keys moves to the new ones', () => {
    const es = { gurps_combat: { debug: true, sideMemory: { 'gurps:mira': 'ally', bob: 'party' }, bestiary: { gob: { id: 'gob', ext: { gurps: { enabled: true } } } } } };
    assert.equal(migrateSettings(es), true);
    assert.equal(es.gurps_combat, undefined);
    assert.equal(es[MODULE].debug, true);
    assert.deepEqual(es[MODULE].sideMemory, { [`${SHEET_ID}:mira`]: 'ally', bob: 'party' });
    assert.deepEqual(es[MODULE].bestiary.gob.ext, { [SHEET_ID]: { enabled: true } });
    assert.equal(migrateSettings(es), false, 'nothing left to move');
    const meta = { gurps_combat: { combatants: [{ id: 'mira', key: 'gurps:mira', sourceId: 'gurps' }] }, gurps_combat_dead: { ids: ['gob'] } };
    assert.equal(migrateChatMeta(meta), true);
    assert.deepEqual(meta[MODULE].combatants[0], { id: 'mira', key: `${SHEET_ID}:mira`, sourceId: SHEET_ID });
    assert.deepEqual(meta[`${MODULE}_dead`], { ids: ['gob'] });
    assert.equal(meta.gurps_combat, undefined);
    assert.deepEqual(messageData({ extra: { gurps_combat: { dead: ['x'] } } }), { dead: ['x'] });
    const keep = { [MODULE]: { a: 1 }, gurps_combat: { a: 2 } };
    migrateChatMeta(keep);
    assert.deepEqual(keep, { [MODULE]: { a: 1 } }, 'new data is never overwritten');
});

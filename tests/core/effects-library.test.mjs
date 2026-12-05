// The effects library: effects are defined once (Combat Mode settings), picked by name on sheets, and reach every fight.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULE, SHEET_ID } from '../../src/core/constants.js';
import { activeRules } from '../../src/core/settings.js';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant } from '../../src/engine/combatants.js';
import { effectList, importEffects, exportEffects, putEffect, removeEffect, effectsApi, getEffect } from '../../src/effects/library.js';

const withSettings = (stored, sheet = undefined) => {
    const es = { [MODULE]: stored, ...(sheet ? { [SHEET_ID]: sheet } : {}) };
    globalThis.SillyTavern = { getContext: () => ({ extensionSettings: es, saveSettingsDebounced() {} }) };
    return es;
};

/** Stored settings with the Core rules' effects library holding these effects. */
const lib = (effects, coreSeen = []) => ({ effectsBy: { 'builtin:core': { effects, coreSeen } } });

const QUICK = { name: 'quick', text: 'one extra action a turn', actions: '1' };
const RESIST = { name: 'resist', text: 'half damage of a kind', params: ['kind'], damageTaken: [{ match: '{kind}', mult: '0.5' }] };


test('the API other extensions read: names, text and params, never the internals', () => {
    withSettings(lib([RESIST]));
    const api = effectsApi();
    assert.deepEqual(api.list(), [{ name: 'resist', text: 'half damage of a kind', params: ['kind'], aliases: [], defaults: { kind: '' }, kind: '', damageType: '', ui: { fields: {}, uses: [] } }]);
    assert.ok(api.has('resist'));
    assert.equal(api.get('nope'), null);
});

test('a fight reads the library: an effect a sheet picks does what the library says', () => {
    withSettings(lib([QUICK]));
    const rules = normalizeRules(activeRules());
    assert.ok(rules.macros.some(m => m.name === 'quick'));
    const ch = { key: 'cs:gob', name: 'Goblin', hp: 10, combat: [], rollables: [], macros: [{ name: 'quick', from: 'trait' }] };
    const c = buildCombatant(ch, { id: 'g', side: 'enemy', controller: 'llm' }, rules);
    assert.equal(c.extraTurns, 1);
    // not in the library: nothing happens
    withSettings(lib([]));
    const c2 = buildCombatant(ch, { id: 'g', side: 'enemy', controller: 'llm' }, normalizeRules(activeRules()));
    assert.equal(c2.extraTurns, 0);
});

test('core effects: added once; deleted ones stay gone; a same-named effect of the user stays theirs', async () => {
    const { seedCoreEffects } = await import('../../src/effects/library.js');
    const { CORE_EFFECTS } = await import('../../src/core/core.js');
    // the user has their own "heal"; "blind" was offered before and deleted
    const es = withSettings(lib([{ name: 'heal', text: 'mine', heal: '1' }], ['blind']));
    const added = seedCoreEffects();
    const names = effectList().map(d => d.name);
    assert.ok(names.includes('knockdown') && names.includes('block') && names.includes('shield'), names.join(', '));
    assert.ok(!names.includes('blind'), 'deleted before: not brought back');
    assert.equal(getEffect('heal').text, 'mine', 'a same-named effect of the user stays theirs');
    assert.equal(added, CORE_EFFECTS.length - 2);
    assert.equal(seedCoreEffects(), 0, 'only once');
    assert.equal(es[MODULE].effectsBy['builtin:core'].coreSeen.length, CORE_EFFECTS.length);
});

test('each rules template has its own effects library: the Core rules bring the core effects, another template its own', async () => {
    const { seedCoreEffects } = await import('../../src/effects/library.js');
    const es = withSettings({ rulesTemplates: { active: 'scifi', items: { scifi: { name: 'Sci-fi', rules: { name: 'Sci-fi', effects: [{ name: 'emp', text: 'shorts out machines' }] } } } } });
    seedCoreEffects();
    putEffect({ name: 'laser-burn', text: 'mine' });
    assert.deepEqual(effectList().map(d => d.name).sort(), ['emp', 'laser-burn']);
    es[MODULE].rulesTemplates.active = 'builtin:core';
    seedCoreEffects();
    const core = effectList().map(d => d.name);
    assert.ok(core.includes('block') && !core.includes('emp') && !core.includes('laser-burn'));
    assert.ok(!activeRules().macros.some(m => m.name === 'emp'));
    es[MODULE].rulesTemplates.active = 'scifi';
    assert.ok(effectList().some(d => d.name === 'laser-burn'), 'your own effect stays with its template');
});


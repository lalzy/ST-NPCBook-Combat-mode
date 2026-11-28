// The effects library: effects are defined once (Combat Mode settings), picked by name on sheets, and reach every fight.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULE, SHEET_ID } from '../src/core/constants.js';
import { activeRules } from '../src/core/settings.js';
import { normalizeRules } from '../src/core/rules.js';
import { buildCombatant } from '../src/engine/combatants.js';
import { effectList, importEffects, exportEffects, putEffect, removeEffect, migrateEffects, effectsApi, getEffect } from '../src/effects/library.js';

const withSettings = (stored, sheet = undefined) => {
    const es = { [MODULE]: stored, ...(sheet ? { [SHEET_ID]: sheet } : {}) };
    globalThis.SillyTavern = { getContext: () => ({ extensionSettings: es, saveSettingsDebounced() {} }) };
    return es;
};

const QUICK = { name: 'quick', text: 'one extra action a turn', actions: '1' };
const RESIST = { name: 'resist', text: 'half damage of a kind', params: ['kind'], damageTaken: [{ match: '{kind}', mult: '0.5' }] };

test('import, export and edit: names are lower-case, the same name is replaced or kept', () => {
    withSettings(undefined);
    let r = importEffects({ effects: [QUICK, RESIST, { name: 'Bad Name!' }] });
    assert.equal(r.added, 2);
    assert.equal(r.bad.length, 1);
    assert.deepEqual(effectList().map(d => d.name), ['quick', 'resist']);
    r = importEffects([{ ...QUICK, actions: '2' }], 'keep');
    assert.equal(r.kept, 1);
    assert.equal(getEffect('quick').actions, '1');
    r = importEffects([{ ...QUICK, actions: '2' }]);
    assert.equal(r.replaced, 1);
    assert.equal(getEffect('QUICK').actions, '2');
    assert.deepEqual(exportEffects().effects.map(d => d.name), ['quick', 'resist']);
    assert.equal(exportEffects().format, 'combat-mode-effects');
    assert.deepEqual(putEffect({ name: 'swift', text: 'renamed', actions: '1' }, 'quick'), []);
    assert.deepEqual(effectList().map(d => d.name), ['resist', 'swift']);
    assert.ok(removeEffect('swift'));
    assert.equal(effectList().length, 1);
});

test('the API other extensions read: names, text and params, never the internals', () => {
    withSettings({ effects: [RESIST] });
    const api = effectsApi();
    assert.deepEqual(api.list(), [{ name: 'resist', text: 'half damage of a kind', params: ['kind'], aliases: [] }]);
    assert.ok(api.has('resist'));
    assert.equal(api.get('nope'), null);
});

test('a fight reads the library: an effect a sheet picks does what the library says', () => {
    withSettings({ effects: [QUICK] });
    const rules = normalizeRules(activeRules());
    assert.ok(rules.macros.some(m => m.name === 'quick'));
    const ch = { key: 'cs:gob', name: 'Goblin', hp: 10, combat: [], rollables: [], macros: [{ name: 'quick', from: 'trait' }] };
    const c = buildCombatant(ch, { id: 'g', side: 'enemy', controller: 'llm' }, rules);
    assert.equal(c.extraTurns, 1);
    // not in the library: nothing happens
    withSettings({ effects: [] });
    const c2 = buildCombatant(ch, { id: 'g', side: 'enemy', controller: 'llm' }, normalizeRules(activeRules()));
    assert.equal(c2.extraTurns, 0);
});

test('effects written in old rules templates (Combat and sheet) move into the library once', () => {
    const es = withSettings(
        { rulesTemplates: { active: 'mine', items: { mine: { name: 'Mine', rules: { macros: [QUICK] } } } } },
        { rulesTemplates: { active: 'w', items: { w: { name: 'World', rules: { macros: [RESIST, { ...QUICK, actions: '5' }] } } } } },
    );
    assert.equal(migrateEffects(), 2);
    assert.deepEqual(effectList().map(d => d.name), ['quick', 'resist']);
    assert.equal(getEffect('quick').actions, '1', 'the first one found is kept');
    assert.equal(es[MODULE].effectsMigrated, true);
    es[MODULE].effects = [];
    assert.equal(migrateEffects(), 0, 'only once');
});

test('core effects: added once; a library seeded by an older version gets only the new ones; deleted ones stay gone', async () => {
    const { seedCoreEffects } = await import('../src/effects/library.js');
    const { CORE_EFFECTS } = await import('../src/core/core.js');
    // seeded by the first version (no list of names): its own effects were offered, the user deleted "blind", kept their own "heal"
    const es = withSettings({ coreEffectsSeeded: true, effects: [{ name: 'heal', text: 'mine', heal: '1' }, { name: 'block', text: 'core block' }] });
    const added = seedCoreEffects();
    const names = effectList().map(d => d.name);
    assert.ok(names.includes('knockdown') && names.includes('extra-primary') && names.includes('shield'), names.join(', '));
    assert.ok(!names.includes('blind'), 'deleted before: not brought back');
    assert.equal(getEffect('heal').text, 'mine', 'a same-named effect of the user stays theirs');
    assert.equal(added, CORE_EFFECTS.length - 20 - 1);
    assert.equal(seedCoreEffects(), 0, 'only once');
    assert.equal(es[MODULE].coreEffectsSeen.length, CORE_EFFECTS.length);
});

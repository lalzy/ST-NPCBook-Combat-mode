// Settings keep only the active rules template's id; the rules are fetched by it at every start. Built-ins come from
// code and are never stored, so an update to a built-in reaches everyone using it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settings, activeRules } from '../src/core/settings.js';
import { GENERIC_RULES } from './fixtures/generic-rules.mjs';
import { MODULE } from '../src/core/constants.js';

const withSettings = (stored) => {
    const es = { [MODULE]: stored };
    globalThis.SillyTavern = { getContext: () => ({ extensionSettings: es, saveSettingsDebounced() {} }) };
    return es;
};

test('a new install: Core rules by id (the default built-in), nothing of its rules stored', () => {
    const es = withSettings(undefined);
    const r = activeRules();
    assert.equal(r.name, 'Core rules');
    assert.equal(r.postures.list.length, 2);
    assert.equal(es[MODULE].rulesTemplates.active, 'builtin:core');
    assert.ok(!('rules' in es[MODULE]));
    assert.deepEqual(es[MODULE].rulesTemplates.items, {});
});

test('an older install with a stored copy of the old Generic rules: it becomes a template of its own', () => {
    const old = structuredClone(GENERIC_RULES);
    const es = withSettings({ rules: old });
    assert.ok(activeRules().postures.list.length > 0, 'the stored copy is kept');
    assert.ok(!('rules' in es[MODULE]));
    assert.notEqual(es[MODULE].rulesTemplates.active, 'builtin:none');
});

test('the removed Generic built-in, or any unknown id: back on Core; None by its id; your own template is used by its id', () => {
    const es = withSettings({ rulesTemplates: { active: 'builtin:generic-default', items: {} } });
    assert.equal(activeRules().name, 'Core rules');
    es[MODULE].rulesTemplates = { active: 'builtin:none', items: {} };
    assert.equal(activeRules().name, 'Generic (no book data)');
    es[MODULE].rulesTemplates = { active: 'my-table', items: { 'my-table': { name: 'My table', rules: { name: 'My table', aimBonus: 2 } } } };
    assert.equal(activeRules().aimBonus, 2);
    es[MODULE].rulesTemplates.active = 'gone';
    assert.equal(activeRules().name, 'Core rules');
    void settings;
});

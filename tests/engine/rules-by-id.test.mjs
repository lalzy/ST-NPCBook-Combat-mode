// Settings keep only the active rules template's id; the rules are fetched by it at every start. Built-ins come from
// code and are never stored, so an update to a built-in reaches everyone using it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settings, activeRules } from '../../src/core/settings.js';
import { MODULE } from '../../src/core/constants.js';

const withSettings = (stored) => {
    const es = { [MODULE]: stored };
    globalThis.SillyTavern = { getContext: () => ({ extensionSettings: es, saveSettingsDebounced() {} }) };
    return es;
};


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

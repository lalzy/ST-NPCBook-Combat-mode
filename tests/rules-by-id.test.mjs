// Settings keep only the active rules template's id; the rules are fetched by it at every start. Built-ins come from
// code and are never stored, so an update to a built-in reaches everyone using it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settings, activeRules } from '../src/core/settings.js';
import { GENERIC_RULES } from '../src/core/generic.js';
import { MODULE } from '../src/core/constants.js';

const withSettings = (stored) => {
    const es = { [MODULE]: stored };
    globalThis.SillyTavern = { getContext: () => ({ extensionSettings: es, saveSettingsDebounced() {} }) };
    return es;
};

test('a new install: Generic (default) by id, nothing of its rules stored', () => {
    const es = withSettings(undefined);
    const r = activeRules();
    assert.equal(r.name, 'Generic (default)');
    assert.ok(r.postures?.list?.length, 'postures come from the current built-in');
    assert.equal(es[MODULE].rulesTemplates.active, 'builtin:generic-default');
    assert.ok(!('rules' in es[MODULE]));
    assert.deepEqual(es[MODULE].rulesTemplates.items, {});
});

test('an older install with a stale copy of Generic: back on the built-in, the copy is dropped', () => {
    const stale = { ...structuredClone(GENERIC_RULES), postures: { list: [] } }; // an old Generic without postures
    const es = withSettings({ rules: stale });
    assert.ok(activeRules().postures.list.length > 0);
    assert.ok(!('rules' in es[MODULE]));
    assert.equal(es[MODULE].rulesTemplates.active, 'builtin:generic-default');
});

test('an existing store whose active template is the built-in: the rules come from code, a stored copy is ignored', () => {
    const es = withSettings({ rules: { name: 'Generic (default)', postures: { list: [] } }, rulesTemplates: { active: 'builtin:generic-default', items: {} } });
    assert.ok(activeRules().postures.list.length > 0);
    assert.ok(!('rules' in es[MODULE]));
    // the user's own template (a duplicate) is used by its id
    es[MODULE].rulesTemplates = { active: 'my-table', items: { 'my-table': { name: 'My table', rules: { name: 'My table', aimBonus: 2 } } } };
    assert.equal(activeRules().aimBonus, 2);
    // an unknown id: the default built-in
    es[MODULE].rulesTemplates.active = 'gone';
    assert.equal(activeRules().name, 'Generic (default)');
    void settings;
});

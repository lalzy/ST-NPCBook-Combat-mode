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

test('a new install: Core rules by id (the default built-in), nothing of its rules stored', () => {
    const es = withSettings(undefined);
    const r = activeRules();
    assert.equal(r.name, 'Core rules');
    assert.equal(r.postures.list.length, 2);
    assert.equal(es[MODULE].rulesTemplates.active, 'builtin:core');
    assert.ok(!('rules' in es[MODULE]));
    assert.deepEqual(es[MODULE].rulesTemplates.items, {});
});


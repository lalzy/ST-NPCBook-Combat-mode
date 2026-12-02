import { MODULE, DEFAULT_SETTINGS } from './constants.js';
import { ctx } from './context.js';
import { fillRules } from './rules.js';
import { BUILT_INS } from './builtins.js';
import { isTemplateStore, newStore, templateRules } from '../ui/rulesTemplates.js';

/** This extension's settings, filled with defaults. */
export function settings() {
    const all = ctx().extensionSettings;
    const s = all[MODULE] || (all[MODULE] = {});
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        if (s[k] === undefined) s[k] = structuredClone(v);
    }
    // rules: only the active template's id is kept (rulesTemplates)
    if (!isTemplateStore(s.rulesTemplates)) s.rulesTemplates = newStore({ builtIns: BUILT_INS });
    return s;
}

/**
 * The rules of the active template, fetched by its id now (a built-in straight from code), missing keys filled in,
 * with the effects library of this template as its effect definitions (`macros`).
 * A fight keeps this copy, so its effects stay as they were when it started.
 */
export function activeRules() {
    const r = fillRules(templateRules(settings().rulesTemplates, BUILT_INS));
    const s = settings();
    delete r.effects; // the template's default effects: already in its library
    r.macros = structuredClone(s.effectsBy[String(s.rulesTemplates?.active || 'builtin:core')]?.effects || []);
    return r;
}

export function saveSettings() {
    ctx().saveSettingsDebounced();
}

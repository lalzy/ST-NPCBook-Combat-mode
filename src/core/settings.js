import { MODULE, DEFAULT_SETTINGS } from './constants.js';
import { ctx } from './context.js';
import { fillRules } from './rules.js';
import { BUILT_INS } from './builtins.js';

/** This extension's settings, filled with defaults. */
export function settings() {
    const all = ctx().extensionSettings;
    const s = all[MODULE] || (all[MODULE] = {});
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        if (s[k] === undefined) s[k] = structuredClone(v);
    }
    return s;
}

/**
 * The raw rules of the active template (rulesTemplates: only its id is kept): a built-in straight from code, else the
 * user's template; an id that names neither is the first built-in. A fresh copy each call.
 */
export function templateRules() {
    const st = settings().rulesTemplates;
    const rules = BUILT_INS.find(b => b.id === st.active)?.rules ?? st.items[st.active]?.rules ?? BUILT_INS[0].rules;
    return structuredClone(rules);
}

/**
 * The rules of the active template, fetched by its id now (a built-in straight from code), missing keys filled in,
 * with the effects library of this template as its effect definitions (`macros`).
 * A fight keeps this copy, so its effects stay as they were when it started.
 */
export function activeRules() {
    const r = fillRules(templateRules());
    const s = settings();
    delete r.effects; // the template's default effects: already in its library
    r.macros = structuredClone(s.effectsBy[String(s.rulesTemplates?.active || 'builtin:core')]?.effects || []);
    return r;
}

export function saveSettings() {
    ctx().saveSettingsDebounced();
}

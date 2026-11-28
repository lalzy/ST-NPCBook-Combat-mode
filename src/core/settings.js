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
    // rules: only the active template's id is kept (rulesTemplates). An older install kept a copy of the rules in
    // `rules`: it becomes a template (a copy of a built-in becomes that built-in again), then the copy goes.
    if (!isTemplateStore(s.rulesTemplates)) {
        const old = s.rules && typeof s.rules === 'object' && !Array.isArray(s.rules) ? s.rules : null;
        s.rulesTemplates = newStore({ activeRules: old, activeName: old?.name && old.name !== BUILT_INS[0].rules.name ? String(old.name) : 'My rules', builtIns: BUILT_INS });
        ctx().saveSettingsDebounced?.();
    }
    if ('rules' in s) { delete s.rules; ctx().saveSettingsDebounced?.(); }
    return s;
}

/**
 * The rules of the active template, fetched by its id now (a built-in straight from code), missing keys filled in,
 * with the effects library as its effect definitions (`macros`; the library wins over effects an old template still has).
 * A fight keeps this copy, so its effects stay as they were when it started.
 */
export function activeRules() {
    const r = fillRules(templateRules(settings().rulesTemplates, BUILT_INS));
    // the effects library of this template (each template has its own; an older install's one list until it moves)
    const s = settings();
    const scoped = s.effectsBy?.[String(s.rulesTemplates?.active || 'builtin:core')]?.effects;
    const lib = Array.isArray(scoped) ? scoped : Array.isArray(s.effects) ? s.effects : [];
    delete r.effects; // the template's default effects: already in its library
    if (lib.length) r.macros = [...(Array.isArray(r.macros) ? r.macros : []), ...structuredClone(lib)];
    return r;
}

export function saveSettings() {
    ctx().saveSettingsDebounced();
}

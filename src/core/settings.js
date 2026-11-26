import { MODULE, DEFAULT_SETTINGS } from './constants.js';
import { ctx } from './context.js';
import { fillRules } from './rules.js';
import { migrateSettings } from './migrate.js';

/** This extension's settings, filled with defaults. */
export function settings() {
    const all = ctx().extensionSettings;
    if (migrateSettings(all)) ctx().saveSettingsDebounced?.();
    const s = all[MODULE] || (all[MODULE] = {});
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        if (s[k] === undefined) s[k] = structuredClone(v);
    }
    // the user's values always win: only keys that are missing get a default
    s.rules = fillRules(s.rules);
    return s;
}

export function saveSettings() {
    ctx().saveSettingsDebounced();
}

import { MODULE, DEFAULT_SETTINGS } from './constants.js';
import { ctx } from './context.js';
import { normalizeRules } from './rules.js';

/** This extension's settings, filled with defaults. */
export function settings() {
    const all = ctx().extensionSettings;
    const s = all[MODULE] || (all[MODULE] = {});
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        if (s[k] === undefined) s[k] = structuredClone(v);
    }
    // 0.4: the LLM starts combat itself. Settings saved before then had the start-tag instruction off: switch it on once.
    if (!s.autoCombatV1) { s.injectTagInstruction = true; s.autoCombatV1 = true; }
    // Reply length comes from SillyTavern's connection (Response tokens). The old own setting is dropped.
    delete s.responseLength;
    s.rules = normalizeRules(s.rules);
    return s;
}

export function saveSettings() {
    ctx().saveSettingsDebounced();
}

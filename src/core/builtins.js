// The built-in rules templates: read-only, from code, never stored. Settings keep only the active template's id.
// Core rules is the default (the first entry); None is an empty start for your own system.
import { DEFAULT_RULES } from './constants.js';
import { CORE_RULES } from './core.js';

export const BUILT_INS = [
    { id: 'builtin:core', name: 'Core rules (default)', rules: CORE_RULES },
    { id: 'builtin:none', name: 'None (no rules)', rules: DEFAULT_RULES },
];

// The built-in rules templates: read-only, from code, never stored. Settings keep only the active template's id.
// Only None ships: build your own rules from it (Rules templates → New / Import).
import { DEFAULT_RULES } from './constants.js';

export const BUILT_INS = [
    { id: 'builtin:none', name: 'None (no rules)', rules: DEFAULT_RULES },
];

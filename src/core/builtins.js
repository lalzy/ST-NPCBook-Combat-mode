// The built-in rules templates: read-only, from code, never stored. Settings keep only the active template's id.
import { GENERIC_RULES } from './generic.js';
import { DEFAULT_RULES } from './constants.js';

// Generic (default) goes with the character sheet's and Roll Dice's Generic (default)
export const BUILT_INS = [
    { id: 'builtin:generic-default', name: 'Generic (default)', rules: GENERIC_RULES },
    { id: 'builtin:none', name: 'None (no rules)', rules: DEFAULT_RULES },
];

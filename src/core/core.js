// Core ruleset composition facade — individual constants live under src/core/constants/.
import { CORE_RULES } from './constants/rules.js';
import { CORE_EFFECTS } from './constants/effects.js';
import { CORE_BESTIARY, neckAppearance } from './constants/bestiary.js';

CORE_RULES.effects = CORE_EFFECTS;
CORE_RULES.bestiary = CORE_BESTIARY;

export { CORE_RULES, CORE_EFFECTS, CORE_BESTIARY, neckAppearance };

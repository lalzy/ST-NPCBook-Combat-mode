import { DEFAULT_RULES, EFFECTS } from './constants.js';

const numOr = (v, d) => (v === null || v === '' || v === undefined || !Number.isFinite(Number(v)) ? d : Number(v));

/** Validate and fill a rules pack (from settings or an imported file). Unknown keys are dropped. */
export function normalizeRules(r) {
    const src = r && typeof r === 'object' ? r : {};
    const out = { ...DEFAULT_RULES };
    out.name = String(src.name || DEFAULT_RULES.name);
    for (const k of ['aimBonus', 'retreatBonus', 'minDamage', 'downAtHp', 'escapeDistance', 'defaultRangedRange', 'defaultMove', 'defaultHp']) {
        out[k] = numOr(src[k], DEFAULT_RULES[k]);
    }
    out.critSuccessMax = numOr(src.critSuccessMax, null);
    out.critFailureMin = numOr(src.critFailureMin, null);
    out.actions = (Array.isArray(src.actions) ? src.actions : [])
        .filter(a => a && a.id)
        .map(a => ({
            id: String(a.id).toLowerCase().trim().replace(/\s+/g, '_'),
            effect: EFFECTS.includes(a.effect) ? a.effect : 'none',
            skill: String(a.skill || ''),
            aliases: (Array.isArray(a.aliases) ? a.aliases : []).map(x => String(x).toLowerCase().trim()).filter(Boolean),
        }));
    return out;
}

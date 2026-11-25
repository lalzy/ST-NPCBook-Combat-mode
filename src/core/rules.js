import { DEFAULT_RULES, EFFECTS } from './constants.js';
import { formulaError } from './formula.js';

const numOr = (v, d) => (v === null || v === '' || v === undefined || !Number.isFinite(Number(v)) ? d : Number(v));

/**
 * The user's saved rules with only the MISSING keys filled from the defaults. Nothing the user set is changed,
 * dropped or migrated: the engine works on normalizeRules() of this, never written back.
 */
export function fillRules(r) {
    const src = r && typeof r === 'object' && !Array.isArray(r) ? r : {};
    const out = { ...src };
    for (const [k, v] of Object.entries(DEFAULT_RULES)) if (!(k in out)) out[k] = structuredClone(v);
    return out;
}

/** A threshold formula; numbers from older settings become text. Broken formulas fall back to the default. */
function formulaOr(v, d, emptyOk) {
    if (v === undefined) return d;
    if (v === null) return emptyOk ? '' : d;
    const s = String(v).trim();
    if (s === '') return emptyOk ? '' : d;
    return formulaError(s) ? d : s;
}

/** Older settings: dead at deathHpMultiple × max HP (null = no death by HP). */
function fromMultiple(m) {
    if (m === null) return '';
    const n = Number(m);
    if (!Number.isFinite(n)) return DEFAULT_RULES.deathAtHp;
    return n === -1 ? '-{HPMAX}' : n === 1 ? '{HPMAX}' : `${n} * {HPMAX}`;
}

/** Validate and fill a rules pack (from settings or an imported file). Unknown keys are dropped. */
export function normalizeRules(r) {
    const src = r && typeof r === 'object' ? r : {};
    const out = { ...DEFAULT_RULES };
    out.name = String(src.name || DEFAULT_RULES.name);
    for (const k of ['aimBonus', 'retreatBonus', 'minDamage', 'escapeDistance', 'defaultRangedRange', 'defaultMove', 'defaultHp']) {
        out[k] = numOr(src[k], DEFAULT_RULES[k]);
    }
    out.downAtHp = formulaOr(src.downAtHp, DEFAULT_RULES.downAtHp, false);
    // older settings: deathAtHp null (or missing) + deathHpMultiple → a formula
    const hasAt = src.deathAtHp !== null && src.deathAtHp !== undefined;
    out.deathAtHp = !hasAt && 'deathHpMultiple' in src ? fromMultiple(src.deathHpMultiple) : formulaOr(src.deathAtHp, DEFAULT_RULES.deathAtHp, true);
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

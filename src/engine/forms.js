/**
 * Action forms (rules.actionForms): which fields the player's action form shows for each action, and which optional
 * ones sit behind its [+] (off until the player adds them, and off again when the action changes).
 *
 * rules.actionForms: { <action id or effect>: { fields: [field…], optional: [field…], labels: { field: text } } }.
 * A rules action's own `form` wins, then the entry for its id, then the one for its effect, then DEFAULT_FORM.
 * Fields: target · weapon (a weapon or ability) · yards · location (where to aim) · power (extra energy for a
 * scalable ability) · mod (the player's own modifier) · posture (the posture to change to).
 */
export const FORM_FIELDS = ['target', 'weapon', 'yards', 'location', 'power', 'mod', 'posture'];

export const FIELD_LABELS = { target: 'Target', weapon: 'Weapon / ability', yards: 'Yards', location: 'Aim at', power: 'Power', mod: 'Mod', posture: 'Posture' };

/** The forms the engine uses when the rules say nothing (also the Generic ruleset's). */
export const DEFAULT_ACTION_FORMS = {
    attack: { fields: ['target', 'weapon'], optional: ['location', 'mod'], labels: { weapon: 'Weapon' } },
    ability: { fields: ['target', 'weapon'], optional: ['power', 'location', 'mod'], labels: { weapon: 'Ability' } },
    skill: { fields: ['target', 'weapon'], optional: ['mod'] },
    maneuver: { fields: ['target', 'weapon'], optional: ['mod'] },
    move_toward: { fields: ['yards'], optional: ['weapon', 'mod'], labels: { weapon: 'Ability' } },
    move_away: { fields: ['yards'], optional: ['weapon', 'mod'], labels: { weapon: 'Ability' } },
    posture: { fields: ['posture'], optional: ['weapon'], labels: { weapon: 'Ability' } },
    aim: { fields: ['target', 'weapon'], optional: ['location'] },
    ready: { fields: ['weapon'], optional: [] },
    reload: { fields: ['weapon'], optional: [] },
    flee: { fields: [], optional: ['weapon'], labels: { weapon: 'Ability' } },
    surrender: { fields: [], optional: [] },
    none: { fields: [], optional: [] },
};

const DEFAULT_FORM = { fields: ['target', 'weapon'], optional: ['mod'], labels: {} };

const fieldList = (v) => [...new Set((Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
    .map(x => String(x).trim().toLowerCase()).map(x => (x === 'aimat' || x === 'aim at' || x === 'aim_at' ? 'location' : x === 'ability' ? 'weapon' : x))
    .filter(x => FORM_FIELDS.includes(x)))];

/** One form, cleaned: unknown fields dropped, an optional field that is also a main one is only a main one. */
export function normalizeForm(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const fields = fieldList(v.fields);
    const optional = fieldList(v.optional).filter(x => !fields.includes(x));
    const L = v.labels && typeof v.labels === 'object' && !Array.isArray(v.labels) ? v.labels : {};
    const labels = Object.fromEntries(Object.entries(L).map(([k, t]) => [fieldList([k])[0], String(t ?? '').trim()]).filter(([k, t]) => k && t));
    return { fields, optional, labels };
}

/** rules.actionForms, cleaned and laid over the defaults (a key the rules give replaces that key's default). */
export function normalizeActionForms(src) {
    const S = src && typeof src === 'object' && !Array.isArray(src) ? src : {};
    const out = {};
    for (const [k, v] of Object.entries({ ...DEFAULT_ACTION_FORMS, ...S })) {
        const f = normalizeForm(v);
        if (f) out[String(k).trim().toLowerCase().replace(/\s+/g, '_')] = f;
    }
    return out;
}

/** The form of action `id` (its effect `eff` from effectOf): { fields, optional, labels }. */
export function formOf(rules, id, eff) {
    const own = (rules?.actions || []).find(a => a.id === id)?.form;
    const forms = rules?.actionForms && Object.keys(rules.actionForms).length ? rules.actionForms : normalizeActionForms({});
    const f = normalizeForm(own) || forms[id] || forms[eff?.effect] || DEFAULT_FORM;
    return { fields: [...f.fields], optional: [...f.optional], labels: { ...(f.labels || {}) } };
}

/** The label of `field` on form `f`. */
export const fieldLabel = (f, field) => f?.labels?.[field] || FIELD_LABELS[field] || field;

/** Fields in use: the main ones, plus the optional ones the player added (`extra`). */
export function shownFields(f, extra = []) {
    const on = new Set(f.fields);
    for (const x of extra || []) if (f.optional.includes(x)) on.add(x);
    return on;
}

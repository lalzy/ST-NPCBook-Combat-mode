// The effects library: every named effect a fight knows, and how it works. Abilities and items on the character sheet
// pick effects from here by name (their `effects` list); this is the only place an effect is defined.
// Stored in this extension's settings (`effects`), imported and exported as an effects template (effects.json).
//
// An effect has the shape of a home-brew definition (src/engine/homebrew.js): { name, aliases, params, defaults, text,
// actions, actionsTimes, immune, damageTaken, mods, attack fields… }. Names are lower-case words joined by "-".
// Effects used to live in the rules templates (`macros`): they are moved here once (migrateEffects).
import { settings, saveSettings } from '../core/settings.js';
import { normalizeMacroDef, normalizeMacroDefs } from '../engine/homebrew.js';
import { ctx } from '../core/context.js';
import { SHEET_ID } from '../core/constants.js';
import { templateRules } from '../ui/rulesTemplates.js';
import { BUILT_INS } from '../core/builtins.js';

export const EFFECTS_EVENT = 'combatmode:effects';
const FORMAT = 'combat-mode-effects';

const str = (v) => String(v ?? '').trim();
const copy = (o) => JSON.parse(JSON.stringify(o ?? null));

/**
 * Each rules template has its own effects library: settings.effectsBy[template id] = { effects: [...], coreSeen: [names] }.
 * An older install's one library (settings.effects) goes to the template in use when this version starts.
 */
export const effectsScopeId = () => String(settings().rulesTemplates?.active || 'builtin:core');
function scope() {
    const s = settings();
    if (!s.effectsBy || typeof s.effectsBy !== 'object' || Array.isArray(s.effectsBy)) s.effectsBy = {};
    const id = effectsScopeId();
    if (!s.effectsBy[id] || typeof s.effectsBy[id] !== 'object') s.effectsBy[id] = {};
    const sc = s.effectsBy[id];
    if (Array.isArray(s.effects)) {
        if (!Array.isArray(sc.effects) || !sc.effects.length) sc.effects = s.effects;
        if (!sc.coreSeen) sc.coreSeen = Array.isArray(s.coreEffectsSeen) && s.coreEffectsSeen.length ? s.coreEffectsSeen : s.coreEffectsSeeded ? [...FIRST_CORE] : [];
        delete s.effects; delete s.coreEffectsSeen; delete s.coreEffectsSeeded;
    }
    if (!Array.isArray(sc.effects)) sc.effects = [];
    return sc;
}

/** The stored list of the template in use (live): [definition as written]. */
function store() {
    return scope().effects;
}

/** The effects the template in use brings (its rules' `effects`; the Core rules: the core effects). */
function templateEffects() {
    const r = templateRules(settings().rulesTemplates, BUILT_INS);
    return Array.isArray(r?.effects) ? r.effects.filter(d => d && str(d.name)) : [];
}

/** Every effect as written (copies), sorted by name. */
export function effectList() {
    return store().map(copy).filter(d => d && str(d.name)).sort((a, b) => str(a.name).localeCompare(str(b.name)));
}

/** Every effect, cleaned for the engine (bad formulas dropped; `bad` collects the problems). */
export function effectDefs(bad = null) {
    return normalizeMacroDefs(store(), bad);
}

const keyOf = (name) => str(name).toLowerCase().replace(/^\{\{|\}\}$/g, '').trim();

/** One effect by name or alias (as written), or null. */
export function getEffect(name) {
    const k = keyOf(name);
    if (!k) return null;
    const hit = store().find(d => keyOf(d?.name) === k) || store().find(d => (Array.isArray(d?.aliases) ? d.aliases : []).some(a => keyOf(a) === k));
    return hit ? copy(hit) : null;
}

/** What one effect is about, for pickers and prompts: { name, text, params, aliases }. */
export const effectSummary = (d) => {
    const params = (Array.isArray(d?.params) ? d.params : []).map(str).filter(Boolean);
    const n = normalizeMacroDef(d);
    return {
        name: keyOf(d?.name),
        text: str(d?.text),
        params,
        aliases: (Array.isArray(d?.aliases) ? d.aliases : []).map(keyOf).filter(Boolean),
        // API 2: what the character sheet needs to show it
        defaults: n?.defaults || {},
        kind: n?.kind || '',
        damageType: n?.damageType || '',
        ui: n?.ui || { fields: {}, uses: [] },
    };
};

/** Problems with one definition (empty when it reads). */
export function effectProblems(d) {
    const bad = [];
    if (!d || typeof d !== 'object' || Array.isArray(d)) return ['An effect is a JSON object: { "name": "…", "text": "…", … }'];
    if (!normalizeMacroDef(d, bad)) bad.unshift(`"${str(d.name) || '(no name)'}": the name must be lower-case letters, digits and "-", starting with a letter`);
    return bad;
}

function changed() {
    saveSettings();
    try { document.dispatchEvent(new CustomEvent(EFFECTS_EVENT, { detail: effectList().map(effectSummary) })); } catch { /* outside a browser */ }
}

/** Add or replace an effect (by name). `was`: the name it had, when it was renamed. Returns the problems ([] = saved). */
export function putEffect(d, was = '') {
    const bad = effectProblems(d);
    if (bad.length && !normalizeMacroDef(d)) return bad;
    const list = store();
    const k = keyOf(d.name);
    const old = keyOf(was);
    if (old && old !== k) { const i = list.findIndex(x => keyOf(x?.name) === old); if (i >= 0) list.splice(i, 1); }
    const clean = { ...copy(d), name: k };
    const i = list.findIndex(x => keyOf(x?.name) === k);
    if (i >= 0) list[i] = clean; else list.push(clean);
    changed();
    return bad;
}

export function removeEffect(name) {
    const list = store();
    const i = list.findIndex(x => keyOf(x?.name) === keyOf(name));
    if (i < 0) return false;
    list.splice(i, 1);
    changed();
    return true;
}

/** An effects template (effects.json) of the whole library, or of the names given. */
export function exportEffects(names = null) {
    const want = names ? new Set(names.map(keyOf)) : null;
    return { format: FORMAT, version: 1, effects: effectList().filter(d => !want || want.has(keyOf(d.name))) };
}

/** The definitions in an effects template: { effects: [] }, a bare list, or a rules template's `macros`. */
export function effectsIn(json) {
    if (Array.isArray(json)) return json;
    if (json && typeof json === 'object') {
        if (Array.isArray(json.effects)) return json.effects;
        if (Array.isArray(json.macros)) return json.macros;
        if (json.rules && Array.isArray(json.rules.macros)) return json.rules.macros;
    }
    return [];
}

/**
 * Import an effects template. mode 'merge' (default): new names are added, existing names replaced;
 * 'keep': existing names are kept; 'replace': the library becomes the template. Returns { added, replaced, kept, bad }.
 */
export function importEffects(json, mode = 'merge') {
    const incoming = effectsIn(json);
    const out = { added: 0, replaced: 0, kept: 0, bad: [] };
    const list = store();
    if (mode === 'replace') list.length = 0;
    for (const d of incoming) {
        const problems = effectProblems(d);
        if (!normalizeMacroDef(d)) { out.bad.push(...problems); continue; }
        if (problems.length) out.bad.push(...problems);
        const k = keyOf(d.name);
        const i = list.findIndex(x => keyOf(x?.name) === k);
        if (i >= 0 && mode === 'keep') { out.kept++; continue; }
        if (i >= 0) { list[i] = { ...copy(d), name: k }; out.replaced++; } else { list.push({ ...copy(d), name: k }); out.added++; }
    }
    changed();
    return out;
}

/**
 * Effects used to be written into the rules templates (`macros`) of this extension and of the character sheet.
 * Once, they are copied into the library (names already there are kept). The rules keep them until you remove them;
 * a fight reads the library over them.
 */
export function migrateEffects() {
    const s = settings();
    if (s.effectsMigrated) return 0;
    const found = [];
    const fromStore = (st) => Object.values(st?.items || {}).forEach(t => found.push(...effectsIn(t?.rules)));
    fromStore(s.rulesTemplates);
    try { fromStore(ctx().extensionSettings?.[SHEET_ID]?.rulesTemplates); } catch { /* no sheet */ }
    s.effectsMigrated = true;
    if (!found.length) { saveSettings(); return 0; }
    const r = importEffects(found, 'keep');
    return r.added;
}

/**
 * The core effects (block, parry, dodge, counter-spell…: src/core/core.js) come with the extension: added to the
 * library once (names already there are kept). After that they are yours to edit or delete; `restore` puts them back.
 */
/** The core effects of the first version that shipped them (a library seeded then has had these offered). */
const FIRST_CORE = ['block', 'parry', 'dodge', 'counter-spell', 'blast', 'bleed', 'bind', 'stun', 'blind', 'silence', 'tie-up',
    'resist', 'weak', 'immune', 'no-condition', 'bloodless', 'berserk', 'first-aid', 'tourniquet', 'cure'];

/**
 * Add the core effects to the library: each one once (a newer version's new core effects are added when it loads; one
 * the user deleted isn't brought back). Same-named effects of the user's are kept. restore: every core effect again, as shipped.
 */
export function seedCoreEffects(restore = false) {
    const sc = scope();
    const defaults = templateEffects();
    const seen = new Set(Array.isArray(sc.coreSeen) ? sc.coreSeen : []);
    const todo = restore ? defaults : defaults.filter(d => !seen.has(d.name));
    // core effects already in the library from before effects had a ui: they get the core's ui (nothing else changes)
    let touched = false;
    for (const d of defaults.filter(x => x.ui)) {
        const own = store().find(x => str(x?.name).toLowerCase() === d.name && !x.ui);
        if (own) { own.ui = copy(d.ui); touched = true; }
    }
    if (touched && !todo.length) changed();
    sc.coreSeen = [...new Set([...seen, ...defaults.map(d => d.name)])];
    if (!todo.length) { saveSettings(); return 0; }
    return importEffects(copy(todo), restore ? 'merge' : 'keep').added;
}

/** Another rules template was picked: its own effects library (its defaults put in once), and the sheet is told. */
export function effectsScopeChanged() {
    seedCoreEffects();
    changed();
}

/** window.CombatMode.effects: what other extensions (the character sheet) read. */
export function effectsApi() {
    return {
        // 2: summaries carry defaults, kind ('damage-type'), damageType and ui ({ fields: { param: widget }, uses: [field] })
        version: 2,
        event: EFFECTS_EVENT,
        /** [{ name, text, params, aliases, defaults, kind, damageType, ui }] sorted by name. */
        list: () => effectList().map(effectSummary),
        /** One effect's summary by name or alias, or null. */
        get: (name) => { const d = getEffect(name); return d ? effectSummary(d) : null; },
        /** Whether a name (or alias) is in the library. */
        has: (name) => !!getEffect(name),
        /** The full definition (a copy), or null. */
        definition: (name) => getEffect(name),
        open: () => import('../ui/effectsPanel.js').then(m => m.openEffectsLibrary()),
    };
}

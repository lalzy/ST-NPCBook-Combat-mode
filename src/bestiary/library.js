// The bestiary library: the creatures a rules template brings (Core: summons, walls, the risen dead, foes and bosses),
// as entries { id, name, race, level, description, build, boss }. Each rules template has its own (settings
// bestiaryLibraryBy[template id] = { creatures: [...], coreSeen: [ids] }), filled once from the template's rules
// (`bestiary`), and Restore defaults brings it back exactly as it ships. The Bestiary (store.js) shows these creatures
// live, built from the entry each time it changes: nothing of them is copied into it, so a changed entry (or a new
// version's) is what the Bestiary has. Imported and exported as JSON like the effects library.
import { settings, saveSettings } from '../core/settings.js';
import { templateRules } from '../ui/rulesTemplates.js';
import { BUILT_INS } from '../core/builtins.js';

export const BESTIARY_LIBRARY_EVENT = 'combatmode:bestiary-library';
const FORMAT = 'combat-mode-bestiary-library';

const str = (v) => String(v ?? '').trim();
const copy = (o) => JSON.parse(JSON.stringify(o ?? null));
const ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
const keyOf = (id) => str(id).toLowerCase();

function scope() {
    const s = settings();
    if (!s.bestiaryLibraryBy) s.bestiaryLibraryBy = {};
    const id = String(s.rulesTemplates?.active || 'builtin:core');
    if (!s.bestiaryLibraryBy[id]) s.bestiaryLibraryBy[id] = { creatures: [], coreSeen: [] };
    return s.bestiaryLibraryBy[id];
}
const store = () => scope().creatures;

/** The creatures the template in use brings (its rules' `bestiary`; the Core rules: the Core Bestiary). */
function templateCreatures() {
    const r = templateRules(settings().rulesTemplates, BUILT_INS);
    return (Array.isArray(r?.bestiary) ? r.bestiary : []).filter(e => !creatureProblems(e).length);
}

/** Problems with one entry (empty when it reads). */
export function creatureProblems(e) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return ['A creature is a JSON object: { "id": "…", "name": "…", "race": "…", "level": 1, … }'];
    const bad = [];
    if (!ID_RE.test(keyOf(e.id))) bad.push(`"${str(e.id) || '(no id)'}": the id must be lower-case letters, digits, "_" and "-"`);
    if (!str(e.name)) bad.push('It needs a name.');
    if (!str(e.race)) bad.push('It needs a race (a race of the races library).');
    if (e.build !== undefined && (typeof e.build !== 'object' || Array.isArray(e.build))) bad.push('"build" is an object: { attrs, sec, skills, traits, abilities, items, held }.');
    return bad;
}

/** Every entry (copies), sorted by name. */
export const creatureList = () => store().map(copy).filter(e => !creatureProblems(e).length).sort((a, b) => str(a.name).localeCompare(str(b.name)));

/** One entry by id, or null. */
export function getCreature(id) {
    const hit = store().find(e => keyOf(e?.id) === keyOf(id));
    return hit ? copy(hit) : null;
}

function changed() {
    saveSettings();
    document.dispatchEvent(new CustomEvent(BESTIARY_LIBRARY_EVENT));
}

const clean = (e) => ({ ...copy(e), id: keyOf(e.id), name: str(e.name), race: str(e.race) });

/** Add or replace an entry (by id). `was`: the id it had, when it was changed. Returns the problems ([] = saved). */
export function putCreature(e, was = '') {
    const bad = creatureProblems(e);
    if (bad.length) return bad;
    const list = store();
    const old = keyOf(was);
    if (old && old !== keyOf(e.id)) { const i = list.findIndex(x => keyOf(x?.id) === old); if (i >= 0) list.splice(i, 1); }
    const i = list.findIndex(x => keyOf(x?.id) === keyOf(e.id));
    if (i >= 0) list[i] = clean(e); else list.push(clean(e));
    changed();
    return [];
}

export function removeCreature(id) {
    const list = store();
    const i = list.findIndex(x => keyOf(x?.id) === keyOf(id));
    if (i < 0) return false;
    list.splice(i, 1);
    changed();
    return true;
}

/** The library as a file (or only the ids given). */
export function exportCreatures(ids = null) {
    const want = ids ? new Set(ids.map(keyOf)) : null;
    return { format: FORMAT, version: 1, bestiary: creatureList().filter(e => !want || want.has(keyOf(e.id))) };
}

/** The entries in a file: { bestiary: [] }, a bare list, or a rules template's `bestiary`. */
export function creaturesIn(json) {
    if (Array.isArray(json)) return json;
    if (json && typeof json === 'object') {
        if (Array.isArray(json.bestiary)) return json.bestiary;
        if (json.rules && Array.isArray(json.rules.bestiary)) return json.rules.bestiary;
    }
    return [];
}

/** Import. mode 'merge' (default): new ids added, existing replaced; 'keep': existing kept; 'replace': the library becomes the file. */
export function importCreatures(json, mode = 'merge') {
    const out = { added: 0, replaced: 0, kept: 0, bad: [] };
    const list = store();
    if (mode === 'replace') list.length = 0;
    for (const e of creaturesIn(json)) {
        const problems = creatureProblems(e);
        if (problems.length) { out.bad.push(...problems); continue; }
        const i = list.findIndex(x => keyOf(x?.id) === keyOf(e.id));
        if (i >= 0 && mode === 'keep') { out.kept++; continue; }
        if (i >= 0) { list[i] = clean(e); out.replaced++; } else { list.push(clean(e)); out.added++; }
    }
    changed();
    return out;
}

/** The template's own creatures, each once (a newer version's new ones are added; one you deleted doesn't come back). */
export function seedCoreCreatures() {
    const sc = scope();
    const defaults = templateCreatures();
    const seen = new Set(sc.coreSeen);
    const todo = defaults.filter(e => !seen.has(keyOf(e.id)));
    sc.coreSeen = [...new Set([...seen, ...defaults.map(e => keyOf(e.id))])];
    if (!todo.length) { saveSettings(); return 0; }
    return importCreatures(copy(todo), 'keep').added;
}

/** True when the template in use brings creatures (a Restore defaults button). */
export const hasDefaultCreatures = () => templateCreatures().length > 0;

/** Restore defaults: the library becomes exactly the template's creatures, as they ship. Returns how many it has now. */
export function restoreCoreCreatures() {
    const sc = scope();
    const defaults = templateCreatures();
    sc.coreSeen = defaults.map(e => keyOf(e.id));
    importCreatures(copy(defaults), 'replace');
    return store().length;
}

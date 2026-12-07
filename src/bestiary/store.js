// The Bestiary: enemy / monster cards, stored in this extension's settings (the bestiary key).
// A card has the same shape as an NPC Book card ({ id, name, portrait, description, details, traits, color, ext, … }),
// so NPC Book can put an enemy into a chat scene exactly like an NPC, and sister extensions (e.g. NPC Book Character Sheet)
// keep their data in card.ext as usual. Ids are unique across the Bestiary and NPC Book's NPC Library.
// The rules template's own creatures are not stored here: they come live from the bestiary library (library.js).
import { settings, saveSettings } from '../core/settings.js';
import { SHEET_ID } from '../core/constants.js';
import { creatureList, getCreature } from './library.js';
import { REACTIONS_ID, normalizeTable } from '../reactions/table.js';

/** The cards you (and the AI) keep in the Bestiary of the template in use ({ [id]: card }), live: what putCard writes. */
function storedCards() {
    const s = settings();
    // each rules template has its own Bestiary
    const id = String(s.rulesTemplates?.active || 'builtin:core');
    if (!s.bestiaryBy[id]) s.bestiaryBy[id] = {};
    return s.bestiaryBy[id];
}

/**
 * The bestiary library's creatures as Bestiary cards ({ [id]: card }), built live from each entry with the character
 * sheet (`sheet`: window.NPCBookSheet, creatureSheet + extId: its race with the entry's level and `build` on top); a
 * card is made again only when its entry (or the sheet's libraries) changed. Without the sheet, or a race its races
 * library lacks, that creature is left out until it can be made. `builtIn`: it comes from the library, it is not deleted
 * here; a card you save over it (an edit) is kept in the Bestiary and shown in its place until the Bestiary is flushed.
 */
const made = new Map(); // id → { key, card }
let sheetGen = 0;
if (globalThis.document?.addEventListener) {
    document.addEventListener('npcbooksheet:library', () => { sheetGen++; });
    document.addEventListener('npcbooksheet:ready', () => { sheetGen++; });
}
export function libraryCards(sheet = globalThis.window?.NPCBookSheet) {
    const out = {};
    if (typeof sheet?.creatureSheet !== 'function') return out;
    const ext = String(sheet.extId || SHEET_ID);
    for (const e of creatureList()) {
        const key = `${sheetGen}|${ext}|${JSON.stringify(e)}`;
        const was = made.get(e.id);
        // a copy each time: whoever reads it may change it (an edit not saved yet)
        if (was?.key === key) { out[e.id] = structuredClone(was.card); continue; }
        const data = sheet.creatureSheet({ ...(e.build || {}), race: e.race, level: e.level });
        if (!data) continue;
        const cardExt = { [ext]: data };
        if (Array.isArray(e.reactions) && e.reactions.length) cardExt[REACTIONS_ID] = normalizeTable({ list: e.reactions });
        const card = { id: e.id, name: e.name, portrait: '', description: String(e.description ?? ''), details: '', traits: { Race: e.race }, outfit: [], ext: cardExt, kind: 'enemy', enemy: true, auto: false, kept: true, builtIn: true };
        made.set(e.id, { key, card });
        out[e.id] = structuredClone(card);
    }
    return out;
}

/** All Bestiary cards of the template in use ({ [id]: card }): the bestiary library's creatures, then your own cards (yours win on the same id). */
export function bestiary() {
    return { ...libraryCards(), ...storedCards() };
}

/** Every template's own cards together (a card in a scene keeps working when another template is picked). */
const allCards = () => { storedCards(); return Object.assign({}, ...Object.values(settings().bestiaryBy || {})); };

/** A card by id: the template in use first, else any template's (a scene may hold one from another template). */
export const getCard = (id) => bestiary()[String(id ?? '')] ?? allCards()[String(id ?? '')] ?? null;

/** Store a card under its id (marks it as an enemy) and save. A library creature saved this way is your own copy now. */
export function putCard(card) {
    if (!card?.id) return null;
    const c = { ...card, kind: 'enemy' };
    delete c.builtIn;
    storedCards()[c.id] = c;
    saveSettings();
    return c;
}

/** A creature of the bestiary library (libraryCards): it is changed in the library, never deleted from the Bestiary. */
export const isBuiltInCard = (card) => card?.builtIn === true;

/** Delete a card (false for a library creature, which stays). Your own copy of a library creature goes, the library's stays. */
export function removeCard(id) {
    const key = String(id ?? '');
    const mine = Object.values(settings().bestiaryBy || {}).some(b => b[key]);
    if (!mine && isBuiltInCard(getCard(id))) return false;
    for (const b of [storedCards(), ...Object.values(settings().bestiaryBy || {})]) delete b[key];
    saveSettings();
    return true;
}

/** Flush the Bestiary of the template in use: every card you or the AI kept goes; the library's creatures stay (as the library has them). Returns how many went. */
export function flushBestiary() {
    const s = settings();
    const id = String(s.rulesTemplates?.active || 'builtin:core');
    const n = Object.keys(s.bestiaryBy[id] || {}).length;
    s.bestiaryBy[id] = {};
    saveSettings();
    return n;
}

const ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
export const validId = (id) => ID_RE.test(String(id ?? ''));

const api = () => window.NPCBook;

/** True when an id is used anywhere: the Bestiary (every template's, and the library's), NPC Book's NPC Library or another extension library. */
export function idTaken(id) {
    const key = String(id ?? '');
    if (!key) return false;
    return !!allCards()[key] || !!getCreature(key) || api().isIdTaken(key);
}

/** A free id from a name or id ("_2", "_3"… added while taken in the Bestiary or NPC Book): NPC Book's own uniqueId. */
export const uniqueId = (base) => api().util.uniqueId(base, idTaken);

/** The card id an "enemies" entry's id stands for: the id itself when it is a valid card id, else a slug of it ("goblin#1" → "goblin_1"). */
export const cardIdFor = (ref) => { const r = String(ref ?? '').trim().toLowerCase(); return validId(r) ? r : api().util.slugify(r); };

/**
 * The card for a greeting's "enemies" entry (src/bestiary/enemiesBlock.js): the Bestiary's card with that id when there is
 * one (an earlier chat made it), else a new card from the entry, kept like a card you saved. Returns its id.
 */
export function enemyCard(ref, card) {
    const want = cardIdFor(ref);
    if (getCard(want)) return want;
    const id = idTaken(want) ? uniqueId(want) : want;
    const c = { portrait: '', description: '', details: '', traits: {}, outfit: [], ext: {}, ...structuredClone(card), id, enemy: true, auto: false, kept: true, created: Date.now() };
    delete c.folder;
    return putCard(c).id;
}

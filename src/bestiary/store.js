// The Bestiary: enemy / monster cards, stored in this extension's settings (the bestiary key).
// A card has the same shape as an NPC Book card ({ id, name, portrait, description, details, traits, color, ext, … }),
// so NPC Book can put an enemy into a chat scene exactly like an NPC, and sister extensions (e.g. NPC Book Character Sheet)
// keep their data in card.ext as usual. Ids are unique across the Bestiary and NPC Book's NPC Library.
import { settings, saveSettings } from '../core/settings.js';
import { SHEET_ID } from '../core/constants.js';
import { templateRules } from '../ui/rulesTemplates.js';
import { BUILT_INS } from '../core/builtins.js';

/** All Bestiary cards ({ [id]: card }), live. */
export function bestiary() {
    const s = settings();
    // each rules template has its own Bestiary
    const id = String(s.rulesTemplates?.active || 'builtin:core');
    if (!s.bestiaryBy[id]) s.bestiaryBy[id] = {};
    return s.bestiaryBy[id];
}

/** Every template's Bestiary together (a card in a scene keeps working when another template is picked). */
const allCards = () => { bestiary(); return Object.assign({}, ...Object.values(settings().bestiaryBy || {})); };

/** A card by id: the template in use first, else any template's (a scene may hold one from another template). */
export const getCard = (id) => bestiary()[String(id ?? '')] ?? allCards()[String(id ?? '')] ?? null;

/** Store a card under its id (marks it as an enemy) and save. */
export function putCard(card) {
    if (!card?.id) return null;
    const c = { ...card, kind: 'enemy' };
    bestiary()[c.id] = c;
    saveSettings();
    return c;
}

/** A creature the rules template brings (seedTemplateBestiary): it can be changed, never deleted or moved out. */
export const isBuiltInCard = (card) => card?.builtIn === true;

/** Delete a card (false for a template's own creature, which stays). */
export function removeCard(id) {
    if (isBuiltInCard(getCard(id))) return false;
    for (const b of [bestiary(), ...Object.values(settings().bestiaryBy || {})]) delete b[String(id ?? '')];
    saveSettings();
    return true;
}

const ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
export const validId = (id) => ID_RE.test(String(id ?? ''));

const api = () => window.NPCBook || null;

/** True when an id is used anywhere: the Bestiary, NPC Book's NPC Library (or another extension library). */
export function idTaken(id) {
    const key = String(id ?? '');
    if (!key) return false;
    if (allCards()[key]) return true;
    const a = api();
    if (a?.isIdTaken) return a.isIdTaken(key);
    return !!a?.getLibrary?.()?.[key];
}

function slugify(s) {
    const slug = String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9\s_-]/g, ' ').trim().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').replace(/^_+|_+$/g, '');
    return slug || 'enemy';
}

/** A free id from a name or id ("_2", "_3"… added while taken in the Bestiary or NPC Book). */
export function uniqueId(base) {
    const id = slugify(base);
    if (!idTaken(id)) return id;
    let n = 2;
    while (idTaken(`${id}_${n}`)) n++;
    return `${id}_${n}`;
}

/** The card id an "enemies" entry's id stands for: the id itself when it is a valid card id, else a slug of it ("goblin#1" → "goblin_1"). */
export const cardIdFor = (ref) => { const r = String(ref ?? '').trim().toLowerCase(); return validId(r) ? r : slugify(r); };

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

/** The creatures the template in use brings (its rules' `bestiary`: [{ id, name, race, level, description, build }]; the Core rules: the Core Bestiary). */
function templateCreatures() {
    const r = templateRules(settings().rulesTemplates, BUILT_INS);
    return (Array.isArray(r?.bestiary) ? r.bestiary : []).filter(e => e && validId(e.id) && String(e.name ?? '').trim() && String(e.race ?? '').trim());
}

/**
 * Put the template's creatures in its Bestiary, once each (`builtIn`: they can't be deleted): a card of that name with a new
 * sheet of the creature from the character sheet (`sheet`: window.NPCBookSheet, creatureSheet + extId: its race with the
 * entry's level and `build` on top). Without the sheet, or a race its races library lacks, that creature waits for a
 * later call. Returns how many cards were added.
 */
export function seedTemplateBestiary(sheet = globalThis.window?.NPCBookSheet) {
    if (typeof sheet?.creatureSheet !== 'function') return 0;
    const s = settings();
    const scope = String(s.rulesTemplates?.active || 'builtin:core');
    const seen = new Set(s.bestiarySeenBy[scope] || []);
    const ext = String(sheet.extId || SHEET_ID);
    let added = 0;
    for (const e of templateCreatures()) {
        if (seen.has(e.id)) continue;
        const data = sheet.creatureSheet({ ...(e.build || {}), race: e.race, level: e.level });
        if (!data) continue;
        seen.add(e.id);
        const id = idTaken(e.id) ? uniqueId(e.id) : e.id;
        bestiary()[id] = { id, name: String(e.name).trim(), portrait: '', description: String(e.description ?? ''), details: '', traits: { Race: String(e.race).trim() }, outfit: [], ext: { [ext]: data }, kind: 'enemy', enemy: true, auto: false, kept: true, builtIn: true, created: Date.now() };
        added++;
    }
    s.bestiarySeenBy[scope] = [...seen];
    saveSettings();
    return added;
}

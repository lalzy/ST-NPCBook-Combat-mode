// The Bestiary: enemy / monster cards, stored in this extension's settings (the bestiary key).
// A card has the same shape as an NPC Book card ({ id, name, portrait, description, details, traits, color, ext, … }),
// so NPC Book can put an enemy into a chat scene exactly like an NPC, and sister extensions (e.g. NPC Book Character Sheet)
// keep their data in card.ext as usual. Ids are unique across the Bestiary and NPC Book's NPC Library.
import { settings, saveSettings } from '../core/settings.js';

/** All Bestiary cards ({ [id]: card }), live. */
export function bestiary() {
    const s = settings();
    // each rules template has its own Bestiary; an older install's one Bestiary goes to the template in use
    if (!s.bestiaryBy || typeof s.bestiaryBy !== 'object' || Array.isArray(s.bestiaryBy)) s.bestiaryBy = {};
    const id = String(s.rulesTemplates?.active || 'builtin:core');
    if (!s.bestiaryBy[id] || typeof s.bestiaryBy[id] !== 'object' || Array.isArray(s.bestiaryBy[id])) s.bestiaryBy[id] = {};
    if (s.bestiary && typeof s.bestiary === 'object' && !Array.isArray(s.bestiary)) {
        Object.assign(s.bestiaryBy[id], s.bestiary);
        delete s.bestiary;
    }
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

export function removeCard(id) {
    for (const b of [bestiary(), ...Object.values(settings().bestiaryBy || {})]) delete b[String(id ?? '')];
    saveSettings();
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

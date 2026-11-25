// The Bestiary: enemy / monster cards, stored in this extension's settings (extensionSettings.gurps_combat.bestiary).
// A card has the same shape as an NPC Book card ({ id, name, portrait, description, details, traits, color, ext, … }),
// so NPC Book can put an enemy into a chat scene exactly like an NPC, and sister extensions (e.g. NPC Book Character Sheet)
// keep their data in card.ext as usual. Ids are unique across the Bestiary and NPC Book's NPC Library.
import { settings, saveSettings } from '../core/settings.js';

/** All Bestiary cards ({ [id]: card }), live. */
export function bestiary() {
    const s = settings();
    if (!s.bestiary || typeof s.bestiary !== 'object' || Array.isArray(s.bestiary)) s.bestiary = {};
    return s.bestiary;
}

export const getCard = (id) => bestiary()[String(id ?? '')] ?? null;

/** Store a card under its id (marks it as an enemy) and save. */
export function putCard(card) {
    if (!card?.id) return null;
    const c = { ...card, kind: 'enemy' };
    bestiary()[c.id] = c;
    saveSettings();
    return c;
}

export function removeCard(id) {
    delete bestiary()[String(id ?? '')];
    saveSettings();
}

const ID_RE = /^[a-z0-9][a-z0-9_-]*$/;
export const validId = (id) => ID_RE.test(String(id ?? ''));

const api = () => window.NPCBook || null;

/** True when an id is used anywhere: the Bestiary, NPC Book's NPC Library (or another extension library). */
export function idTaken(id) {
    const key = String(id ?? '');
    if (!key) return false;
    if (bestiary()[key]) return true;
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

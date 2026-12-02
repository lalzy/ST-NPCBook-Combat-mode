// The greeting's "enemies" key: the Bestiary's starting cast, as NPC Book's "characters" is for NPCs. Pure (no DOM,
// no SillyTavern): testable in Node. It sits in the greeting's JSON block next to the other extensions' keys:
//   ```json
//   {
//     "characters": [{"id": "tom"}],
//     "enemies": [{"id": "grogg_the_ogre", "name": "Grogg the Ogre", "description": "…", "traits": {"race": "ogre"}, "ext": {…}}],
//     "combat": {"enemies": [{"id": "grogg_the_ogre"}]}
//   }
//   ```
// Each entry is a Bestiary card (the shape the Bestiary exports). Only "enemies" is removed here (with NPC Book's
// util.extractJsonKey); the braces and the code fence go when nothing is left in them, whichever extension runs last.

import { takeKey } from '../chat/lenientKey.js';

export const ENEMIES_KEY = 'enemies';

/**
 * The entries of an "enemies" value: [{ id, card }] (card: the entry without its id). A single object counts as a list of
 * one; entries that name nobody are skipped. Throws when nothing usable is left.
 */
export function enemyEntries(value) {
    const list = Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [];
    const out = [];
    for (const x of list) {
        if (typeof x === 'string' && x.trim()) { out.push({ id: x.trim(), card: { name: x.trim() } }); continue; }
        if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
        const lc = Object.fromEntries(Object.entries(x).map(([k, v]) => [String(k).toLowerCase(), v]));
        const id = String(lc.id ?? '').trim();
        const name = String(lc.name ?? '').trim();
        if (!id && !name) continue;
        const card = Object.fromEntries(Object.entries(x).filter(([k]) => String(k).toLowerCase() !== 'id' && String(k).toLowerCase() !== 'name'));
        out.push({ id: id || name, card: { ...card, name: name || id } });
    }
    if (!out.length) throw new Error('no entry with an "id" or a "name"');
    return out;
}

/**
 * Find the top-level "enemies" key in a greeting (an "enemies" list inside "combat" is not it: that one is a value of
 * another key), read leniently (src/chat/lenientKey.js). `util` is NPC Book's util. { found, entries, cleaned, error }.
 */
export function extractEnemies(text, util) {
    const src = String(text ?? '');
    const ex = takeKey(src, ENEMIES_KEY, util);
    if (!ex.found) return { found: false, entries: [], cleaned: src, error: null };
    const fail = (error) => ({ found: true, entries: [], cleaned: src, error });
    if (ex.value === undefined) return fail(ex.error || 'could not be read');
    try { return { found: true, entries: enemyEntries(ex.value), cleaned: ex.cleaned, error: null }; } catch (e) { return fail(e?.message || String(e)); }
}

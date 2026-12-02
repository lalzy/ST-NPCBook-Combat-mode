// Ammo types (NPC Book Character Sheet: a weapon that consumes an ammo type, e.g. a bow and "arrow"). The weapon is
// loaded with one carried item of that type at a time (Arrows, Fire arrows…); what that item does goes on the shot:
// its to-hit and damage modifiers, and its effects (armor-pierce, burn…) as if written on the attack. Reload picks the
// item; with none carried the weapon starts the fight unloaded.
import { norm } from '../core/text.js';
import { pool } from './lookup.js';

/** Attack fields merged the way attackFieldsFor merges them: lists add up, the rest the later one wins. */
function mergeFields(base, more) {
    const out = { ...(base || {}) };
    for (const [k, v] of Object.entries(more || {})) out[k] = ['push', 'condition', 'ends', 'deals'].includes(k) && out[k] ? [...out[k], ...v] : v;
    return out;
}

/** The choice of weapon `w` named `name` (case and spacing ignored), or null. */
export const ammoChoice = (w, name) => (w?.ammo?.choices || []).find(x => norm(x.item) === norm(name)) || null;

/** How many shots of ammo item `name` combatant `c` has left (its ammo pool). */
export const ammoLeft = (c, name) => {
    const p = (c?.pools || []).find(x => norm(x.name) === norm(name));
    return p ? Number(p.cur) || 0 : 0;
};

/**
 * The ammo item a reload of `w` loads: `want` when given (even if it has run out: the reload then says so), else the one
 * loaded now while it has enough, else the first choice that has enough, else ''.
 */
export function pickAmmo(c, w, want = '') {
    const A = w?.ammo;
    if (!A) return '';
    const per = Number(A.per) || 1;
    if (String(want || '').trim()) return ammoChoice(w, want)?.item || String(want).trim();
    if (A.item && ammoLeft(c, A.item) >= per) return A.item;
    return A.choices.find(x => ammoLeft(c, x.item) >= per)?.item || '';
}

/**
 * Load `w` with ammo item `name` ('' unloads it): its modifiers replace the last one's on the weapon's skill and damage,
 * its effects go on the attack (w.hb, w.keywords, w.ammoScoped), and the weapon now uses that item up.
 */
export function loadAmmo(w, name) {
    const A = w?.ammo;
    if (!A) return;
    const prev = A.applied || { mod: 0, dmg: 0 };
    const ch = ammoChoice(w, name);
    const next = ch ? { mod: Number(ch.mod) || 0, dmg: Number(ch.dmg) || 0 } : { mod: 0, dmg: 0 };
    w.skill = Number(w.skill) - prev.mod + next.mod;
    if (w.damage) w.damage.add = (Number(w.damage.add) || 0) - prev.dmg + next.dmg;
    A.applied = next;
    A.item = ch ? ch.item : '';
    const fx = ch ? A.fx?.[norm(ch.item)] : null;
    const hb = mergeFields(A.hbBase, fx?.fields);
    if (Object.keys(hb).length) w.hb = hb; else delete w.hb;
    const kw = [...new Set([...(A.kwBase || []), ...(fx?.keywords || [])])];
    if (kw.length) w.keywords = kw; else delete w.keywords;
    if (fx?.scoped?.length) w.ammoScoped = fx.scoped; else delete w.ammoScoped;
    const uses = [...(w.uses || []).filter(u => !u.ammo), ...(ch && Number(A.per) > 0 ? [{ resource: ch.item, cost: Number(A.per), ammo: true }] : [])];
    if (uses.length) w.uses = uses; else delete w.uses;
}

/** " (Arrows: 12)" for a choice list entry. */
export const ammoOptionText = (c, x) => `${x.item} (${ammoLeft(c, x.item)})`;

/** What `w` is loaded with, for the log and the In hand bar: "Fire arrows", or "no arrow". */
export const loadedText = (w) => (w?.ammo ? (w.ammo.item || `no ${w.ammo.type}`) : '');

/** Is the loaded ammo pool known to `c`? (a choice is always one of its pools) */
export const hasAmmoPool = (c, name) => !!name && pool(c, name).name.toLowerCase() === String(name).trim().toLowerCase();

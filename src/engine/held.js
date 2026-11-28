/**
 * What a combatant holds (rules.held). With held.hands > 0 it is counted in hands: a primary hand and an off-hand
 * (c.inHand = { primary, off }: item or weapon names; only in that mode); an item takes the hands its sheet says (NPC Book Character Sheet
 * item `hands`, 1 when not set) and a two-handed one fills both. Without held.hands, `held.weapons` weapons can be held
 * (the old count). c.held is always the list of what is in hand (used by isReady).
 *
 * The starting state comes from the fight setup, else the character sheet's Equipment tab (what it sent as `held`),
 * else its best weapons.
 */
import { norm } from '../core/text.js';
import { heldOn, startHeld } from './lookup.js';

export const handsMode = (rules) => heldOn(rules) && Number(rules?.held?.hands) > 0;

/** The name a held thing goes by: its inventory item, else the weapon's own name. */
export const heldName = (w) => String(w?.item || w?.name || '').trim();

/** How many hands `name` (an item or weapon of `c`) takes: the sheet's number (c.itemHands, from its holdable list), else 1. */
export function handsFor(c, name) {
    const n = (c?.itemHands || {})[norm(name)];
    return Number(n) === 2 ? 2 : 1;
}

/** Keep c.held in step with c.inHand. */
function sync(c) {
    c.held = [c.inHand?.primary, c.inHand?.off].filter(Boolean);
}

/**
 * What `c` starts holding. `asked`: { primary, off } from the setup or the sheet's Equipment tab (item or weapon names).
 * Nothing asked (both empty): the old way, its best weapons (and, counting hands, a one-handed item it blocks with in the
 * off-hand).
 */
export function startInHand(rules, c, asked) {
    if (!heldOn(rules)) return;
    const names = [...Object.values(c.itemNames || {}), ...c.weapons.filter(w => !w.ability).flatMap(w => [heldName(w), w.name])];
    const known = (n) => { const k = norm(n); return k ? names.find(x => norm(x) === k) || '' : ''; };
    const p0 = known(asked?.primary), o0 = known(asked?.off);
    if (p0 || o0 || asked?.set) {
        const primary = p0 || o0 || '';
        let off = p0 ? o0 : '';
        if (handsMode(rules) && (handsFor(c, primary) === 2 || (off && handsFor(c, off) === 2) || norm(off) === norm(primary))) off = '';
        if (handsMode(rules)) { c.inHand = { primary, off }; sync(c); }
        else c.held = [primary, off].filter(Boolean).slice(0, Math.max(1, Number(rules.held.weapons) || 1));
        return;
    }
    const best = startHeld(rules, c);
    if (!handsMode(rules)) { c.held = best; return; }
    const item = (n) => heldName(c.weapons.find(w => w.name === n));
    const first = best[0] ? item(best[0]) : '';
    let second = first && handsFor(c, first) === 2 ? '' : (best.slice(1).map(item).find(x => x && norm(x) !== norm(first) && handsFor(c, x) === 1) || '');
    if (first && !second && handsFor(c, first) === 1) {
        // a shield or such: a defense of an item that isn't a weapon
        const blocker = (c.defenses || []).map(d => d.item).find(x => x && norm(x) !== norm(first) && handsFor(c, x) === 1 && !c.weapons.some(w => norm(heldName(w)) === norm(x)));
        if (blocker) second = blocker;
    }
    c.inHand = { primary: first, off: second };
    sync(c);
}

/** Which hand holds weapon `w`: 'primary' | 'off' | ''. */
export function handOf(c, w) {
    if (!c?.inHand) return '';
    const n = norm(heldName(w));
    if (n && norm(c.inHand.primary) === n) return 'primary';
    if (n && norm(c.inHand.off) === n) return 'off';
    return '';
}

/**
 * Take weapon `w` in hand (hands mode). Hands left: `usable` (fewer when a hand is crippled or gone).
 * A two-handed one empties both hands; a one-handed one goes to an empty hand, else replaces the primary.
 * Returns { ok, away: [names put away] }.
 */
export function takeInHand(c, w, usable = 2) {
    const name = heldName(w);
    const need = handsFor(c, name);
    if (need > usable) return { ok: false, away: [] };
    const h = { primary: '', off: '', ...(c.inHand || {}) };
    const away = [];
    if (need === 2 || usable < 2) {
        away.push(...[h.primary, h.off].filter(Boolean));
        c.inHand = { primary: name, off: '' };
    } else if (!h.primary) c.inHand = { primary: name, off: h.off };
    else if (!h.off && handsFor(c, h.primary) === 1) c.inHand = { primary: h.primary, off: name };
    else { away.push(h.primary); c.inHand = { primary: name, off: handsFor(c, h.primary) === 2 ? '' : h.off }; }
    sync(c);
    return { ok: true, away: away.filter(x => x !== name) };
}

/** Drop what the off-hand holds (or the primary's, when `which` says so): a crippled hand. Returns the name or ''. */
export function dropFromHand(c, which = 'off') {
    if (!c?.inHand) return '';
    const n = c.inHand[which] || (which === 'off' ? c.inHand.primary : '');
    if (!n) return '';
    if (c.inHand.off === n) c.inHand.off = ''; else c.inHand.primary = '';
    sync(c);
    return n;
}

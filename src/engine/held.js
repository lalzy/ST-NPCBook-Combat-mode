/**
 * What a combatant holds (rules.held). With held.hands > 0 it is counted in hands: a primary hand and an off-hand
 * (c.inHand = { primary, off }: item or weapon names; only in that mode); weapons and the items the sheet sends as
 * holdable (a shield) are held; an item takes the hands its sheet says (NPC Book Character Sheet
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
    if (c?.homebrew?.oneHandCrossbow) {
        const k = norm(name);
        const w = (c.weapons || []).find(x => norm(x.name) === k || norm(x.item) === k);
        if ((w && (norm(w.skillName) === 'crossbows' || /crossbow/i.test(w.name))) || /crossbow/i.test(String(name || ''))) return 1;
    }
    const n = (c?.itemHands || {})[norm(name)];
    return Number(n) === 2 ? 2 : 1;
}

/** Keep c.held in step with c.inHand. */
function sync(c) {
    c.held = [c.inHand?.primary, c.inHand?.off].filter(Boolean);
}

/**
 * What `c` starts holding. `asked`: { primary, off } from the setup or the sheet's Equipment tab (item or weapon names).
 * Nothing asked (both empty): its best weapon, and a shield (else its next best weapon) in the off-hand.
 */
export function startInHand(rules, c, asked) {
    if (!heldOn(rules)) return;
    // what can be held: its inventory weapons, and the other items its sheet says can be held (a shield)
    const names = [...c.weapons.filter(w => !w.ability && !w.unarmed).flatMap(w => [heldName(w), w.name]), ...Object.values(c.itemNames || {})];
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
    // the off-hand: a shield first (it only blocks while held), else the next best one-handed weapon
    const shield = shieldsOf(c).find(x => handsFor(c, x) === 1) || '';
    const second = first && handsFor(c, first) === 2 ? '' : (shield || best.slice(1).map(item).find(x => x && norm(x) !== norm(first) && handsFor(c, x) === 1) || '');
    c.inHand = { primary: first, off: second };
    sync(c);
}

/** Items it can hold that aren't weapons (a shield): names from its sheet's holdable list. */
export function shieldsOf(c) {
    const weapons = new Set((c?.weapons || []).filter(w => !w.ability).flatMap(w => [norm(heldName(w)), norm(w.name)]));
    return Object.entries(c?.itemNames || {}).filter(([k]) => !weapons.has(k)).map(([, n]) => n);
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

/**
 * Take a shield (or any held item that isn't a weapon) in the off-hand. What the off-hand held is put away; a
 * two-handed item in the primary hand is put away too. Returns { ok, away }.
 */
export function takeInOffHand(c, name, usable = 2) {
    if (usable < 1) return { ok: false, away: [] };
    if (usable < 2) return takeInHand(c, { name }, usable);
    const h = { primary: '', off: '', ...(c.inHand || {}) };
    const away = [];
    if (h.off && norm(h.off) !== norm(name)) away.push(h.off);
    let primary = h.primary;
    if (primary && handsFor(c, primary) === 2) { away.push(primary); primary = ''; }
    c.inHand = { primary, off: name };
    sync(c);
    return { ok: true, away };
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

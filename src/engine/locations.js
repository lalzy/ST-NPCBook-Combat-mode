/**
 * Hit locations, only when the Combat rules turn them on (rules.hitLocations with a list). Everything comes
 * from the rules: the names, the penalty to aim at each, the random-location roll, extra armor, damage
 * multipliers and caps. Nothing here names a body part.
 *
 * rules.hitLocations = {
 *   random: '3d6',         dice rolled for where an unaimed hit lands ('' = always `default`)
 *   default: 'torso',      where an unaimed hit lands when nothing is rolled (or no roll matches)
 *   list: [{ name, roll: '9-10' (totals of `random` that land here; '' = only when aimed),
 *            mod: -3 (to the attack when aimed), dr: 0 (extra armor), mult: { imp: 3 } (damage type → multiplier,
 *            replacing the usual one), multOther: null (multiplier for the other types; null = the usual one),
 *            cap: '' (formula: most injury one hit there can do, e.g. '{HPMAX} / 2') }]
 * }
 */
import { formOf } from './homebrew.js';
import { evalFormula, formulaVars } from '../core/formula.js';
import { rollDice, sum } from './dice.js';
import { locationsOf } from './vars.js';

/** "3-4, 9-10, 17" → Set {3, 4, 9, 10, 17}. */
export function parseTotals(text) {
    const out = new Set();
    for (const part of String(text || '').split(/[,;\s]+/).filter(Boolean)) {
        const m = /^(-?\d+)(?:-(-?\d+))?$/.exec(part);
        if (!m) continue;
        const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
        for (let x = Math.min(a, b); x <= Math.max(a, b) && out.size < 1000; x++) out.add(x);
    }
    return out;
}

/**
 * The hit-location table of combatant `t`: the rules' body its macros name (rules.bodies[name]), else rules.hitLocations.
 * Without `t`: rules.hitLocations.
 */
export function bodyOf(st, t = null) {
    const name = formOf(t).body;
    return (name && st.rules?.bodies?.[name]) || st.rules?.hitLocations || { list: [] };
}
/** Are hit locations on (for `t`, or at all when `t` is left out: the main table or any body)? */
export const locationsOn = (st, t = null) => {
    const b = bodyOf(st, t);
    if (Array.isArray(b?.list) && b.list.length) return true;
    return !t && Object.values(st.rules?.bodies || {}).some(x => x.list?.length);
};
/** The locations of `t`, with copies made (a location's `copies`, an effect's locationCopies: a hydra's heads). */
export const locationList = (st, t = null) => { const b = bodyOf(st, t); return locationsOf(t, Array.isArray(b?.list) ? b.list : []); };
const severed = (t, l) => t?.wounds?.[l.name]?.state === 'severed';

/**
 * lifeLocations (an effect: "head"): how many locations of that name or group `t` still has (not severed); null when
 * it has no such effect. While any are left it can't go down or die from HP; with none left it dies.
 */
export function lifeLeft(st, t) {
    const g = String(formOf(t).lifeLocations || t?.homebrew?.lifeLocations || '').trim().toLowerCase();
    if (!g) return null;
    return locationList(st, t).filter(l => (l.name.toLowerCase() === g || (l.groups || []).includes(g)) && !severed(t, l)).length;
}

/** The location with this name on `t` ('' / unknown = null). Group names ("arms") find the first location in the group. */
export function findLocation(st, name, t = null) {
    const n = String(name || '').trim().toLowerCase();
    if (!n) return null;
    const list = locationList(st, t);
    // a group: the first of it still there (a hydra's next head), else the first
    return list.find(l => l.name.toLowerCase() === n) || list.find(l => (l.groups || []).includes(n) && !severed(t, l)) || list.find(l => (l.groups || []).includes(n)) || null;
}

/** Where an unaimed hit on `t` lands: the random roll (when its table has one), else the default location. */
export function randomLocation(st, t = null) {
    const H = bodyOf(st, t);
    const m = /^(\d+)d(\d+)$/i.exec(String(H.random || '').replace(/\s+/g, ''));
    if (m) {
        const dice = rollDice(Number(m[1]), Number(m[2]));
        const total = sum(dice);
        const all = locationList(st, t).filter(l => l.roll && parseTotals(l.roll).has(total));
        // copies of one location (heads) share its roll: one of those still there, at random
        const left = all.filter(l => !severed(t, l));
        const pick = left.length ? left : all;
        if (pick.length) return { loc: pick[Math.floor(Math.random() * pick.length)], roll: total };
    }
    return { loc: findLocation(st, H.default, t), roll: null };
}

/**
 * Where a hit of `w` on `t` is sure to land before its damage is rolled: the location aimed at, else the table's default
 * when the table rolls none. null when it is left to a roll (or `t` has no hit locations).
 */
export function landingLocation(st, t, w) {
    if (!locationsOn(st, t)) return null;
    if (w?.hitLoc) return findLocation(st, w.hitLoc, t);
    return /^\d+d\d+$/i.test(String(bodyOf(st, t).random || '').replace(/\s+/g, '')) ? null : findLocation(st, bodyOf(st, t).default, t);
}
/** Formula variables for where a hit lands: {LOC_<name>} 1 there, 0 at the target's other locations ({LOC_TORSO}). */
export function landingVars(st, t, w) {
    const key = (n) => `LOC_${String(n).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
    const out = {};
    if (!locationsOn(st, t)) return out;
    for (const l of locationList(st, t)) out[key(l.name)] = 0;
    const at = landingLocation(st, t, w);
    if (at) out[key(at.name)] = 1;
    return out;
}

/** Does armor item `a` cover location `loc`? (its covers list names the location or one of its groups) */
const covers = (a, loc) => a.covers.includes(loc.name.toLowerCase()) || (loc.groups || []).some(g => a.covers.includes(g));

/**
 * Armor of `t` at a location. Tables with armor 'total' (default): the combatant's one DR. With armor 'location': the DR of
 * the worn items that cover it (items with no covers list count everywhere unless uncovered is 'none'), plus DR from
 * macros and conditions. The location's own dr is added by the caller.
 */
export function locationArmor(st, t, loc, totalDr, extraDr) {
    const H = bodyOf(st, t);
    if (!loc || H.armor !== 'location' || !Array.isArray(t.armor) || !t.armor.length) return totalDr;
    const worn = t.armor.filter(a => (a.covers.length ? covers(a, loc) : H.uncovered !== 'none')).reduce((n, a) => n + a.dr, 0);
    return Math.max(0, worn + extraDr);
}

/** The damage multiplier at a location for a damage type (null = the usual one). */
/** The extra multiplier a critical hit of this damage type gets at a location (its critMult; 1 when none). */
export function locationCritMult(loc, type) {
    const m = loc?.critMult;
    const t = String(type || '').toLowerCase();
    return m && Object.prototype.hasOwnProperty.call(m, t) ? Number(m[t]) : 1;
}

export function locationMult(loc, type) {
    if (!loc) return null;
    const t = String(type || '').toLowerCase();
    if (loc.mult && Object.prototype.hasOwnProperty.call(loc.mult, t)) return Number(loc.mult[t]);
    return loc.multOther === null || loc.multOther === undefined ? null : Number(loc.multOther);
}

/** The most injury one hit at this location can do to `t` (null = no cap). */
export function locationCap(loc, t) {
    if (!loc?.cap) return null;
    const v = evalFormula(loc.cap, formulaVars(t));
    return v === null ? null : Math.max(0, Math.floor(v));
}

/** Location names written in a piece of text ("attack bob at the skull" → skull), longest names first. */
export function locationIn(st, text, t = null) {
    const lc = String(text || '').toLowerCase();
    const all = t ? locationList(st, t) : [...locationList(st), ...Object.values(st.rules?.bodies || {}).flatMap(b => b.list || [])];
    const list = [...all].sort((a, b) => b.name.length - a.name.length);
    return list.find(l => new RegExp(`(?<![a-z])${l.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`).test(lc))?.name || null;
}

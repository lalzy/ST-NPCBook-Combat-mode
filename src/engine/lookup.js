import { BUILTIN_ACTIONS, DEFENSES } from '../core/constants.js';
import { norm } from '../core/text.js';
import { inReach, dist, nearestOpponent } from './geometry.js';
import { fxOf, aimOf } from './effects.js';
import { signed } from '../core/text.js';

/** Effect for an action id: built-in first, then the rules pack. */
export function effectOf(rules, id) {
    if (BUILTIN_ACTIONS[id]) return { effect: BUILTIN_ACTIONS[id].effect, skill: '' };
    const a = (rules.actions || []).find(x => x.id === id);
    return a ? { effect: a.effect, skill: a.skill } : null;
}

export function allActionIds(rules) {
    return [...Object.keys(BUILTIN_ACTIONS), ...(rules.actions || []).map(a => a.id).filter(id => !BUILTIN_ACTIONS[id])];
}

const tokens = (s) => norm(s).split(' ').filter(t => t.length > 2);

/** Fuzzy name lookup: exact, contains, then shared word. */
function fuzzy(list, name, key = 'name') {
    if (!name) return null;
    const n = norm(name);
    if (!n) return null;
    return list.find(x => norm(x[key]) === n)
        || list.find(x => norm(x[key]).includes(n) || n.includes(norm(x[key])))
        || list.find(x => tokens(x[key]).some(t => tokens(n).includes(t)))
        || null;
}

export const findWeapon = (c, name) => fuzzy(c.weapons, name);
export const findSkill = (c, name) => fuzzy(c.skills, name);

/** FP an attack option costs (abilities only). */
export const fpCost = (w) => Math.max(0, Number(w?.cost) || 0);

/** Whether `c` has the FP for `w`. Combatants without FP tracking (maxFp 0) can always pay. */
export const canAfford = (c, w) => !fpCost(w) || !(Number(c.maxFp) > 0) || (Number(c.fp) || 0) >= fpCost(w);

/**
 * Weapon to use when none was named: one that reaches the target, preferring the best skill.
 * Free options (weapons, no-cost abilities) come before ones that cost FP; unaffordable ones last.
 */
export function pickWeapon(c, t) {
    const best = (list) => list.reduce((b, w) => (!b || w.skill > b.skill ? w : b), null);
    const harmful = c.weapons.filter(w => fxOf(w) === 'damage' && aimOf(w) !== 'ally' && aimOf(w) !== 'self');
    const usable = t ? harmful.filter(w => inReach(c, w, t)) : [];
    const pool = usable.length ? usable : harmful;
    return best(pool.filter(w => !fpCost(w))) || best(pool.filter(w => canAfford(c, w))) || best(pool);
}

/**
 * Ability to use when "cast" names none: an affordable one that fits the target
 * (harmful on a reachable opponent first, else a helpful one on self), falling back to a weapon.
 */
export function pickAbility(st, c, t) {
    const abil = c.weapons.filter(w => w.ability && canAfford(c, w));
    const best = (list) => list.reduce((b, w) => (!b || w.skill > b.skill ? w : b), null);
    const opp = t && t.side !== c.side ? t : nearestOpponent(st, c);
    const harmful = abil.filter(w => !['ally', 'self'].includes(aimOf(w)) && !['heal', 'fp', 'buff'].includes(fxOf(w)) && (!opp || inReach(c, w, opp)));
    return best(harmful) || best(abil.filter(w => ['heal', 'fp', 'buff'].includes(fxOf(w)))) || best(abil) || pickWeapon(c, t);
}

/** "block", "block shield", "parry broadsword" → the defender's matching defense entry. */
export function findDefense(c, action, arg) {
    const kind = DEFENSES.includes(action) ? action : null;
    const pool = kind && kind !== 'none' ? c.defenses.filter(d => norm(d.name).includes(kind)) : c.defenses;
    if (!pool.length) return null;
    if (arg) {
        const hit = fuzzy(pool, arg);
        if (hit) return hit;
    }
    return kind ? pool.reduce((b, d) => (!b || d.value > b.value ? d : b), null) : null;
}

export function bestDefense(c) {
    return c.defenses.reduce((b, d) => (!b || d.value > b.value ? d : b), null);
}

export function describeWeapon(w) {
    const bits = [
        w.ability || '',
        w.ability ? fxDesc(w) : '',
        w.ability && aimOf(w) !== 'enemy' ? `on ${aimOf(w)}` : '',
        w.ability && w.use === 'utility' ? 'no defense' : '',
        w.resist ? `resisted by ${w.resist}` : '',
        w.ranged ? (w.range >= 1000 ? 'any range' : `range ${w.range}`) : `reach ${w.reach}`,
        fpCost(w) ? `${fpCost(w)} FP` : '',
        fxOf(w) === 'damage' && !w.damage ? 'no damage linked' : '',
    ].filter(Boolean);
    return `${w.name} (${bits.join(', ')})`;
}

/** What an ability does, in a few words. */
export function fxDesc(w) {
    const dice = (d) => (d ? `${d.n}d${d.sides || 6}${signed(d.add)}` : '?');
    const turns = (n) => `${n} turn${n === 1 ? '' : 's'}`;
    switch (fxOf(w)) {
        case 'damage': return w.damage ? `${dice(w.damage)} ${w.damage.type}`.trim() : 'damage';
        case 'heal': return `heals ${dice(w.amount)} HP`;
        case 'fp': return `restores ${dice(w.amount)} FP`;
        case 'buff': case 'debuff': return `${w.fx} ${signed(w.mod) || '±0'} ${w.stat}, ${turns(w.duration)}`;
        case 'stun': return `stuns ${turns(w.duration)}`;
        case 'disarm': return 'disarms';
        default: return w.effect ? `effect: ${w.effect}` : 'effect up to the narration';
    }
}

/** Inventory weapons vs abilities (spells, psionics, powers…). */
export const weaponsOnly = (c) => c.weapons.filter(w => !w.ability);
export const abilitiesOnly = (c) => c.weapons.filter(w => w.ability);

export function reachText(c, w, t) {
    return `${t.id} is ${dist(c, t)} yd away, ${w.ranged ? `range ${w.range}` : `reach ${w.reach}`}`;
}

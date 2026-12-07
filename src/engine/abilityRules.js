/**
 * Ability rules and fight-wide situations, all from the Combat rules:
 *   rules.abilityRules  [{ match, cost, castTime, resistCap, maintain }]: formulas for abilities whose keywords match
 *   macros' scale       more energy for more effect ({N} steps, picked when the ability is used)
 *   rules.situations    [{ name, text, on, mods, only, blocks, cost }]: weather, mana level… switched on for a fight
 */
import { evalFormula, formulaVars } from '../core/formula.js';
import { attackKeywords, onlyMatches, levelOf, scopeMatches } from './homebrew.js';
import { condMod } from './effects.js';

const num = (f, vars, d) => { const v = evalFormula(f, vars); return v === null ? d : v; };
const matches = (list, w) => !list?.length || list.some(k => attackKeywords(w).includes(` ${k} `));

/** The rules' abilityRules entries for ability `w`. */
export const abilityRulesFor = (st, w) => (w?.ability ? (st.rules.abilityRules || []).filter(r => matches(r.match, w)) : []);

/** Situations switched on in this fight (rules entries). */
export function activeSituations(st) {
    const on = Array.isArray(st.situations) ? st.situations : (st.rules.situations || []).filter(x => x.on).map(x => x.name);
    return (st.rules.situations || []).filter(x => on.includes(x.name));
}

/** Give every combatant the modifiers of the situations that are on (read by condMod). */
export function applySituations(st) {
    const list = activeSituations(st).filter(x => Object.keys(x.mods || {}).length);
    for (const c of st.combatants) {
        c.situations = list.map(x => ({ name: x.name, only: x.only, mods: Object.fromEntries(Object.entries(x.mods).map(([k, f]) => [k, Math.round(num(f, formulaVars(c), 0))])) }));
    }
}

/** The situation that stops attack / ability `w` from being used ('' when none). */
export function blockedBy(st, w, actor = null) {
    const x = activeSituations(st).find(s => s.blocks.length && s.blocks.some(k => attackKeywords(w).includes(` ${k} `)));
    if (x) return x.name;
    // the user's own effects' blocks (a pacifist's damage types, a mage-phobe's magic items)
    // (and what its summoner passed down to it: passDown, a pacifist's wolf)
    const own = [...(actor?.homebrew?.blocks || []), ...(actor?.passedBlocks || [])].find(k => attackKeywords(w).includes(` ${k} `));
    if (own) return `${own}: not for ${actor.id}`;
    // what it hasn't got the effect for (an effect's `needs`: a scroll without a reader's trait)
    const lock = (actor?.homebrew?.locked || []).find(x => attackKeywords(w).includes(` ${x.name} `));
    return lock ? `${lock.name}: ${actor.id} needs ${lock.needs.join(' or ')}` : '';
}

/** The most steps of extra energy ability `w` can take ({LEVEL} = its level). 0 when it has no scale. */
export function scaleMax(w, actor = null) {
    const S = w?.hb?.scale;
    if (!S) return 0;
    return Math.max(0, Math.floor(num(S.max, { ...formulaVars(actor), LEVEL: levelOf(actor, w), COST: Number(w.cost) || 0 }, 0)));
}

/**
 * Ability `w` as it is used now: the rules' cost / cast-time formulas, the situations' cost formulas, and `power`
 * steps of extra energy (macro scale: more cost, dice, adds and cast turns). Weapons come back as they are.
 */
export function effectiveWeapon(st, actor, w, power = 0) {
    if (!w) return w;
    if (!w.ability && !w.hb?.scale) return attackCostOf(actor, w);
    const out = { ...w, damage: w.damage ? { ...w.damage } : null };
    const base = { ...formulaVars(actor), LEVEL: levelOf(actor, w) };
    let cost = Number(w.cost) || 0;
    let cast = Number(w.castTime) || 0;
    const S = w.hb?.scale;
    const n = S ? Math.max(0, Math.min(scaleMax(w, actor), Math.floor(Number(power) || 0))) : 0;
    if (S && n > 0) {
        const v = { ...base, N: n, COST: cost, CAST: cast };
        cost += Math.max(0, num(S.cost, v, 0));
        cast += Math.max(0, Math.floor(num(S.turns, v, 0)));
        const dice = Math.floor(num(S.dice, v, 0));
        const add = Math.round(num(S.add, v, 0));
        if (out.damage) { out.damage.n = Math.max(0, (Number(out.damage.n) || 0) + dice); out.damage.add = (Number(out.damage.add) || 0) + add; }
    }
    out.power = n;
    for (const r of abilityRulesFor(st, w)) {
        const v = { ...base, N: n, COST: cost, CAST: cast };
        if (r.cost) cost = Math.max(0, Math.round(num(r.cost, v, cost)));
        if (r.castTime) cast = Math.max(0, Math.floor(num(r.castTime, { ...v, COST: cost }, cast)));
    }
    for (const x of activeSituations(st)) if (x.cost && onlyMatches(x.only, w)) cost = Math.max(0, Math.round(num(x.cost, { ...base, COST: cost }, cost)));
    // the user's effects that change what its abilities cost (abilityCost: a focus on one school of magic)
    for (const x of actor?.homebrew?.costRules || []) {
        if (x.attacks) continue;
        if (x.only?.length && !onlyMatches(x.only, w)) continue;
        if (x.skill && String(w.skillName || '').trim().toLowerCase() !== x.skill) continue;
        cost = Math.max(0, Math.round(num(x.cost, { ...base, COST: cost }, cost)));
    }
    // effects and conditions with `cast_time` mods (a pact that makes necrotic spells instant): turns off its cast time
    const ct = Math.round(condMod(actor, 'cast_time', w) || 0);
    if (ct && cast) cast = Math.max(0, cast + ct);
    // effects that pay its cost from another resource (costResource "HP": blood magic)
    const res = (actor?.homebrew?.costRules2 || []).filter(x => scopeMatches(x, w)).map(x => x.resource).pop();
    if (res && cost > 0) out.resource = res;
    out.cost = cost;
    out.castTime = cast;
    const mt = maintainOf(st, w);
    if (mt) out.maintain = mt;
    return out;
}

/**
 * A weapon attack as it is used now: the user's effects that give its attacks a cost (attackCost: Bunny lover's
 * melee attacks cost 8 Fatigue), paid from the first resource. Unchanged when none matches.
 */
function attackCostOf(actor, w) {
    let cost = Number(w.cost) || 0;
    let hit = false;
    for (const x of actor?.homebrew?.costRules || []) {
        if (!x.attacks || (x.only?.length && !onlyMatches(x.only, w))) continue;
        cost = Math.max(0, Math.round(num(x.cost, { ...formulaVars(actor), COST: cost }, cost)));
        hit = true;
    }
    return hit ? { ...w, cost } : w;
}

/** The rule capping a caster's value in resisted abilities ({SKILL} {RESIST}): the macro's, else the rules'. '' = none. */
export function resistCapOf(st, w) {
    return w?.hb?.resistCap || abilityRulesFor(st, w).map(r => r.resistCap).find(Boolean) || '';
}

/** How ability `w` is kept going once its duration ends ({ cost, every, resource }), or null. */
export function maintainOf(st, w) {
    return w?.hb?.maintain || abilityRulesFor(st, w).map(r => r.maintain).find(Boolean) || null;
}

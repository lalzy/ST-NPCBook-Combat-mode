/**
 * Ability effects beyond damage, and the conditions they leave behind.
 *
 * An ability (an entry in combatant.weapons with `ability`) carries:
 *   use  ranged | melee → an attack roll the target may defend against; utility → a skill roll, no defense
 *   fx   damage | heal | fp | buff | debuff | stun | disarm | none
 *   aim  enemy | ally | self | any
 *   resist  '' or an attribute (HT, Will…): the target resists in a opposed roll against the caster's margin
 *   stat / mod / duration  for buff, debuff (and duration for stun)
 *   amount {n, sides, add} dice for heal / fp
 *
 * Conditions live on the combatant: [{ name, kind: buff|debuff|stun|manual, stat, mod, turns, source, fresh }]
 * and count down at the end of their owner's side's turn. `fresh` skips the first countdown when the
 * condition was applied during its owner's own turn, so "1 turn" always means one full turn.
 */
import { signed } from '../core/text.js';
import { rollDice, sum } from './dice.js';
import { check, describeRoll, packOf, roleOf, statNames, statMod } from './system.js';
import { log } from './state.js';

export const FX = ['damage', 'heal', 'fp', 'buff', 'debuff', 'stun', 'disarm', 'none'];
export const STATS = ['attack', 'defense', 'skill', 'resist', 'dr', 'move', 'all'];
/** Stats that 'all' covers (DR and Move are only changed when named). */
const ALL_COVERS = ['attack', 'defense', 'skill', 'resist'];
export const STUN_DEFENSE = -2;

export const fxOf = (w) => (w?.ability ? (FX.includes(w.fx) ? w.fx : 'damage') : 'damage');
export const aimOf = (w) => (w?.ability && ['enemy', 'ally', 'self', 'any'].includes(w.aim) ? w.aim : (['heal', 'fp', 'buff'].includes(fxOf(w)) ? 'ally' : 'enemy'));
/** Can the target defend (dodge / parry / block) against it? */
export const defendable = (w) => !w?.ability || w.use !== 'utility';

// ── conditions ─────────────────────────────────────────────────────────

export const conditions = (c) => (Array.isArray(c?.conditions) ? c.conditions : []);
export const isStunned = (c) => conditions(c).some(x => x.kind === 'stun');

/** Total modifier from conditions for one stat. */
export function condMod(c, stat) {
    let m = 0;
    for (const x of conditions(c)) {
        if (x.kind === 'stun') { if (stat === 'defense') m += STUN_DEFENSE; continue; }
        if (x.stat === stat || (x.stat === 'all' && ALL_COVERS.includes(stat))) m += Number(x.mod) || 0;
    }
    return m;
}

export const effDr = (c) => Math.max(0, (Number(c.dr) || 0) + condMod(c, 'dr'));
export const effMove = (c) => Math.max(0, (Number(c.move) || 0) + condMod(c, 'move'));

/** The side whose turn is running now. */
export const actingSide = (st) => (st.phase === 'player' ? 'player' : 'enemy');

export function addCondition(st, c, cond) {
    c.conditions = conditions(c);
    const turns = Math.max(1, Math.round(Number(cond.turns) || 1));
    // the same named effect from the same source refreshes instead of stacking
    const same = c.conditions.findIndex(x => x.name === cond.name && x.source === cond.source);
    const entry = { name: String(cond.name || cond.kind), kind: cond.kind, stat: cond.stat || 'all', mod: Number(cond.mod) || 0, turns, source: cond.source || '', fresh: c.side === actingSide(st) };
    if (same >= 0) c.conditions[same] = entry; else c.conditions.push(entry);
    return entry;
}

export function removeCondition(c, i) {
    if (!Array.isArray(c.conditions)) return null;
    return c.conditions.splice(i, 1)[0] || null;
}

export function conditionText(x) {
    if (x.kind === 'stun') return `stunned (${x.turns})`;
    return `${x.name} ${signed(x.mod)} ${x.stat} (${x.turns})`;
}

/** Count down conditions for the side whose turn just ended. */
export function tickConditions(st, side) {
    for (const c of st.combatants) {
        if (c.side !== side || !conditions(c).length) continue;
        c.conditions = c.conditions.filter(x => {
            if (x.fresh) { x.fresh = false; return true; }
            x.turns -= 1;
            if (x.turns > 0) return true;
            log(st, `${c.id}: ${x.kind === 'stun' ? 'no longer stunned' : `${x.name} wears off`}`);
            return false;
        });
    }
}

// ── resistance ─────────────────────────────────────────────────────────

/**
 * A combatant's score for an attribute, by its sheet name ("DX", "Dex") or its role ("agility"):
 * sheet attributes, else a rollable of that name, else 10.
 */
export function attrValue(c, key) {
    const a = c.attrs || {};
    const role = roleOf(key);
    if (role && Number.isFinite(Number(c.stats?.[role]))) return Number(c.stats[role]);
    const lower = String(key).toLowerCase();
    let hit = Object.keys(a).find(k => k.toLowerCase() === lower);
    if (!hit && role) hit = Object.keys(a).find(k => statNames()[role].some(n => n.toLowerCase() === k.toLowerCase()));
    if (hit && Number.isFinite(Number(a[hit]))) return Number(a[hit]);
    const sk = (c.skills || []).find(s => s.name.toLowerCase() === lower);
    return sk ? sk.value : 10;
}

/** How an attribute is named on this combatant's sheet ("DX", "Dex"…), for logs and menus. */
export function attrName(c, key, pack = null) {
    const role = roleOf(key, pack);
    if (!role) return String(key);
    return c?.statNames?.[role] || pack?.stats?.[role]?.[0] || statNames(pack)[role][0];
}

/** The number rolled with for an attribute: the score (roll-under packs) or its modifier (d20-style packs). */
export function attrRoll(st, c, key) {
    return statMod(st, attrValue(c, key));
}

/**
 * Opposed roll: the caster already succeeded by `margin`; the target resists with its attribute.
 * Returns true when the target resists (succeeds by at least the caster's margin).
 */
export function resists(st, caster, t, w, margin) {
    if (!w.resist || t.id === caster.id || t.side === caster.side) return false;
    const r = check(st, attrRoll(st, t, w.resist) + condMod(t, 'resist'));
    const won = r.success && r.margin >= margin;
    log(st, `${t.id} resists with ${attrName(t, w.resist, packOf(st))}: ${describeRoll(r)} → ${won ? 'resisted' : 'fails to resist'}`);
    return won;
}

// ── effects ────────────────────────────────────────────────────────────

function rollAmount(w) {
    const a = w.amount || (w.damage ? { n: w.damage.n, sides: w.damage.sides, add: w.damage.add } : null);
    if (!a) return null;
    const sides = Number(a.sides) || 6;
    const dice = rollDice(a.n, sides);
    return { dice, total: Math.max(0, sum(dice) + (Number(a.add) || 0)), text: `${a.n}d${sides}${a.add ? signed(a.add) : ''}` };
}

/**
 * Apply a non-damage effect of ability `w`, used by `a` on `t`. Damage is handled by the caller.
 * Returns true when it handled the effect.
 */
export function applyEffect(st, a, t, w, { revive } = {}) {
    const fx = fxOf(w);
    switch (fx) {
        case 'heal': case 'fp': {
            const r = rollAmount(w);
            if (!r) { log(st, `${a.id} ${w.name} works on ${t.id} · no dice set on the sheet, adjust ${fx === 'heal' ? 'HP' : 'FP'} by hand`); return true; }
            const key = fx === 'heal' ? 'hp' : 'fp';
            const max = fx === 'heal' ? t.maxHp : t.maxFp;
            const before = Number(t[key]) || 0;
            t[key] = Math.min(max > 0 ? max : before + r.total, before + r.total);
            log(st, `${a.id} ${w.name} → ${t.id}: ${r.text} = ${r.dice.join(' + ')}${r.total !== sum(r.dice) ? ` → ${r.total}` : ''} · ${fx === 'heal' ? 'HP' : 'FP'} ${before} → ${t[key]}${max > 0 ? `/${max}` : ''}`);
            if (fx === 'heal') revive?.(t);
            return true;
        }
        case 'buff': case 'debuff': {
            const mod = Number(w.mod) || (fx === 'buff' ? 2 : -2);
            const x = addCondition(st, t, { name: w.name, kind: fx, stat: w.stat || 'all', mod, turns: w.duration || 3, source: a.id });
            log(st, `${t.id} is under ${w.name}: ${signed(x.mod)} ${x.stat} for ${x.turns} turn${x.turns === 1 ? '' : 's'}`);
            return true;
        }
        case 'stun': {
            const x = addCondition(st, t, { name: 'stunned', kind: 'stun', stat: 'defense', mod: 0, turns: w.duration || 1, source: a.id });
            log(st, `${t.id} is stunned for ${x.turns} turn${x.turns === 1 ? '' : 's'} (can't act, ${STUN_DEFENSE} to defenses)`);
            return true;
        }
        case 'disarm': {
            const lost = disarm(t);
            log(st, lost ? `${t.id} is disarmed: drops ${lost.name} (use "ready" to pick it up)` : `${t.id} has no weapon to lose`);
            return true;
        }
        case 'none':
            log(st, `${a.id} ${w.name} → ${t.id} works${w.effect ? `: ${w.effect}` : ''} · no automatic effect, the narration (or you) decides what happens`);
            return true;
        default:
            return false;
    }
}

// ── disarm / ready ─────────────────────────────────────────────────────

const base = (name) => String(name).toLowerCase().replace(/\b(attack|damage|swing|thrust)\b/g, '').replace(/[()]/g, ' ').trim();

/** Take the target's best inventory weapon away (and the parry that goes with it). */
export function disarm(t) {
    const pool = t.weapons.filter(w => !w.ability);
    if (!pool.length) return null;
    const w = pool.reduce((b, x) => (!b || x.skill > b.skill ? x : b), null);
    const key = base(w.name).split(/\s+/).filter(x => x.length > 2);
    const defs = t.defenses.filter(d => /parry|block/i.test(d.name) && key.some(k => d.name.toLowerCase().includes(k)));
    t.weapons = t.weapons.filter(x => x !== w);
    t.defenses = t.defenses.filter(d => !defs.includes(d));
    t.disarmed = [...(t.disarmed || []), { weapon: w, defenses: defs }];
    return w;
}

/** "ready": pick a dropped weapon back up. Returns its name or null. */
export function rearm(c, name) {
    const list = c.disarmed || [];
    if (!list.length) return null;
    const i = Math.max(0, name ? list.findIndex(x => base(x.weapon.name).includes(base(name)) || base(name).includes(base(x.weapon.name))) : 0);
    const [got] = list.splice(i, 1);
    c.weapons.push(got.weapon);
    c.defenses.push(...got.defenses);
    return got.weapon.name;
}

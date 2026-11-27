/**
 * Ability effects beyond damage, and the conditions they leave behind.
 *
 * An ability (an entry in combatant.weapons with `ability`) carries:
 *   use  ranged | melee → an attack roll the target may defend against; utility → a skill roll, no defense
 *   fx   damage | heal | fp | buff | debuff | stun | disarm | haste | poison | bleed | none
 *   aim  enemy | ally | self | any
 *   resist  '' or an attribute (HT, Will…): the target resists in a opposed roll against the caster's margin
 *   stat / mod / duration  for buff, debuff (and duration for stun)
 *   amount {n, sides, add} dice for heal / fp
 *
 * Conditions live on the combatant: [{ name, kind: buff|debuff|stun|haste|dot|nodefense|manual, stat, mod, turns, source, fresh, amount?,
 *   uses?, untilStart?, clock? }]
 * (stat may list several, "attack,defense" · uses: gone after that many rolls of its stat · untilStart: gone when its owner's
 *  next turn starts · clock: the combatant whose turns count it down, instead of its owner · nodefense: can't defend)
 * (haste: mod = extra actions a turn · dot: `amount` dice of damage at the end of each of its owner's turns: poisoned, bleeding…)
 * and count down at the end of their owner's side's turn. `fresh` skips the first countdown when the
 * condition was applied during its owner's own turn, so "1 turn" always means one full turn.
 */
import { signed } from '../core/text.js';
import { rollDice, sum } from './dice.js';
import { check, describeRoll, packOf, roleOf, statNames, statMod, rollVars } from './system.js';
import { log } from './state.js';
import { macroMod } from './homebrew.js';
import { evalFormula, formulaVars, pairVars } from '../core/formula.js';

export const FX = ['damage', 'heal', 'fp', 'buff', 'debuff', 'stun', 'disarm', 'haste', 'poison', 'bleed', 'none'];
export const STATS = ['attack', 'defense', 'damage', 'skill', 'resist', 'dr', 'move', 'dice', 'all'];
/** Stats that 'all' covers (DR and Move are only changed when named). */
const ALL_COVERS = ['attack', 'defense', 'skill', 'resist'];
export const STUN_DEFENSE = -2;

export const fxOf = (w) => (w?.ability ? (FX.includes(w.fx) ? w.fx : 'damage') : 'damage');
export const aimOf = (w) => (w?.ability && ['enemy', 'ally', 'self', 'any'].includes(w.aim) ? w.aim : (['heal', 'fp', 'buff', 'haste'].includes(fxOf(w)) ? 'ally' : 'enemy'));
/** Can the target defend (dodge / parry / block) against it? */
export const defendable = (w) => !w?.ability || w.use !== 'utility';

// ── conditions ─────────────────────────────────────────────────────────

export const conditions = (c) => (Array.isArray(c?.conditions) ? c.conditions : []);
export const isStunned = (c) => conditions(c).some(x => x.kind === 'stun' || x.noActions) || liveFlag(c, 'noActions');

/** Total modifier from conditions for one stat, plus always-on home-brew macro modifiers (mods). */
export function condMod(c, stat, w = null) {
    let m = macroMod(c, stat, w);
    // being stunned is one state, however many sources stunned it: its defense modifier counts once (the worst one)
    const stuns = [];
    for (const x of conditions(c)) {
        if (x.kind === 'stun') { if (stat === 'defense') stuns.push(Number.isFinite(Number(x.defMod)) ? Number(x.defMod) : STUN_DEFENSE); continue; }
        if (x.kind === 'haste' || x.kind === 'dot' || x.kind === 'nodefense' || x.kind === 'bleedroll' || x.kind === 'state') { if (x.kind === 'state' && x.mods) m += stateMod(x, stat); continue; }
        if (statsOf(x).includes(stat) || (x.stat === 'all' && ALL_COVERS.includes(stat))) m += Number(x.mod) || 0;
    }
    if (stuns.length) m += Math.min(...stuns);
    for (const x of liveConditions(c)) m += stateMod({ mods: liveMods(c, x) }, stat);
    return m;
}

// ── user-defined conditions (rules.conditions) ─────────────────────────

/** The rules' conditions with a `while` formula that is true for `c` now (c.autoConditions, from buildCombatant). */
export function liveConditions(c) {
    const list = Array.isArray(c?.autoConditions) ? c.autoConditions : [];
    if (!list.length) return [];
    const v = formulaVars(c);
    return list.filter(x => x.while && (evalFormula(x.while, v) || 0) !== 0);
}
/** A live condition's modifiers for `c` right now (its formulas read with c's current values). */
function liveMods(c, x) {
    const v = formulaVars(c);
    return Object.fromEntries(Object.entries(x.mods || {}).map(([k, f]) => [k, Math.round(evalFormula(f, v) ?? 0)]));
}
/** Live conditions of `c` as text for the log / LLM: "wounded: -1 attack, -1 defense". */
export function liveConditionTexts(c) {
    return liveConditions(c).map(x => {
        const bits = [...Object.entries(liveMods(c, x)).filter(([, v]) => v).map(([k, v]) => `${signed(v)} ${k}`), x.noActions && "can't act", x.noDefense && "can't defend", x.stuck && "can't move"].filter(Boolean);
        return `${x.name}${bits.length ? `: ${bits.join(', ')}` : ''}`;
    });
}
/** A live condition that stops acting / defending / moving. */
const liveFlag = (c, flag) => liveConditions(c).some(x => x[flag]);

/** A condition of the rules by name (case ignored), or null. */
export const conditionDef = (st, name) => (st?.rules?.conditions || []).find(x => x.name.toLowerCase() === String(name || '').trim().toLowerCase()) || null;

/**
 * Put rules condition `name` on `t` (by `by`, from attack / ability `w`; `margin`: how much it won by). Its mods and recover
 * DC are worked out now: {X} = t's values, {T_X} = the one who put it on, {MARGIN}. Returns the condition or null.
 */
export function putCondition(st, by, t, name, { margin = 0, injury = 0 } = {}) {
    const def = conditionDef(st, name);
    if (!def) { log(st, `no condition "${name}" in the rules · nothing happens`); return null; }
    const vars = { ...pairVars(t, by), ...rollVars(st, by?.lastRoll), MARGIN: Number(margin) || 0, INJURY: Number(injury) || 0 };
    const mods = {};
    for (const [k, f] of Object.entries(def.mods || {})) { const v = Math.round(evalFormula(f, vars) ?? 0); if (v) mods[k] = v; }
    const recover = def.recover ? { stat: def.recover.stat, mod: String(Math.round(evalFormula(def.recover.mod, vars) ?? 0)), dc: def.recover.dc ? Math.round(evalFormula(def.recover.dc, vars) ?? 0) : null } : null;
    const x = addCondition(st, t, {
        name: def.name, kind: 'state', state: def.name.toLowerCase(), stat: '', mod: 0, mods,
        noActions: def.noActions || undefined, noDefense: def.noDefense || undefined, stuck: def.stuck || undefined,
        turns: def.turns || 1, permanent: def.turns === 0 && !recover ? true : undefined, recover: recover || undefined,
        source: def.stacks ? (by?.id || '') : `condition:${def.name.toLowerCase()}`,
    });
    if (def.turns === 0 && recover) x.untilRecovered = true;
    const bits = [...Object.entries(mods).map(([k, v]) => `${signed(v)} ${k}`), def.noActions && "can't act", def.noDefense && "can't defend", def.stuck && "can't move"].filter(Boolean);
    const how = recover ? `until a ${recover.stat} roll${recover.dc !== null ? ` (DC ${recover.dc})` : ''} at the end of its turn${def.turns ? `, at most ${def.turns} turn${def.turns === 1 ? '' : 's'}` : ''}` : def.turns ? `for ${def.turns} turn${def.turns === 1 ? '' : 's'}` : 'for the rest of the fight';
    log(st, `${t.id} is ${def.name}${bits.length ? ` (${bits.join(', ')})` : ''} ${how}${def.text ? ` · ${def.text}` : ''}`);
    return x;
}

const stateMod = (x, stat) => (Number(x.mods?.[stat]) || 0) + (ALL_COVERS.includes(stat) ? Number(x.mods?.all) || 0 : 0);
const statsOf = (x) => String(x.stat || '').split(',').map(s => s.trim());
/** Can `c` defend at all right now? (not when a condition says it can't, e.g. after an all-out attack) */
export const canDefend = (c) => !conditions(c).some(x => x.kind === 'nodefense' || x.noDefense) && !liveFlag(c, 'noDefense');

/** A roll of `stat` was made: conditions that last a number of uses count one down. */
export function useUp(st, c, stat) {
    if (!conditions(c).length) return;
    c.conditions = c.conditions.filter(x => {
        if (!(Number(x.uses) > 0) || !(statsOf(x).includes(stat) || x.stat === 'all')) return true;
        x.uses -= 1;
        if (x.uses > 0) return true;
        log(st, `${c.id}: ${x.name} used up`);
        return false;
    });
}

/** `c`'s turn starts: conditions that last "until its next turn" end. */
export function startOwnTurn(st, c) {
    if (!conditions(c).some(x => x.untilStart)) return;
    c.conditions = c.conditions.filter(x => {
        if (!x.untilStart) return true;
        log(st, `${c.id}: ${x.name} ends`);
        return false;
    });
}

export const effDr = (c, w = null) => Math.max(0, (Number(c.dr) || 0) + condMod(c, 'dr', w));
export const effMove = (c) => (conditions(c).some(x => x.stuck) || liveFlag(c, 'stuck') ? 0 : Math.max(0, (Number(c.move) || 0) + condMod(c, 'move')));

/** The side whose turn is running now. */
export const actingSide = (st) => (st.phase === 'player' ? 'player' : 'enemy');
/** Is `c` taking its turn right now? (turn order by initiative: the current turn's ids; else its side's turn) */
export const isActing = (st, c) => (Array.isArray(st.turnIds) ? st.turnIds.includes(c.id) : c.side === actingSide(st));

export function addCondition(st, c, cond) {
    c.conditions = conditions(c);
    const turns = Math.max(1, Math.round(Number(cond.turns) || 1));
    // the same named effect from the same source refreshes instead of stacking
    const same = c.conditions.findIndex(x => x.name === cond.name && x.source === cond.source);
    const clock = cond.clock ? st.combatants.find(x => x.id === cond.clock) : null;
    const entry = { name: String(cond.name || cond.kind), kind: cond.kind, stat: cond.stat || 'all', mod: Number(cond.mod) || 0, turns, source: cond.source || '', fresh: isActing(st, clock || c) };
    if (clock) entry.clock = clock.id;
    if (Number(cond.uses) > 0) entry.uses = Math.floor(Number(cond.uses));
    if (cond.untilStart) entry.untilStart = true;
    for (const k of ['defMod', 'recover', 'stuck', 'noActions', 'holder', 'mods', 'maintain', 'bleed', 'permanent', 'every', 'defenses', 'state', 'noDefense']) if (cond[k] !== undefined && cond[k] !== null) entry[k] = structuredClone(cond[k]);
    if (cond.amount) entry.amount = { n: Number(cond.amount.n) || 0, sides: Number(cond.amount.sides) || 6, add: Number(cond.amount.add) || 0 };
    if (same >= 0) c.conditions[same] = entry; else c.conditions.push(entry);
    return entry;
}

/**
 * Stun `t`: it loses its actions and gets the rules' stun.defense to its defenses. With the rules' stun.recover
 * (a stat to roll), the stun lasts until that roll is made at the end of one of its turns, else `turns` turns.
 */
export function stunTarget(st, t, turns, source, name = 'stunned') {
    const S = st.rules?.stun || {};
    const recover = S.recover && S.recover.stat ? { stat: S.recover.stat, mod: S.recover.mod || '' } : null;
    const defMod = Number.isFinite(Number(S.defense)) ? Number(S.defense) : STUN_DEFENSE;
    const x = addCondition(st, t, { name, kind: 'stun', stat: 'defense', mod: 0, defMod, turns: Math.max(1, Number(turns) || 1), source, recover });
    log(st, `${t.id} is ${name} ${recover ? `until it makes a ${recover.stat} roll at the end of its turn` : `for ${x.turns} turn${x.turns === 1 ? '' : 's'}`} (can't act${defMod ? `, ${signed(defMod)} to defenses` : ''})`);
    return x;
}

export function removeCondition(c, i) {
    if (!Array.isArray(c.conditions)) return null;
    return c.conditions.splice(i, 1)[0] || null;
}

const amountText = (a) => (a ? (a.n > 0 ? `${a.n}d${a.sides}${a.add ? signed(a.add) : ''}` : `${a.add}`) : '?');

export function conditionText(x) {
    if (x.kind === 'stun' && !x.recover?.stat) return `${x.name || 'stunned'} (${x.turns})`;
    if (x.kind === 'haste') return `${x.name}: +${x.mod} action${x.mod === 1 ? '' : 's'} (${x.turns})`;
    if (x.kind === 'dot') return `${x.name}: ${amountText(x.amount)} a turn (${x.turns})`;
    if (x.kind === 'nodefense') return `${x.name}: no defense${x.untilStart ? ' (until its turn)' : ` (${x.turns})`}`;
    if (x.kind === 'stun' && x.recover?.stat) return `${x.name} (until a ${x.recover.stat} roll)`;
    if (x.kind === 'bleedroll') return `${x.name} (a ${x.bleed?.stat || 'roll'} every ${Number(x.every) > 1 ? `${x.every} turns` : 'turn'})`;
    if (x.kind === 'state') {
        const bits = [...Object.entries(x.mods || {}).map(([k, v]) => `${signed(v)} ${k}`), x.stuck && "can't move away", x.noActions && "can't act", x.noDefense && "can't defend"].filter(Boolean);
        return `${x.name}${x.holder ? ` by ${x.holder}` : ''}${bits.length ? `: ${bits.join(', ')}` : ''}${x.permanent ? ' (lasting)' : ''}`;
    }
    if (Number(x.defenses) > 0) return `${x.name}: ${x.defenses} extra defense${x.defenses === 1 ? '' : 's'}`;
    return `${x.name} ${signed(x.mod)} ${x.stat} (${x.turns})`;
}

/**
 * Count down conditions for the side whose turn just ended (or the combatants `ids` whose turn it was).
 * Damage over time (poisoned, bleeding…) hits first: onDot(c, damage, condition) applies it.
 */
export function tickConditions(st, side, ids = null, onDot = null, maintainPays = null) {
    const ended = (id) => { const o = st.combatants.find(y => y.id === id); return ids ? ids.includes(id) : o?.side === side; };
    for (const c of st.combatants) {
        if (!conditions(c).length) continue;
        const own = ended(c.id);
        // conditions on a clock count down with that combatant's turns; the rest with their owner's
        const ticks = (x) => (x.clock ? ended(x.clock) : own) && !x.untilStart;
        if (!c.conditions.some(ticks)) continue;
        for (const x of c.conditions.filter(y => y.kind === 'dot' && !y.fresh && ticks(y))) {
            if (!['ok', 'down'].includes(c.status)) break;
            const a = x.amount || { n: 0, sides: 6, add: 1 };
            const dice = rollDice(a.n, a.sides);
            const dmg = Math.max(0, sum(dice) + (Number(a.add) || 0));
            const before = c.hp;
            c.hp -= dmg;
            log(st, `${c.id} ${x.name}: ${dice.length ? `${dice.join(' + ')}${a.add ? ` ${signed(a.add)}` : ''} = ` : ''}${dmg} damage · ${c.id} HP ${c.hp}/${c.maxHp}`);
            onDot?.(c, before, x);
        }
        // bleeding from wounds (rules.bleeding): a roll every few turns, lost HP on a failure
        for (const x of c.conditions.filter(y => y.kind === 'bleedroll' && ticks(y))) {
            if (!['ok', 'down'].includes(c.status)) break;
            if (x.fresh) continue;
            x.count = (Number(x.count) || 0) + 1;
            if (x.count % Math.max(1, Number(x.every) || 1)) continue;
            const b = x.bleed || {};
            const r = check(st, (b.stat ? attrRoll(st, c, b.stat) : 10) + (Number(b.mod) || 0));
            const lose = r.success ? 0 : Math.max(0, Math.round(evalFormula(r.crit === 'failure' ? (b.critDamage || b.damage) : b.damage, formulaVars(c)) ?? 1));
            const before = c.hp;
            c.hp -= lose;
            const stop = r.crit === 'success' || (r.success && b.stopMargin !== '' && b.stopMargin !== undefined && r.margin >= Number(b.stopMargin));
            log(st, `${c.id} ${x.name}: ${b.stat || 'roll'} ${describeRoll(r)}${lose ? ` · loses ${lose} HP · HP ${c.hp}/${c.maxHp}` : ''}${stop ? ' · the bleeding stops' : ''}`);
            if (stop) x.turns = 0, x.stopped = true;
            if (lose) onDot?.(c, before, x);
        }
        c.conditions = c.conditions.filter(x => {
            if (x.stopped) return false;
            if (!ticks(x)) return true;
            if (x.fresh) { x.fresh = false; return true; }
            if (x.permanent || x.kind === 'bleedroll' || (x.kind === 'state' && x.holder)) return true;
            // a rules condition shaken off by a roll (conditions[].recover), against its DC when it has one
            if (x.kind === 'state' && x.recover?.stat) {
                const mod = Number(x.recover.mod) || 0;
                const over = packOf(st).test !== 'under';
                const dc = x.recover.dc;
                const r = check(st, attrRoll(st, c, x.recover.stat) + mod + condMod(c, 'resist') + (dc !== null && !over ? dc : 0), dc !== null && over ? { dc, vs: 'DC' } : {});
                log(st, `${c.id} tries to shake off ${x.name}: ${attrName(c, x.recover.stat, packOf(st))}${mod ? ` ${signed(mod)}` : ''} ${describeRoll(r)}${r.success ? ` · no longer ${x.name}` : ` · still ${x.name}`}`);
                if (r.success) return false;
                if (x.untilRecovered) return true;
            }
            // a stun that ends on a roll (rules.stun.recover)
            if (x.kind === 'stun' && x.recover?.stat) {
                const mod = Math.round(evalFormula(x.recover.mod, formulaVars(c)) ?? 0);
                const r = check(st, attrRoll(st, c, x.recover.stat) + mod);
                log(st, `${c.id} tries to shake off the stun: ${attrName(c, x.recover.stat, packOf(st))}${mod ? ` ${signed(mod)}` : ''} ${describeRoll(r)}${r.success ? ' · no longer stunned' : ' · still stunned'}`);
                return !r.success;
            }
            x.turns -= 1;
            if (x.turns > 0) return true;
            // kept up by paying its maintenance (ability maintain): the caster pays again and it lasts another round
            if (x.maintain && maintainPays?.(c, x)) return true;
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
    const k = String(key).toLowerCase().trim();
    const role = roleOf(key) || (c.stats && k in c.stats ? k : ''); // the pack's own roles too
    if (role && Number.isFinite(Number(c.stats?.[role]))) return Number(c.stats[role]);
    const lower = String(key).toLowerCase();
    let hit = Object.keys(a).find(k => k.toLowerCase() === lower);
    if (!hit && role && statNames()[role]) hit = Object.keys(a).find(x => statNames()[role].some(n => n.toLowerCase() === x.toLowerCase()));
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
    const r = check(st, attrRoll(st, t, w.resist) + condMod(t, 'resist'), { extra: condMod(t, 'dice', w) });
    const won = r.success && r.margin >= margin;
    log(st, `${t.id} resists with ${attrName(t, w.resist, packOf(st))}: ${describeRoll(r)} → ${won ? 'resisted' : 'fails to resist'}`);
    return won;
}

// ── effects ────────────────────────────────────────────────────────────

/** Upkeep of an ability's lasting effect (ability maintain): { cost, every, resource, caster, duration } or null. */
const maintained = (a, w) => (w?.maintain ? { ...w.maintain, caster: a.id, duration: w.duration || 3 } : null);

function rollAmount(w) {
    const a = w.amount || (w.damage ? { n: w.damage.n, sides: w.damage.sides, add: w.damage.add } : null);
    if (!a) return null;
    const sides = Number(a.sides) || 6;
    const dice = rollDice(a.n, sides);
    return { dice, total: Math.max(0, sum(dice) + (Number(a.add) || 0)), text: Number(a.n) > 0 ? `${a.n}d${sides}${a.add ? signed(a.add) : ''}` : `${Number(a.add) || 0}` };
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
            const math = r.dice.length ? `${r.text} = ${r.dice.join(' + ')}${r.total !== sum(r.dice) ? ` → ${r.total}` : ''}` : `${r.total}`; // a flat amount has no dice to show
            log(st, `${a.id} ${w.name} → ${t.id}: ${math} · ${fx === 'heal' ? 'HP' : 'FP'} ${before} → ${t[key]}${max > 0 ? `/${max}` : ''}`);
            if (fx === 'heal') revive?.(t);
            return true;
        }
        case 'buff': case 'debuff': {
            const mod = Number(w.mod) || (fx === 'buff' ? 2 : -2);
            const x = addCondition(st, t, { name: w.name, kind: fx, stat: w.stat || 'all', mod, turns: w.duration || 3, source: a.id, maintain: maintained(a, w) });
            log(st, `${t.id} is under ${w.name}: ${signed(x.mod)} ${x.stat} for ${x.turns} turn${x.turns === 1 ? '' : 's'}${x.maintain ? ` (kept up while ${a.id} pays ${x.maintain.cost})` : ''}`);
            return true;
        }
        case 'stun': {
            stunTarget(st, t, w.duration || 1, a.id);
            return true;
        }
        case 'haste': {
            const mod = Math.max(1, Number(w.mod) || 1);
            const x = addCondition(st, t, { name: w.name, kind: 'haste', stat: 'all', mod, turns: w.duration || 3, source: a.id, maintain: maintained(a, w) });
            log(st, `${t.id} is under ${w.name}: +${mod} action${mod === 1 ? '' : 's'} a turn for ${x.turns} turn${x.turns === 1 ? '' : 's'}`);
            return true;
        }
        case 'poison': case 'bleed': {
            const amount = w.amount || (w.damage ? { n: w.damage.n, sides: w.damage.sides, add: w.damage.add } : { n: 0, sides: 6, add: 1 });
            const name = fx === 'poison' ? 'poisoned' : 'bleeding';
            const x = addCondition(st, t, { name, kind: 'dot', stat: 'all', mod: 0, turns: w.duration || 3, source: a.id, amount });
            log(st, `${t.id} is ${name} by ${w.name}: ${amountText(x.amount)} damage at the end of each of its turns for ${x.turns} turn${x.turns === 1 ? '' : 's'}`);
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

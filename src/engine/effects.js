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
import { macroParts, attackKeywords } from './homebrew.js';
import { evalFormula, formulaVars, pairVars } from '../core/formula.js';
import { postureMod } from './posture.js';
import { runTriggers } from './triggers.js';

export const FX = ['damage', 'heal', 'fp', 'buff', 'debuff', 'stun', 'disarm', 'haste', 'poison', 'bleed', 'none'];
export const STATS = ['attack', 'defense', 'damage', 'skill', 'resist', 'dr', 'move', 'dice', 'dice_attack', 'dice_defense', 'dice_resist', 'dice_skill', 'attacked', 'dice_attacked', 'all'];
/** The kinds of roll a dice_<kind> modifier can name (plain `dice` counts for every roll). */
export const DICE_KINDS = ['attack', 'defense', 'resist', 'skill'];
/** Stats that 'all' covers (DR and Move are only changed when named). */
const ALL_COVERS = ['attack', 'defense', 'skill', 'resist'];
export const STUN_DEFENSE = -2;

/** What a hit does. An ability whose own effect is none but that has damage effects (deals) does damage. */
export const fxOf = (w) => (w?.ability ? (FX.includes(w.fx) && !(w.fx === 'none' && w.hb?.deals?.length) ? w.fx : 'damage') : 'damage');
export const aimOf = (w) => (w?.ability && ['enemy', 'ally', 'self', 'any'].includes(w.aim) ? w.aim : (['heal', 'fp', 'buff', 'haste'].includes(fxOf(w)) ? 'ally' : 'enemy'));
/** Can the target defend (dodge / parry / block) against it? Not when it hits direct (an ability's old 'utility' too). */
export const defendable = (w) => w?.hits !== 'direct' && (!w?.ability || w.use !== 'utility');

// ── conditions ─────────────────────────────────────────────────────────

export const conditions = (c) => (Array.isArray(c?.conditions) ? c.conditions : []);
export const isStunned = (c) => conditions(c).some(x => x.kind === 'stun' || x.noActions) || liveFlag(c, 'noActions');

/** Total modifier from conditions for one stat, plus always-on home-brew macro modifiers (mods). */
export function condMod(c, stat, w = null) {
    return condParts(c, stat, w).reduce((n, x) => n + x.n, 0);
}

/**
 * condMod as named parts ([{ label, n }], zeros left out): every modifier that counts, by where it comes from (its
 * conditions, stun, live conditions, posture, effects, situations, fatigue). The roll's shown math lists them.
 */
export function condParts(c, stat, w = null) {
    const out = [...macroParts(c, stat, w)];
    const add = (label, n) => { n = Number(n) || 0; if (n) out.push({ label, n }); };
    // being stunned is one state, however many sources stunned it: its defense modifier counts once (the worst one)
    const stuns = [];
    for (const x of conditions(c)) {
        if (x.kind === 'stun') { if (stat === 'defense') stuns.push(Number.isFinite(Number(x.defMod)) ? Number(x.defMod) : STUN_DEFENSE); continue; }
        if (x.kind === 'haste' || x.kind === 'dot' || x.kind === 'nodefense' || x.kind === 'bleedroll' || x.kind === 'state') { if (x.kind === 'state' && x.mods) add(x.name, stateMod(x, stat)); continue; }
        if (statsOf(x).includes(stat) || (x.stat === 'all' && ALL_COVERS.includes(stat))) add(String(x.name || x.kind || 'condition').replace(/ \(.*\)$/, ''), x.mod);
    }
    if (stuns.length) add('stunned', Math.min(...stuns));
    for (const x of liveConditions(c)) add(x.name, stateMod({ mods: liveMods(c, x) }, stat));
    add(c?.posture?.name ? String(c.posture.name).toLowerCase() : 'posture', postureMod(c, stat, w)); // rules.postures: the posture it is in
    return out;
}

/**
 * Bonus (+) or penalty (−) dice on a roll of `kind` ('attack' | 'defense' | 'resist' | 'skill'): every `dice` modifier
 * plus the `dice_<kind>` ones. On an attack, `attackedBy` is the target: its `dice_attacked` modifiers count too.
 */
export function diceMod(c, kind, w = null, attackedBy = null) {
    let n = condMod(c, 'dice', w) + (kind ? condMod(c, `dice_${kind}`, w) : 0);
    if (attackedBy && attackedBy !== c) n += condMod(attackedBy, 'dice_attacked', w);
    return n;
}

/**
 * A mixed pool's per-kind parts for `c` rolling with `w` (pack dice.kinds): kinds = a modifier per die kind from
 * mods `pool_<kind>` (conditions, macros: { "pool_boost": "1", "pool_setback": "1" }), vars = c's formula variables
 * plus the row's own (w.poolVars: { SKILL: 2 }) plus mods `var_<name>` for the pack's dice.vars ({ "var_upgrade": "1" }
 * adds 1 to {UPGRADE}), pool = the row's counts given outright (w.pool: { ability: 2 }). `yards`: how far the target is
 * (rules.rangeMods with `to: "pool_<kind>"` / `"var_<name>"` add there). Spread into check()'s options. {} for packs
 * without kinds or dice vars.
 */
export function poolOpts(st, c, w = null, yards = null) {
    const P = packOf(st);
    const K = P?.dice?.kinds;
    const V = Array.isArray(P?.dice?.vars) ? P.dice.vars : [];
    if ((!K && !V.length) || !c) return {};
    const range = (key) => (yards > 0 ? rangeTo(st, w, yards, key) : 0);
    const kinds = {};
    for (const k of Object.keys(K || {})) { const n = condMod(c, `pool_${k}`, w) + range(`pool_${k}`); if (n) kinds[k] = n; }
    const vars = { ...formulaVars(c), ...(w?.poolVars || {}) };
    for (const name of V) {
        const key = String(name).toUpperCase();
        const n = condMod(c, `var_${key.toLowerCase()}`, w) + range(`var_${key.toLowerCase()}`);
        if (n) vars[key] = (Number(vars[key]) || 0) + n;
    }
    return { kinds, vars, pool: w?.pool || {} };
}

/** rules.rangeMods entries with `to` (a pool kind or dice variable): what they add to `key` at `yards`. */
export function rangeTo(st, w, yards, key) {
    let m = 0;
    for (const r of st.rules?.rangeMods || []) {
        if (r.to !== key) continue;
        if (r.match.length ? !r.match.some(k => attackKeywords(w).includes(` ${k} `)) : !w?.ranged) continue;
        if (r.table.length) { const row = r.table.find(x => yards <= x.upTo) || r.table[r.table.length - 1]; m += row.mod; }
        if (r.mod) m += Math.round(evalFormula(r.mod, { YARDS: yards }) ?? 0);
    }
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
    return liveConditions(c).map(x => liveText(c, x));
}
function liveText(c, x) {
    const bits = [...Object.entries(liveMods(c, x)).filter(([, v]) => v).map(([k, v]) => `${signed(v)} ${k}`), x.noActions && "can't act", x.noDefense && "can't defend", x.stuck && "can't move"].filter(Boolean);
    return `${x.name}${bits.length ? `: ${bits.join(', ')}` : ''}`;
}

/**
 * Log the rules conditions that are on by themselves (while) and came on or went off since the last look:
 * "bo is now Reeling: -2 attack" / "bo is no longer Reeling". silent: only remember what is on (the fight's start).
 */
export function noteLiveConditions(st, silent = false) {
    endFixations(st);
    for (const c of st?.combatants || []) {
        if (!Array.isArray(c.autoConditions) || !c.autoConditions.length) continue;
        const live = liveConditions(c);
        const now = live.map(x => x.name);
        const was = Array.isArray(c.liveOn) ? c.liveOn : [];
        if (!silent && ['ok', 'down'].includes(c.status)) {
            for (const x of live.filter(y => !was.includes(y.name))) log(st, `${c.id} is now ${liveText(c, x)}`);
            for (const n of was.filter(y => !now.includes(y))) log(st, `${c.id} is no longer ${n}`);
        }
        c.liveOn = now;
    }
}
/** Conditions[].until: a condition fixed on a target ends once that target is down ('down') or dead ('dead'). */
export function endFixations(st) {
    for (const c of st?.combatants || []) {
        const gone = conditions(c).filter(x => x.until && x.target && (() => {
            const t = (st.combatants || []).find(o => o.id === x.target);
            if (!t) return true;
            return x.until === 'dead' ? ['dead', 'fled'].includes(t.status) : t.status !== 'ok';
        })());
        if (!gone.length) continue;
        c.conditions = conditions(c).filter(x => !gone.includes(x));
        for (const x of gone) log(st, `${c.id} is no longer ${x.name} (${x.target} is ${(st.combatants.find(o => o.id === x.target)?.status) || 'gone'})`);
    }
}
/** The condition `c` is fixed on a target with (conditions[].fixed), while that target is still there: or null. */
export function fixation(st, c) {
    return bearings(st, c).find(x => !x.behavior || x.behavior === 'attack') || null;
}
/** Every fixed condition of `c` whose target is still there (attack / flee / spare). */
export function bearings(st, c) {
    return conditions(c).filter(x => x.fixed && x.target && (st.combatants || []).some(o => o.id === x.target && !['dead', 'fled'].includes(o.status)));
}
/** Does condition name `name` match one of `patterns` (names, case ignored; "Name*" = every name starting so)? */
export function nameMatches(patterns, name) {
    const n = String(name || '').toLowerCase();
    return (patterns || []).some(p => { const q = String(p || '').trim().toLowerCase(); return q.endsWith('*') ? n.startsWith(q.slice(0, -1).trim()) : q === n; });
}

/** A live condition that stops acting / defending / moving. */
const liveFlag = (c, flag) => liveConditions(c).some(x => x[flag]);

/** A condition of the rules by name (case ignored), or null. */
export const conditionDef = (st, name) => (st?.rules?.conditions || []).find(x => x.name.toLowerCase() === String(name || '').trim().toLowerCase()) || null;

/**
 * Put rules condition `name` on `t` (by `by`, from attack / ability `w`; `margin`: how much it won by). Its mods and recover
 * DC are worked out now: {X} = t's values, {T_X} = the one who put it on, {MARGIN}. Returns the condition or null.
 */
export function putCondition(st, by, t, name, { margin = 0, injury = 0, source = '', target = null } = {}) {
    const def = conditionDef(st, name);
    if (!def) { log(st, `no condition "${name}" in the rules · nothing happens`); return null; }
    // effects with immuneConditions (an undead's "can't bleed"): it never gets it
    if (nameMatches(t?.homebrew?.immuneConditions, def.name)) { log(st, `${t.id} is immune to ${def.name}`); return null; }
    // fixed on a target already (berserk on the first one that bled): it stays on that one
    // fixed on the one who put it on (taunted by, charmed by, afraid of)
    if (def.fixed && !target && def.fixedOn === 'source' && by && by !== t) target = by;
    if (def.fixed && target) { const had = conditions(t).find(x => x.name === def.name && x.fixed && x.target); if (had) return had; }
    const vars = { ...pairVars(t, by), ...rollVars(st, by?.lastRoll), MARGIN: Number(margin) || 0, INJURY: Number(injury) || 0 };
    // triggers 'condition': it is about to be put on (cancel: it isn't; `only` names conditions)
    if (runTriggers(st, 'condition', { subject: t, other: by, name: def.name, vars: { ...vars } }).cancel) { log(st, `${t.id} is not ${def.name}`); return null; }
    // conditions[].resist: a roll as it is put on; made, and it isn't put on (whatever else the hit did still happens)
    if (def.resist) {
        const R = rollOf(def.resist, vars);
        const r = conditionRoll(st, t, R);
        log(st, `${t.id} resists ${def.name}: ${attrName(t, R.stat, packOf(st))}${R.mod ? ` ${signed(R.mod)}` : ''} ${describeRoll(r)} → ${r.success ? `not ${def.name}` : `fails, ${def.name}`}`);
        if (r.success) return null;
    }
    const mods = {};
    for (const [k, f] of Object.entries(def.mods || {})) { const v = perTurnValue(f, vars).n; if (v) mods[k] = v; } // dice are rolled now ("1d6" armor)
    const recover = def.recover ? rollOf(def.recover, vars) : null;
    const x = addCondition(st, t, {
        name: def.name, kind: 'state', state: def.name.toLowerCase(), stat: '', mod: 0, mods,
        noActions: def.noActions || undefined, noDefense: def.noDefense || undefined, stuck: def.stuck || undefined,
        turns: def.turns || 1, permanent: def.turns === 0 && !recover ? true : undefined, recover: recover || undefined,
        source: def.stacks ? (source || by?.id || '') : `condition:${def.name.toLowerCase()}`,
        perTurn: def.perTurn || undefined, by: def.perTurn && by ? by.id : undefined,
    });
    if (def.turns === 0 && recover) x.untilRecovered = true;
    if (def.form) x.form = structuredClone(def.form);
    if (def.endOnDamage) x.endOnDamage = true;
    if (def.until) x.until = def.until;
    if (def.fixed) { x.fixed = true; if (def.behavior && def.behavior !== 'attack') x.behavior = def.behavior; }
    if (def.confused) x.confused = true;
    if (def.absorb) { const n = Math.max(0, Math.round(perTurnValue(def.absorb, vars).n)); if (n) x.absorb = n; }
    if (target) x.target = target.id || target;
    if (def.on?.length) x.on = structuredClone(def.on); // its triggers, while it lasts
    // kept up by the one who put it on: one at a time (an older one it keeps up ends)
    if (def.concentration && by) {
        for (const o of st.combatants) for (const y of conditions(o).filter(z => z !== x && z.keptBy === by.id)) { o.conditions = conditions(o).filter(z => z !== y); log(st, `${o.id} is no longer ${y.name} (${by.id} keeps up ${def.name} now)`); }
        x.keptBy = by.id;
    }
    const bits = [...Object.entries(mods).map(([k, v]) => `${signed(v)} ${k}`), def.noActions && "can't act", def.noDefense && "can't defend", def.stuck && "can't move"].filter(Boolean);
    const how = recover ? `until a ${recover.stat} roll${recover.dc !== null ? ` (DC ${recover.dc})` : ''} at the end of its turn${def.turns ? `, at most ${def.turns} turn${def.turns === 1 ? '' : 's'}` : ''}` : def.turns ? `for ${def.turns} turn${def.turns === 1 ? '' : 's'}` : 'for the rest of the fight';
    const per = def.perTurn ? ` · each turn: ${perTurnText(def.perTurn)}` : '';
    log(st, `${t.id} is ${def.name}${bits.length ? ` (${bits.join(', ')})` : ''} ${how}${per}${def.text ? ` · ${def.text}` : ''}`);
    return x;
}

/** A condition roll's mod and DC worked out now: { stat, mod: number, dc: number | null }. */
const rollOf = (R, vars) => ({ stat: R.stat, mod: Math.round(evalFormula(R.mod, vars) ?? 0), dc: R.dc ? Math.round(evalFormula(R.dc, vars) ?? 0) : null });

/**
 * A condition roll (conditions[].recover / resist) by `c`: its stat + mod + resist modifiers, against the DC when
 * there is one (roll-under systems: the DC is a modifier). Resist dice count.
 */
function conditionRoll(st, c, R) {
    const over = packOf(st).test !== 'under';
    const dc = R.dc === null || R.dc === undefined || R.dc === '' ? null : Number(R.dc);
    const parts = [{ label: attrName(c, R.stat, packOf(st)), n: attrRoll(st, c, R.stat) }, { label: 'mod', n: Number(R.mod) || 0 }, ...condParts(c, 'resist'), { label: 'DC', n: dc !== null && !over ? dc : 0 }].filter(x => x.n);
    const value = parts.reduce((n, x) => n + x.n, 0);
    return check(st, value, { ...(dc !== null && over ? { dc, vs: 'DC' } : {}), extra: diceMod(c, 'resist'), parts });
}

/** "hp +2, fp -1" (formulas as written). */
const perTurnText = (per) => Object.entries(per).map(([k, f]) => `${k} ${/^[-+]/.test(String(f).trim()) ? '' : '+'}${f}`).join(', ');

/** Dice written in a per-turn formula ("1d6 + 1") rolled, the rest read as a formula. */
/** A formula that may hold dice ("2d8 + 4", "-1d6"): the dice are rolled. { n, rolls }. */
export function diceFormula(f, vars) { return perTurnValue(f, vars); }

function perTurnValue(f, vars) {
    const rolls = [];
    const src = String(f).replace(/\b(\d+)d(\d+)\b/gi, (_, n, s) => { const d = rollDice(Number(n), Number(s)); rolls.push(...d); return `(${sum(d)})`; });
    return { n: Math.round(evalFormula(src, vars) ?? 0), rolls };
}

/**
 * conditions[].perTurn at the end of its owner's turn: each resource gains (+) or loses (−) what its formula gives.
 * hp is capped at the maximum when gaining; fp / any other name is the resource of that name. onHp(c, before, x) runs after an HP change.
 */
function applyPerTurn(st, c, x, onHp) {
    const by = x.by ? st.combatants.find(y => y.id === x.by) : null;
    const vars = { ...pairVars(c, by), MARGIN: 0, INJURY: 0 };
    for (const [k, f] of Object.entries(x.perTurn || {})) {
        if (!['ok', 'down'].includes(c.status)) return;
        const { n, rolls } = perTurnValue(f, vars);
        if (!n) continue;
        const how = rolls.length ? ` (${rolls.join(' + ')})` : '';
        const key = k.toLowerCase();
        if (key === 'hp') {
            const before = c.hp;
            c.hp = n > 0 ? Math.max(c.hp, Math.min(c.maxHp > 0 ? c.maxHp : c.hp + n, c.hp + n)) : c.hp + n;
            if (c.hp === before) continue;
            log(st, `${c.id} ${x.name}: ${n > 0 ? `regains ${c.hp - before}` : `loses ${before - c.hp}`} HP${how} · HP ${c.hp}/${c.maxHp}`);
            onHp?.(c, before, x);
            continue;
        }
        // the first resource (fp / its own name) or another one by name
        const first = key === 'fp' || key === String(c.fpName || '').toLowerCase();
        const pl = first ? null : (c.pools || []).find(p => p.name.toLowerCase() === key);
        if (!first && !pl) continue;
        const cur = first ? Number(c.fp) || 0 : pl.cur;
        const max = first ? Number(c.maxFp) || 0 : pl.max;
        const next = n > 0 ? Math.max(cur, Math.min(max > 0 ? max : cur + n, cur + n)) : Math.max(0, cur + n);
        if (next === cur) continue;
        if (first) c.fp = next; else pl.cur = next;
        log(st, `${c.id} ${x.name}: ${next > cur ? `regains ${next - cur}` : `loses ${cur - next}`} ${first ? c.fpName || 'FP' : pl.name}${how} · ${next}/${max}`);
    }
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
    for (const k of ['defMod', 'recover', 'stuck', 'noActions', 'holder', 'mods', 'maintain', 'bleed', 'permanent', 'every', 'defenses', 'state', 'noDefense', 'perTurn', 'by']) if (cond[k] !== undefined && cond[k] !== null) entry[k] = structuredClone(cond[k]);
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

/**
 * End conditions on `t` by name (case ignored): `patterns` are names, and a name ending in "*" matches every name
 * starting so ("Bleeding*": Bleeding 1, Bleeding 2…). `max` > 0: at most that many (the worst first: the latest put
 * on). `keep(x)` false leaves one alone. Returns what ended (logged).
 */
export function endConditions(st, t, patterns, { max = 0, keep = null, why = '' } = {}) {
    const P = (Array.isArray(patterns) ? patterns : [patterns]).map(p => String(p || '').trim().toLowerCase()).filter(Boolean);
    if (!P.length || !t) return [];
    const hit = (name) => P.some(p => (p.endsWith('*') ? name.startsWith(p.slice(0, -1).trim()) : name === p));
    let gone = conditions(t).filter(x => hit(String(x.name || '').toLowerCase()) && (!keep || !keep(x)));
    if (max > 0) gone = gone.slice(-max);
    if (!gone.length) return [];
    t.conditions = conditions(t).filter(x => !gone.includes(x));
    const names = [...new Set(gone.map(x => x.name))];
    log(st, `${t.id} is no longer ${names.join(', ')}${why ? ` (${why})` : ''}`);
    return gone;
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
        return `${x.name}${x.holder ? ` by ${x.holder}` : ''}${x.fixed && x.target ? (x.behavior === 'flee' ? ` (must get away from ${x.target})` : x.behavior === 'spare' ? ` (won't harm ${x.target})` : ` (must attack or move toward ${x.target})`) : x.target ? ` (on ${x.target})` : ''}${x.confused ? ' (attacks at random)' : ''}${Number(x.absorb) > 0 ? ` (absorbs ${x.absorb} more)` : ''}${bits.length ? `: ${bits.join(', ')}` : ''}${x.permanent ? ' (lasting)' : ''}`;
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
        // rules conditions on by themselves (while) that heal or hurt every turn
        if (ended(c.id)) for (const x of liveConditions(c).filter(y => y.perTurn)) applyPerTurn(st, c, x, onDot);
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
        // rules conditions that heal or hurt every turn (conditions[].perTurn)
        for (const x of c.conditions.filter(y => y.kind === 'state' && y.perTurn && !y.fresh && ticks(y))) applyPerTurn(st, c, x, onDot);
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
                const r = conditionRoll(st, c, x.recover);
                log(st, `${c.id} tries to shake off ${x.name}: ${attrName(c, x.recover.stat, packOf(st))}${mod ? ` ${signed(mod)}` : ''} ${describeRoll(r)}${r.success ? ` · no longer ${x.name}` : ` · still ${x.name}`}`);
                if (r.success) return false;
                if (x.untilRecovered) return true;
            }
            // a stun that ends on a roll (rules.stun.recover)
            if (x.kind === 'stun' && x.recover?.stat) {
                const mod = Math.round(evalFormula(x.recover.mod, formulaVars(c)) ?? 0);
                const r = check(st, attrRoll(st, c, x.recover.stat) + mod, { extra: diceMod(c, 'resist') });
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
    dropOrphans(st);
}

/** What an ability did along with a concentration condition (keptWith) ends when that condition is gone. */
export function dropOrphans(st) {
    for (const c of st.combatants || []) {
        const list = conditions(c);
        const gone = list.filter(x => x.keptWith && !list.some(y => y !== x && y.name === x.keptWith && y.keptBy === x.keptBy));
        if (!gone.length) continue;
        c.conditions = list.filter(x => !gone.includes(x));
        log(st, `${c.id} is no longer ${[...new Set(gone.map(x => x.name))].join(', ')} (${gone[0].keptWith} ended)`);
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
    // a skill found by name is already the number rolled with: the pack's statMod is for attributes only
    if (isSkillKey(c, key)) return attrValue(c, key);
    return statMod(st, attrValue(c, key), key);
}
/** `key` names none of `c`'s attributes or roles, but one of its skills. */
function isSkillKey(c, key) {
    const k = String(key).toLowerCase().trim();
    if (roleOf(key) || (c.stats && k in c.stats)) return false;
    if (Object.keys(c.attrs || {}).some(x => x.toLowerCase() === k)) return false;
    return (c.skills || []).some(s => s.name.toLowerCase() === k);
}

/**
 * Opposed roll: the caster already succeeded by `margin`; the target resists with its attribute.
 * Returns true when the target resists (succeeds by at least the caster's margin).
 */
export function resists(st, caster, t, w, margin) {
    if (!w.resist || t.id === caster.id || t.side === caster.side) return false;
    const rp = [{ label: attrName(t, w.resist, packOf(st)), n: attrRoll(st, t, w.resist) }, ...condParts(t, 'resist')].filter(x => x.n);
    const r = check(st, rp.reduce((n, x) => n + x.n, 0), { extra: diceMod(t, 'resist', w), parts: rp });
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
            // a rules condition it puts on is its effect (hitConditions logs it); else the narration decides
            if (w.hb?.condition?.length || w.hb?.ends?.length) log(st, `${a.id} ${w.name} → ${t.id} works${w.effect ? `: ${w.effect}` : ''}`);
            else log(st, `${a.id} ${w.name} → ${t.id} works${w.effect ? `: ${w.effect}` : ''} · no automatic effect, the narration (or you) decides what happens`);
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
    // its parries: the ones from its item (the sheet's `item`), else named after it
    const defs = t.defenses.filter(d => (w.item && d.item ? d.item === w.item : /parry|block/i.test(d.name) && key.some(k => d.name.toLowerCase().includes(k))));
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

/**
 * `t` took damage (`injury` > 0): conditions on it that end on damage end, and what it keeps up by concentration needs
 * the rules' concentration roll ({DAMAGE} = the injury); failed, every one ends.
 */
export function onDamaged(st, t, injury) {
    if (!(injury > 0) || !t) return;
    const gone = conditions(t).filter(x => x.endOnDamage);
    if (gone.length) { t.conditions = conditions(t).filter(x => !gone.includes(x)); log(st, `${t.id} is no longer ${gone.map(x => x.name).join(', ')} (hurt)`); }
    const C = st.rules?.concentration;
    const kept = st.combatants.flatMap(o => conditions(o).filter(x => x.keptBy === t.id).map(x => [o, x]));
    if (!C || !kept.length) return;
    const vars = { ...formulaVars(t), DAMAGE: injury };
    const R = rollOf(C, vars);
    const r = conditionRoll(st, t, R);
    log(st, `${t.id} keeps up ${[...new Set(kept.map(([, x]) => x.name))].join(', ')}? ${attrName(t, R.stat, packOf(st))}${R.mod ? ` ${signed(R.mod)}` : ''} ${describeRoll(r)}`);
    if (r.success) return;
    for (const [o, x] of kept) { o.conditions = conditions(o).filter(z => z !== x); log(st, `${o.id} is no longer ${x.name}`); }
}

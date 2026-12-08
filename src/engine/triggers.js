/**
 * Triggers: home-brew callbacks and reactions at the decision points of a fight. Everything they do comes from rule
 * data; the engine only offers the points (stages) and the things an effect can change.
 *
 * Where they come from:
 *   rules.hooks          for everyone (rule-wide home-brew: "a defense that wins also strikes back")
 *   rules.reactions.list for everyone, as reactions
 *   a macro's `on`       for the character the macro is on (trait, item or ability: "Shield", "Counter")
 *   a condition's `on`   for whoever has that condition right now
 *
 * A trigger: { name, at, who, only, if, reaction, cost, pay, perTurn, perFight, roll, effect, text }
 *   at        the stage (STAGES)
 *   who       whose event it answers: 'self' (default: the one it happens to) · 'other' (the other one in it: the attacker
 *             of a hit, the target of an attack) · 'ally' · 'enemy' (of the one it happens to) · 'any'
 *   only      keywords the attack / ability must have (homebrew `only`); for 'condition': condition names
 *   unless    condition names: not while its owner has one of them
 *   if        formula: only when it is not 0 (the stage's variables: {MARGIN}, {DAMAGE}, {INJURY}, {ROLL}, {S_…} …)
 *   reaction  true: a reaction. Only at stages listed in rules.reactions.stages (none by default), never while
 *             stunned or down, and it pays `cost` (an economy cost: "1 reaction")
 *   cost      economy cost (a reaction's or any trigger's): it needs to be payable, then it is paid
 *   pay       { <resource>: formula }: resources spent (slots, strain, Fate points…); it needs them
 *   perTurn / perFight   at most that many uses (0 = no limit); perTurn counts again from the owner's turn start
 *   roll      { stat, mod, dc }: a roll first; failed, the trigger is spent and its effect doesn't happen
 *   effect    what it does (EFFECT KEYS below)
 *
 * The stage decides what an effect key changes (see RULES.md → triggers).
 */
import { evalFormula, formulaVars, pairVars } from '../core/formula.js';
import { rollDie, rollDice, sum } from './dice.js';
import { check, chanceOf, describeRoll, packOf, rollVars } from './system.js';
import { log } from './state.js';
import { attrRoll, attrName, condMod, condParts, hasStat, conditions, putCondition, endConditions, nameMatches, isStunned, diceFormula, dropOrphans, disarm } from './effects.js';
import { onlyMatches, isRow, healBlocked } from './homebrew.js';
import { defenseNumber, strikeAt, afterHpChange, fatigueCheck, fpDropped, enqueueNow, killNow, regrow, mend, corpseOf } from './resolve.js';
import { askFirst, askReaction, askSpend, autoSpend } from './choices.js';
import { canPay, pay, costWords } from './economy.js';
import { pool, isReady, countsUp, poolText } from './lookup.js';
import { signed } from '../core/text.js';
import { startCountdown, summon, endFight } from './scenario.js';
import { knockedDown } from './wounds.js';
import { dist, distTo, inReach, minDistOnPath, moveAway, moveToward, nearestOpponent } from './geometry.js';
import { emit, collect } from './hooks.js';
import { handsMode } from './held.js';
import { norm } from '../core/text.js';

export const STAGES = ['turnStart', 'turnEnd', 'declare', 'cast', 'roll', 'hit', 'defense', 'defended', 'damage', 'damaged', 'condition', 'move', 'moved', 'down', 'countdown', 'resolved', 'summoned', 'fled'];

/**
 * How the fight stands for `c` (the stages 'down' and 'fled'): {ALLIES_UP} (its allies still standing), {FOES_UP},
 * {SELF_LEVEL} (its level, from the character sheet), {FOE_LEVEL_MAX} / {FOE_LEVEL_SUM} (its foes', down or standing),
 * {FOE_<RACE>_LEVEL} (the highest level of a foe of that race: {FOE_DRAGON_LEVEL}), {HARMED} (1 once it lost Health
 * this fight).
 */
export function fightVars(st, c) {
    const live = (x) => ['ok', 'down'].includes(x.status);
    const foes = st.combatants.filter(x => x !== c && x.side !== c.side && live(x));
    const v = {
        ALLIES_UP: st.combatants.filter(x => x !== c && x.side === c.side && x.status === 'ok').length,
        FOES_UP: foes.filter(x => x.status === 'ok').length,
        SELF_LEVEL: Number(c.level) || 0,
        FOE_LEVEL_MAX: Math.max(0, ...foes.map(x => Number(x.level) || 0)),
        FOE_LEVEL_SUM: foes.reduce((n, x) => n + (Number(x.level) || 0), 0),
        HARMED: c.harmed ? 1 : 0,
    };
    for (const x of foes) {
        const k = `FOE_${String(x.race || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_LEVEL`;
        if (x.race && !((v[k] || 0) >= (Number(x.level) || 0))) v[k] = Number(x.level) || 0;
    }
    return v;
}

/** Every trigger `c` has now, with where it comes from. */
export function triggersOf(st, c) {
    const R = st.rules || {};
    return [
        ...(R.hooks || []).map(t => ({ ...t, src: 'rules' })),
        ...(R.reactions?.list || []).map(t => ({ ...t, reaction: true, src: 'rules' })),
        // an item destroyed in the fight (wrecks: a shield smashed) gives nothing any more
        ...(c.homebrew?.triggers || []).filter(t => !(c.wrecked || []).includes(norm(t.src))),
        ...conditions(c).flatMap(x => (x.on || []).map(t => ({ ...t, src: x.name }))),
    ];
}

const num = (f, vars, d = 0) => { const v = evalFormula(f, vars); return v === null || !Number.isFinite(v) ? d : v; };

/** Does trigger `t` of `x` answer this event? (who it answers) */
function answers(t, x, ctx) {
    const s = ctx.subject, o = ctx.other;
    if (!s) return true; // a fight-wide event (a countdown going off): everyone's triggers for it answer
    switch (t.who || 'self') {
        case 'self': return x === s;
        case 'other': return !!o && x === o;
        case 'ally': return !!s && x !== s && x.side === s.side;
        case 'enemy': return !!s && x.side !== s.side;
        case 'any': return true;
        default: return false;
    }
}

/** The pool a `pay` entry names, as pool() reports it (HP by any of its names; unknown names don't fall back to FP). */
const spendName = (s) => (s.p.hp ? 'hp' : String(s.name).trim().toLowerCase() === 'fp' ? s.p.name.toLowerCase() : String(s.name).trim().toLowerCase());

const useKey = (t) => `${t.src || ''}:${t.name || t.at}`;

/** Stages where the subject is the one acting with ctx.w (its own attack or ability); at the others with a weapon, the actor is ctx.other. */
const OWN_ACTION = ['declare', 'cast', 'roll'];
const WITH_ATTACK = ['hit', 'defense', 'defended', 'damage', 'damaged'];

/** A trigger written on one ability or attack row answers only that row's own uses (incoming events still reach it). */
function rowAllows(t, x, stage, ctx) {
    if (!t.row || !ctx.w) return true;
    const acting = OWN_ACTION.includes(stage) ? ctx.subject === x : WITH_ATTACK.includes(stage) ? ctx.other === x : false;
    return !acting || isRow(t.row, ctx.w);
}

/**
 * Run every trigger of stage `stage`. ctx: { subject, other, w, vars, name (a condition's) } plus what effects change:
 * mod (number), cancel (bool), damage / armor (numbers or null), defendWith ({ stat, mod } or null).
 * Order: the triggers of everyone but the subject first (an enemy's counter comes before the caster's own effects),
 * then the subject's. Each sees what the ones before it left ({DAMAGE} after an earlier change). A trigger that a
 * trigger of this stage put on (a condition's `on`) also answers this stage. Returns ctx.
 */
export function runTriggers(st, stage, ctx) {
    ctx.mod = ctx.mod || 0;
    ctx.stage = stage;
    ctx.vars = { ...(ctx.vars || {}) };
    if (!st?.combatants?.length) return ctx;
    // dying or getting away: how the fight stood for it (fightVars)
    if ((stage === 'down' || stage === 'fled') && ctx.subject) Object.assign(ctx.vars, fightVars(st, ctx.subject));
    // other extensions see the stage first and may change ctx (mod, cancel, damage…) before the combatants' triggers
    emit('stage', st, stage, ctx);
    if (ctx.cancel) return ctx;
    st._trig = (st._trig || 0) + 1;
    try {
        if (st._trig > 4) return ctx; // a trigger's effect that sets off triggers: a few levels only
        const allowed = st.rules?.reactions?.stages || [];
        // reactions.perEvent: how many reactions each combatant may use on this one event (0 = no limit)
        const cap = Number(st.rules?.reactions?.perEvent) || 0;
        const used = new Map();
        // a condition that refuses reactions (conditions[].blocksReactions: guard broken): the first reaction its holder
        // could make on this event is refused, one use of it is gone, and it can't react on this event at all
        const broken = new Set();
        const refused = (x, t) => {
            if (!t.reaction) return false;
            if (broken.has(x)) return true;
            const y = conditions(x).find(z => Number(z.blocksReactions) > 0);
            if (!y || !ready(st, stage, ctx, x, t, allowed)) return false;
            broken.add(x);
            y.blocksReactions -= 1;
            log(st, `${x.id} can't react (${y.name})${y.blocksReactions > 0 ? '' : `: no longer ${y.name}`}`);
            if (!(y.blocksReactions > 0)) x.conditions = conditions(x).filter(z => z !== y);
            return true;
        };
        const capped = (x, t) => !!t.reaction && ((cap > 0 && (used.get(x) || 0) >= cap) || refused(x, t));
        const count = (x, t) => { if (t.reaction) used.set(x, (used.get(x) || 0) + 1); };
        const seen = new Set();
        for (let pass = 0; pass < 3 && !ctx.cancel; pass++) {
            const order = [...st.combatants.filter(x => x !== ctx.subject), ...st.combatants.filter(x => x === ctx.subject)];
            const todo = [];
            for (const x of order) triggersOf(st, x).forEach((t, i) => { const key = `${x.id}|${t.src || ''}|${t.name || ''}|${t.at}|${i}`; if (t.at === stage && !seen.has(key)) { seen.add(key); todo.push([x, t]); } });
            if (!todo.length) break;
            const asked = new Set();
            const decided = new Set();
            for (const [x, t] of todo) {
                if (ctx.cancel || st.phase === 'over') break;
                if (!askFirst(st, x, t) && !t.reaction) { fire(st, stage, ctx, x, t, allowed); continue; }
                if (!askFirst(st, x, t)) {
                    // reacting on its own (an LLM-controlled combatant, or yours when not asked): every reaction it may use
                    // now, the likeliest to work first (not the order its sheet lists them in); one roll per reaction used
                    if (decided.has(x)) continue;
                    decided.add(x);
                    for (const u of bestFirst(st, stage, ctx, x, todo.filter(([y, v]) => y === x && v.reaction && !askFirst(st, y, v)).map(([, v]) => v), allowed)) {
                        if (ctx.cancel || st.phase === 'over' || capped(x, u)) break;
                        if (fire(st, stage, ctx, x, u, allowed)) count(x, u);
                    }
                    continue;
                }
                // the player's choice: every reaction of x that may be used now, asked once (use one, or none)
                if (asked.has(x)) continue;
                asked.add(x);
                const list = todo.filter(([y, u]) => y === x && askFirst(st, y, u) && !capped(y, u)).map(([, u]) => ({ t: u, prep: ready(st, stage, ctx, x, u, allowed) })).filter(e => e.prep);
                if (!list.length) continue;
                const i = askReaction(st, x, stage, ctx, list.map(e => ({ t: e.t, spend: e.prep.spend })));
                if (i >= 0) { go(st, stage, ctx, x, list[i].t, list[i].prep); count(x, list[i].t); }
                else log(st, `${x.id} doesn't react`);
            }
        }
        if (!ctx.cancel && st.phase !== 'over') spendStage(st, stage, ctx);
    } finally { st._trig -= 1; }
    return ctx;
}

/**
 * rules.spend: what a roll's left-over symbols buy, by the pack's spend option names (Roll Dice pack.spend), each with
 * the stage it is offered at and a trigger effect: [{ name, at, effect, text }]. The one who rolled chooses (a
 * player in the choice window, an LLM-controlled combatant as much as it can in list order). Each buy is the effect once.
 */
function spendStage(st, stage, ctx) {
    const list = (st.rules?.spend || []).filter(x => x.at === stage);
    if (!list.length) return;
    const roller = OWN_ACTION.includes(stage) ? ctx.subject : WITH_ATTACK.includes(stage) ? ctx.other : null;
    const R = roller?.lastRoll;
    if (!R?.spendable?.length) return;
    const left = {};
    for (const [k, v] of Object.entries(R.symbols || {})) left[k] = Math.max(0, (Number(v) || 0) - (Number(R.spent?.[k]) || 0));
    const options = list.map(e => { const o = R.spendable.find(y => String(y.name).toLowerCase() === e.name.toLowerCase()); return o ? { ...e, symbol: o.symbol, cost: o.cost, max: Math.floor((left[o.symbol] || 0) / o.cost), text: e.text || o.text } : null; }).filter(o => o && o.max > 0);
    if (!options.length) return;
    const buy = roller.controller === 'user' && st._choice ? askSpend(st, roller, stage, ctx, options, left) : autoSpend(options, left);
    const other = roller === ctx.subject ? ctx.other : ctx.subject;
    const vars = { ...formulaVars(roller), ...(other ? pairVars(roller, other) : {}), ...rollVars(st, R), ...ctx.vars };
    for (const o of options) {
        const n = buy[o.name] || 0;
        if (!n) continue;
        R.spent = { ...(R.spent || {}), [o.symbol]: (Number(R.spent?.[o.symbol]) || 0) + n * o.cost };
        log(st, `${roller.id} spends ${n * o.cost} ${o.symbol}: ${o.name}${n > 1 ? ` ×${n}` : ''}${o.text ? ` (${o.text})` : ''}`);
        for (let i = 0; i < n; i++) applyEffect(st, roller, other, o.effect || {}, ctx, vars);
    }
}

/**
 * `only`: at 'condition' the condition's names; at 'defense' / 'defended' the defense used (its name or kind: parry,
 * dodge…) or the attack's keywords; elsewhere the action's keywords.
 */
function onlyOk(st, only, stage, ctx, x) {
    if (stage === 'condition') return nameMatches(only, ctx.name);
    // at 'summoned': the race (or the name) of what came in (Divinity: a Celestial patron)
    if (stage === 'summoned') return nameMatches(only, ctx.race) || nameMatches(only, ctx.name);
    // at 'moved' (someone moved): the owner's ready weapons (a polearm for Bridge-cover, a bow for a shot at a mover)
    if (stage === 'moved' && x !== ctx.subject) return readyWeapons(st, x, only).length > 0;
    if ((stage === 'defense' || stage === 'defended') && ctx.defense && (only.includes(ctx.defense.name) || only.includes(ctx.defense.kind))) return true;
    return onlyMatches(only, ctx.w);
}

/**
 * The reactions `list` of `x` that may be used now, the best first: the likeliest to work (a reaction without a roll
 * always works), then the cheapest (what it pays), then the order given.
 */
function bestFirst(st, stage, ctx, x, list, allowed) {
    return list.map((t, i) => ({ t, i, prep: ready(st, stage, ctx, x, t, allowed) })).filter(e => e.prep)
        .map(e => ({ ...e, odds: reactionOdds(st, x, e.t, e.prep.vars), paid: e.prep.spend.reduce((n, s) => n + s.n, 0) }))
        .sort((a, b) => b.odds - a.odds || a.paid - b.paid || a.i - b.i)
        .map(e => e.t);
}

/** `noReactions` on an effect or a condition of `x`: "*" / "all", or reaction names (parry, dodge) that it can't use. */
function noReaction(x, t) {
    const lists = [x.homebrew?.noReactions || [], ...(x.conditions || []).map(c => c?.noReactions || [])];
    const name = String(t.name || '').toLowerCase();
    return lists.some(l => l.includes('all') || l.includes('*') || (name && l.some(k => name === k || name.split(/\s+/).includes(k))));
}

/** What trigger `t` of `x` rolls: { value, dc, name, w } (dc null for roll-under packs, where it is in the value). */
function triggerCheck(st, x, t, vars) {
    const mod = Math.round(num(t.roll.mod, vars, 0));
    const dc = t.roll.dc ? Math.round(num(t.roll.dc, vars, 0)) : null;
    const base = triggerStat(st, x, t);
    const under = packOf(st).test === 'under';
    // a reaction is a roll like any other: what changes every roll (rules `all`: fatigue, Woken, Blessed…) and `reaction` mods count
    const parts = t.reaction ? [...condParts(x, 'reaction', base.w).map(p => p.n), mod] : [mod];
    const sit = t.reaction ? parts.slice(0, -1).reduce((n, v) => n + v, 0) : 0;
    // rules.reactions.value: what the reaction's own stat or skill makes it at ({SKILL}). Its modifiers come after it,
    // unless the formula reads {MOD} (all of them), {BONUS} (the positive ones) or {PENALTY} (the negative ones): then they are in it
    const curve = t.reaction ? st.rules?.reactions?.value : '';
    const withMods = !!curve && /\{(MOD|BONUS|PENALTY)\}/i.test(curve);
    const BONUS = parts.filter(v => v > 0).reduce((n, v) => n + v, 0), PENALTY = parts.filter(v => v < 0).reduce((n, v) => n + v, 0);
    const at = curve ? Math.round(num(curve, { ...vars, SKILL: base.value, MOD: mod + sit, BONUS, PENALTY }, base.value)) : base.value;
    return { value: at + (withMods ? 0 : mod + sit) + (dc !== null && under ? -dc : 0), dc: dc !== null && !under ? dc : null, name: base.name, mod: mod + sit };
}

/** The chance (0–1) that trigger `t` of `x` works: its roll's chance, 1 without a roll. */
function reactionOdds(st, x, t, vars) {
    if (!t.roll?.stat) return 1;
    const c = triggerCheck(st, x, t, vars);
    return chanceOf(st, c.value, c.dc ?? undefined);
}

/** One trigger `t` of `x` at this stage: checks, cost, roll, effect. True when it went off (whatever its roll did). */
function fire(st, stage, ctx, x, t, allowed) {
    const prep = ready(st, stage, ctx, x, t, allowed);
    if (prep) go(st, stage, ctx, x, t, prep);
    return !!prep;
}

/**
 * A `held` trigger (a shield's block): counting hands, the item it is written on (its src) must be in one of them.
 * Without hands (rules.held.hands 0) nothing is held, so it always works.
 */
function inHand(st, x, t) {
    if (!handsMode(st.rules)) return true;
    const n = norm(t.src);
    return !!n && (x.held || []).some(h => norm(h) === n);
}

/** `x` is dead for good: beyond return, or its body destroyed (burned to a crisp). */
const cantRise = (st, x) => x.status === 'dead' && (!!x.noReturn || corpseOf(st, x) === 'destroyed');

/** May trigger `t` of `x` go off now? Its checks only (nothing paid or changed): { other, vars, spend }, or null. */
function ready(st, stage, ctx, x, t, allowed) {
    if (!answers(t, x, ctx)) return null;
    // a revival (effect revive) never goes off for the dead that can't come back (burned to a crisp, beyond return)
    if (t.effect?.revive && cantRise(st, x)) return null;
    if (t.only?.length && !onlyOk(st, t.only, stage, ctx, x)) return null;
    if (t.unless?.length && conditions(x).some(c => nameMatches(t.unless, c.name))) return null;
    if (!rowAllows(t, x, stage, ctx)) return null;
    if (t.held && !inHand(st, x, t)) return null;
    // a roll with the weapon in hand (a parry): only with a melee weapon ready
    if (t.roll?.stat && norm(t.roll.stat) === 'weapon' && !meleeInHand(st, x)) return null;
    if (t.reaction) {
        if (!allowed.includes(stage)) return null;
        if (x.status !== 'ok' || isStunned(x)) return null;
        // no reactions: an effect's `noReactions` (Berserk) or a condition's (Pinned)
        if (noReaction(x, t)) return null;
        // no reactions to an attacker it doesn't see (ctx.unseen: hidden and not spotted, invisible)
        if (ctx.unseen && x === ctx.subject) return null;
    } else if (!['ok', 'down'].includes(x.status) && stage !== 'down' && !(stage === 'fled' && x === ctx.subject)) return null;
    const k = useKey(t);
    if (t.perTurn && (Number(x.trigTurn?.[k]) || 0) >= t.perTurn) return null;
    if (t.perFight && (Number(x.trigFight?.[k]) || 0) >= t.perFight) return null;
    const other = x === ctx.subject ? ctx.other : ctx.subject;
    // {USES_TURN} / {USES_FIGHT}: how often this trigger of x went off since its turn started / this fight (a first free use)
    const vars = { USES_TURN: Number(x.trigTurn?.[k]) || 0, USES_FIGHT: Number(x.trigFight?.[k]) || 0, ...formulaVars(x), ...(other ? pairVars(x, other) : {}), ...(other ? { T_DEFENSE: defenseNumber(st, other), DIST: dist(x, other), SAME_SIDE: other.side === x.side ? 1 : 0 } : {}), DEFENSE: defenseNumber(st, x), ...rollVars(st, x.lastRoll), ...ctx.vars };
    // at 'moved': how far the mover was from the owner before ({DIST_BEFORE}), and the owner's melee reach ({REACH}: of
    // the weapons its `only` names)
    if (stage === 'moved' && ctx.from !== undefined && ctx.from !== null && x !== ctx.subject) {
        vars.DIST_BEFORE = distTo(x, ctx.from);
        vars.DIST_MIN = minDistOnPath(ctx.from, ctx.subject.pos, x);
        vars.REACH = Math.max(0, ...reachWeapons(st, x, t.only).map(w => Math.max(1, Number(w.reach) || 1)));
    }
    if (t.if && !num(t.if, vars, 0)) return null;
    if (t.cost && !canPay(st.rules, x, t.cost)) return null;
    const spend = Object.entries(t.pay || {}).map(([name, f]) => ({ name, p: pool(x, name), n: Math.max(0, Math.round(num(f, vars, 0))) }));
    // it needs what it pays: a resource it doesn't have, or has too little of (an untracked one has none), stops it
    if (spend.some(s => !s.p || s.p.name.toLowerCase() !== spendName(s) || (s.n > 0 && !(Number(s.p.cur) >= s.n)))) return null;
    return { other, vars, spend };
}

/**
 * What a trigger's roll is made with: `roll.stat` "weapon" = the best melee weapon in hand (a parry), "row" = the
 * ability or attack the trigger is written on (a counter-spell rolled with its own spell skill), else an attribute,
 * role or skill by name.
 */
function triggerStat(st, x, t) {
    const s = String(t.roll.stat).trim().toLowerCase();
    if (s === 'weapon') {
        const w = meleeInHand(st, x);
        if (w) return { value: Number(w.skill) || 0, name: w.name, w };
    }
    if (s === 'row' && t.row) {
        const w = (x.weapons || []).find(w => isRow(t.row, w));
        if (w) return { value: Number(w.skill) || 0, name: w.name, w };
    }
    // roll.fallback: what it rolls with when `x` has no such stat or skill (untrained Shield: Vigor)
    const stat = t.roll.fallback && !hasStat(x, t.roll.stat) ? t.roll.fallback : t.roll.stat;
    return { value: attrRoll(st, x, stat), name: `${attrName(x, stat, packOf(st))}${stat !== t.roll.stat ? ` (no ${t.roll.stat})` : ''}`, w: null };
}

/** The best ready melee weapon `x` has in hand (not an ability, not a natural attack), or null. */
/** The ready melee weapons of `x` that an `only` list names (all of them for none). */
const reachWeapons = (st, x, only = []) => readyWeapons(st, x, only).filter(w => !w.ranged);
/** The ready weapons of `x` (melee or ranged, not abilities) that an `only` list names (all of them for none). */
const readyWeapons = (st, x, only = []) => (x.weapons || []).filter(w => !w.ability && isReady(st.rules, x, w) && onlyMatches(only, w));
const meleeInHand = (st, x) => (x.weapons || []).filter(w => !w.ability && !w.ranged && !w.natural && isReady(st.rules, x, w)).sort((a, b) => b.skill - a.skill)[0] || null;

/** Trigger `t` of `x` goes off (ready() said it may): paid, counted, rolled, its effect. */
function go(st, stage, ctx, x, t, { other, vars, spend }) {
    const k = useKey(t);
    // the event's own user set off one of its own triggers (an ability's summon at 'cast'): the step has an effect
    if (x === ctx.subject) ctx.fired = (ctx.fired || 0) + 1;
    // used: paid and counted, whatever its roll does
    if (t.cost) pay(st.rules, x, t.cost, { enforce: false });
    for (const s of spend) {
        if (!s.n || !(s.p.max > 0)) continue;
        const before = s.p.cur;
        s.p.set(s.p.cur - s.n);
        // the first resource (Fatigue): its bands (and past 0, HP) follow at once, not at the end of the turn
        if (s.p.name === (x.fpName || 'FP')) fpDropped(st, x, before, s.n);
    }
    x.trigTurn = { ...(x.trigTurn || {}), [k]: (Number(x.trigTurn?.[k]) || 0) + 1 };
    x.trigFight = { ...(x.trigFight || {}), [k]: (Number(x.trigFight?.[k]) || 0) + 1 };
    const label = `${x.id} ${t.reaction ? 'reacts: ' : ''}${t.name || stage}`;
    const fightLeft = t.perFight ? `${Math.max(0, t.perFight - (Number(x.trigFight?.[k]) || 0))}/${t.perFight} left this fight` : '';
    const turnLeft = t.perTurn && !t.perFight ? `${Math.max(0, t.perTurn - (Number(x.trigTurn?.[k]) || 0))}/${t.perTurn} left this turn` : '';
    const paidTxt = [t.cost ? costWords(st.rules, t.cost) : '', ...spend.filter(s => s.n).map(s => `${s.n} ${s.p.name}`), fightLeft, turnLeft].filter(Boolean).join(', ');
    // a hidden trigger (hidden: true, a hidden trait's: The Ritual) goes off unseen: nothing of it is logged
    const say = (line) => { if (!t.hidden) log(st, line); };
    // its effect's chance (a d100) comes first: missed, nothing of it is said (armor that doesn't spoil the spell)
    let E = t.effect || {};
    if (!Array.isArray(E) && E.chance !== undefined && E.chance !== null && E.chance !== '') {
        const c = Math.round(diceFormula(E.chance, vars).n), d = rollDie(100);
        if (d > c) return;
        say(`${x.id}: ${d} on d100 (${c}% chance)`);
        E = { ...E };
        delete E.chance;
    }
    if (t.roll?.stat) {
        const c = triggerCheck(st, x, t, vars);
        const r = check(st, c.value, c.dc !== null ? { dc: c.dc } : {});
        say(`${label}${paidTxt ? ` (${paidTxt})` : ''}: ${c.name}${c.mod ? ` ${signed(c.mod)}` : ''} ${describeRoll(r)}`);
        if (!r.success) return;
        vars.MARGIN = Number(r.margin) || 0;
    } else say(`${label}${paidTxt ? ` (${paidTxt})` : ''}${t.text ? `: ${t.text}` : ''}`);
    const was = !!ctx.cancel;
    applyEffect(st, x, other, E, ctx, vars);
    // what stopped it: a held item's reaction (a shield's block) names that item (the attacker's wrecks reads it)
    if (!was && ctx.cancel && t.held && t.src) ctx.blockedWith = { by: x, item: String(t.src) };
    // who stopped it: its own (a fizzle: armor spoils the spell) or someone else's (a counter)
    if (ctx.cancel && !was) ctx.cancelledBy = { own: x === ctx.subject, by: x, text: t.text || t.name || '' };
}

/**
 * EFFECT KEYS (all optional; formulas may hold dice, "2d8 + 4"): mod (added to the event's number, see the stage) ·
 * cancel (true) · damage ({DAMAGE}: the damage becomes this) · armor (the armor against this hit) · defendWith
 * ({ stat, mod }: defend with this roll) · strike (true or { roll, weapon, mod }: an attack on the other one with the
 * owner's best ready weapon: rolled against its defense like any attack, or with roll: false a blow that just lands)
 * · condition (a rules condition name, or a list) · conditionOn ('self' | 'other', default 'self') · endCondition (a
 * name: it ends, on whoever has it from this one or on itself; endConditionOn 'others': not on itself, only where this one
 * put it) · pools ({ <resource>: formula }: + gains, − loses) ·
 * hp (formula) · endFight (text: the fight ends now) · countdown ({ name, turns, effect }: starts one) · summon
 * ({ name, count, turns, sustain, skills }: skills, a formula with this event's numbers (LEVEL: the level the ability is
 * used at), is the least every roll of what comes in is made at) · text (logged) · clearConditions (true: every condition
 * on the owner ends, but a transformation for good) · setHp (formula: up or down, the owner's Health becomes that) ·
 * regrow (true: the owner's severed and crippled limbs are whole again) · rise (formula: down or dead, the owner is up at that Health; never from beyond return) · revive (true: the rise is a revival, which a
 * destroyed body (burned to a crisp) can't have) · mend (true: its crippled limbs are whole again, a severed one stays lost) · signal (a name: other extensions
 * are asked, through the ask "signal", what happens; their answers' conditions go on the trigger's owner. Progression's
 * milestones answer it: The Ritual's lich).
 */
const t_name = (x, E) => String(E.by || x?.id || '');
function applyEffect(st, x, other, E, ctx, vars) {
    // a list: each effect in turn (each may have its own `if` / `chance`)
    if (Array.isArray(E)) { for (const e of E) if (e && typeof e === 'object') applyEffect(st, x, other, e, ctx, vars); return; }
    const roll = (f) => Math.round(diceFormula(f, vars).n);
    // if: only when this formula is true · chance: only this % of the time (rolled d100)
    if (E.if && !num(E.if, vars, 0)) return;
    if (E.chance !== undefined && E.chance !== null && E.chance !== '') {
        const c = roll(E.chance), d = rollDie(100);
        if (d > c) return;
        log(st, `${x.id}: ${d} on d100 (${c}% chance)${E.text ? '' : ''}`);
    }
    // table: { dice: "1d6", rows: { "1": effect, "2-3": effect… } }: roll it, the row's effect happens
    if (E.table && typeof E.table === 'object') {
        const m = /^(\d*)d(\d+)$/i.exec(String(E.table.dice || '1d6').replace(/\s+/g, ''));
        const n = m ? sum(rollDice(Number(m[1]) || 1, Number(m[2]))) : 0;
        const row = Object.entries(E.table.rows || {}).find(([k]) => parseRange(k).includes(n));
        log(st, `${x.id} rolls ${n} on ${E.table.name || 'the table'}${row && row[1]?.text ? '' : row ? '' : ': nothing happens'}`);
        if (row) applyEffect(st, x, other, row[1], ctx, { ...vars, TABLE: n });
    }
    // step: { yards, dir: 'away' | 'toward' }: the owner moves (away from / toward the other one, else its nearest enemy)
    if (E.step && typeof E.step === 'object' && x.status === 'ok') {
        const from = other && other !== x ? other : nearestOpponent(st, x);
        const y = Math.max(0, roll(E.step.yards ?? 1));
        if (from && y) { const b = dist(x, from); E.step.dir === 'toward' ? moveToward(x, from, y) : moveAway(x, from, y); log(st, `${x.id} steps ${E.step.dir === 'toward' ? 'toward' : 'away from'} ${from.id} · ${b} → ${dist(x, from)} yd`); }
    }
    // loseTurn: the owner's turn is gone (every action it had left) · drop: 'self' / 'other' lets go of its best weapon
    if (E.loseTurn && x.status === 'ok') { pay(st.rules, x, 'turn', { enforce: false }); log(st, `${x.id} loses its turn`); }
    // die: a corpse state ('' / true = the rules' usual): the one `dieOn` names (self default, other) dies at once (a frozen body shattered)
    if (E.die) { const d = E.dieOn === 'other' ? other : x; if (d && d.status !== 'dead') killNow(st, d, E.text || 'killed outright', E.die === true ? '' : String(E.die)); }
    if (E.drop) { const d = E.drop === 'other' ? other : x; const w = d && ['ok', 'down'].includes(d.status) ? disarm(d) : null; if (w) log(st, `${d.id} drops ${w.name}`); }
    // act: the owner takes this action now, at no cost ('flee', 'surrender', 'disarm_self'…: a forced action)
    if (E.act && x.status === 'ok') enqueueNow(st, [{ t: 'step', step: { actor: x.id, action: String(E.act), ...(E.actTarget === 'other' && other ? { target: other.id } : {}) }, source: 'chain' }]);
    // castRandomSpell: { target: 'self' | 'ally' } — picks a random known spell and forces a cast on self or a random living ally (BOOOM!)
    if (E.castRandomSpell && x.status === 'ok') {
        const spec = typeof E.castRandomSpell === 'object' ? E.castRandomSpell : {};
        const spells = (x.weapons || []).filter(w => w.ability && String(w.ability).toLowerCase() === 'spell');
        if (!spells.length) {
            log(st, `${x.id}: no spells to cast in madness`);
        } else {
            const spell = spells[rollDie(spells.length) - 1];
            let targetObj = null;
            if (spec.target === 'self') {
                targetObj = x;
            } else if (spec.target === 'ally') {
                const allies = st.combatants.filter(o => o !== x && o.side === x.side && o.status === 'ok');
                targetObj = allies.length ? allies[rollDie(allies.length) - 1] : null;
                if (!targetObj) log(st, `${x.id}: no ally to cast ${spell.name} on`);
            } else {
                targetObj = other || x;
            }
            if (targetObj) {
                const actId = (st.rules?.actions || []).find(a => a.effect === 'ability' && (!a.kinds?.length || a.kinds.includes('spell')) && !(a.notKinds || []).includes('spell'))?.id || 'cast';
                log(st, `${x.id} loses control and casts ${spell.name} on ${targetObj === x ? 'itself' : targetObj.id}!`);
                enqueueNow(st, [{ t: 'step', step: { actor: x.id, action: actId, weapon: spell.name, target: targetObj.id, forceTarget: true }, source: 'chain' }]);
            }
        }
    }
    if (E.mod) {
        const m = roll(E.mod);
        // at 'damage' a + / − goes on the damage itself, so the next trigger reads it in {DAMAGE}
        if (ctx.stage === 'damage') ctx.damage = Math.max(0, (ctx.damage ?? (Number(ctx.vars.DAMAGE) || 0)) + m);
        else ctx.mod += m;
    }
    if (E.cancel) ctx.cancel = true;
    // at 'roll': crit 'failure' makes the roll a critical failure; sure: true makes it succeed
    if (E.crit === 'failure') { ctx.crit = 'failure'; ctx.critBy = ctx.critBy || t_name(x, E); }
    // crit 'success': a success becomes a critical one (a critical failure from another trigger stays)
    if (E.crit === 'success' && ctx.crit !== 'failure') { ctx.crit = 'success'; ctx.critBy = ctx.critBy || t_name(x, E); }
    // critDice: that many more of the pack's dice for a critical (Makes your teeth go gray)
    if (E.critDice) ctx.critDice = (Number(ctx.critDice) || 0) + Math.max(0, roll(E.critDice));
    if (E.sure) { ctx.sure = true; ctx.sureBy = ctx.sureBy || t_name(x, E); }
    if (E.damage) ctx.damage = Math.max(0, roll(E.damage));
    if (ctx.stage === 'damage' && ctx.damage !== null && ctx.damage !== undefined) ctx.vars.DAMAGE = ctx.damage;
    if (E.armor) ctx.armor = Math.max(0, roll(E.armor));
    // pierce (at damage): that much more of the armor doesn't count against this hit (an impaling spike)
    if (E.pierce) ctx.pierce = (Number(ctx.pierce) || 0) + Math.max(0, roll(E.pierce));
    if (E.defendWith?.stat) ctx.defendWith = { stat: E.defendWith.stat, mod: roll(E.defendWith.mod), by: x };
    if (E.strike) {
        // strike.target 'next': at another enemy of the owner (not the one in this event), the nearest in reach
        const next = E.strike?.target === 'next' ? st.combatants.filter(o => o.side !== x.side && o !== other && o.status === 'ok' && (!ctx.w || ctx.w.ranged || inReach(x, ctx.w, o))).sort((p, q) => dist(p, x) - dist(q, x))[0] : null;
        // strike.target 'self': a blow on itself (no roll) · 'ally': at its nearest ally still standing
        const ally = E.strike?.target === 'ally' ? st.combatants.filter(o => o !== x && o.side === x.side && o.status === 'ok').sort((p, q) => dist(p, x) - dist(q, x))[0] : null;
        if (E.strike?.target === 'next') { if (next) strikeAt(st, x, next, E.strike, vars); else log(st, `${x.id}: no one else to strike`); }
        else if (E.strike?.target === 'self') strikeAt(st, x, x, { ...E.strike, roll: false }, vars);
        else if (E.strike?.target === 'ally') { if (ally) strikeAt(st, x, ally, E.strike, vars); else log(st, `${x.id}: no ally to strike`); }
        else strikeAt(st, x, other, E.strike, vars);
    }
    // hurt: the other one in it loses this much HP, no armor (a reflected blow, a thorn)
    if (E.hurt && other && ['ok', 'down'].includes(other.status)) {
        const { n, rolls } = diceFormula(E.hurt, vars);
        const d = Math.max(0, Math.round(n));
        if (d) { const was = other.hp; other.hp -= d; log(st, `${other.id} takes ${d}${rolls.length ? ` (${rolls.join(' + ')})` : ''} → HP ${other.hp}/${other.maxHp}`); afterHpChange(st, other, was); }
    }
    // knockdown: 'other' (default) or 'self' falls into the rules' knockdown posture
    if (E.knockdown) { const k = E.knockdown === 'self' ? x : other; if (k && k.status === 'ok') knockedDown(st, k); }
    // aura: { radius, condition, hits: 'allies' | 'enemies' | 'all' }: the condition on everyone that near the owner
    if (E.aura && typeof E.aura === 'object') {
        const r = Math.max(0, roll(E.aura.radius ?? 0));
        const hits = E.aura.hits === 'enemies' ? 'enemies' : E.aura.hits === 'all' ? 'all' : 'allies';
        for (const o of st.combatants) {
            if (o.status !== 'ok' || dist(o, x) > r) continue;
            if (hits === 'allies' && o.side !== x.side) continue;
            if (hits === 'enemies' && o.side === x.side) continue;
            for (const name of Array.isArray(E.aura.condition) ? E.aura.condition : [E.aura.condition]) if (name) putCondition(st, x, o, String(name), { margin: Number(vars.MARGIN) || 0 });
        }
    }
    // clearConditions: every condition on the owner ends (a transformation for good stays) · rise (formula): down or dead,
    // the owner is up again at that much Health (a nesting doll's next shell)
    // a revive (revive: true) can't bring back the dead whose body is destroyed (burned to a crisp); nothing rises from
    // beyond return. A revive that can't happen clears nothing either
    const noRise = x.status === 'dead' && (x.noReturn || (E.revive && cantRise(st, x)));
    if (E.clearConditions && !(E.revive && noRise)) {
        const keepPerm = (y) => (y.race && y.irreversible) || String(y.name || '').toLowerCase() === 'vampirism';
        const gone = conditions(x).filter(y => !keepPerm(y));
        if (gone.length) { x.conditions = conditions(x).filter(keepPerm); log(st, `${x.id} is no longer ${[...new Set(gone.map(y => y.name))].join(', ')}`); }
    }
    // setHp (formula): its Health becomes that, up or down (a doll that sheds its shell is the smaller one inside)
    if (E.setHp !== undefined && E.setHp !== '' && ['ok', 'down'].includes(x.status)) {
        const was = x.hp;
        x.hp = Math.max(1, Math.min(x.maxHp, roll(E.setHp)));
        if (x.hp !== was) { log(st, `${x.id} HP ${signed(x.hp - was)} → ${x.hp}/${x.maxHp}`); afterHpChange(st, x, was); }
    }
    // regrow: its severed and crippled limbs are whole again (the attack field's regrow, on the owner)
    if (E.regrow) regrow(st, x, { name: E.text || 'regrow' });
    if (E.rise !== undefined && E.rise !== '' && noRise) log(st, `${x.id} can't rise again: ${x.noReturn ? 'it is beyond return' : 'nothing is left of its body'}`);
    else if (E.rise !== undefined && E.rise !== '' && ['down', 'dead'].includes(x.status)) {
        x.status = 'ok';
        delete x.corpse;
        x.hp = Math.max(1, Math.min(x.maxHp, roll(E.rise)));
        log(st, `${x.id} is up again: HP ${x.hp}/${x.maxHp}`);
    }
    // mend: its crippled limbs are whole again; a lost one stays lost (a revival's wounds closing)
    if (E.mend && x.status !== 'dead') mend(st, x, E.text || 'mended');
    const on = E.conditionOn === 'other' && other ? other : x;
    // fixate: the condition is fixed on one combatant: 'subject' (the one this stage is about: who is about to bleed…) or
    // 'other' (the other one in it); never on its own holder
    const fix = E.fixate === 'subject' ? ctx.subject : E.fixate === 'other' ? other : null;
    const fixOn = fix && fix !== on ? fix : null;
    if (E.fixate && !fixOn) { /* nothing to fix on (it is about the holder itself) */ }
    else for (const name of Array.isArray(E.condition) ? E.condition : E.condition ? [E.condition] : []) putCondition(st, x, on, name, { margin: Number(vars.MARGIN) || 0, target: fixOn });
    // endCondition: on the owner, or wherever the owner keeps it up / put it on ("Name*" = every name starting so);
    // endConditionOn 'others': only the ones the owner put on / keeps up (its own, put on it by someone else, stay)
    if (E.endCondition) {
        const mine = (c, y) => y.keptBy === x.id || y.source === x.id || y.putBy === x.id;
        for (const c of st.combatants) endConditions(st, c, E.endCondition, { keep: (y) => !(E.endConditionOn === 'others' ? mine(c, y) : c === x || mine(c, y)) });
    }
    // ends: on the one `conditionOn` names (whoever put them on), at most endsMax
    if (E.ends) endConditions(st, on, E.ends, { max: Number(E.endsMax) > 0 ? Math.floor(Number(E.endsMax)) : 0 });
    dropOrphans(st);
    for (const [name, f] of Object.entries(E.pools || {})) {
        const p = pool(x, name);
        if (!p) continue;
        const d = roll(f);
        if (!d) continue;
        const was = p.cur;
        p.set(p.max > 0 ? Math.min(p.max, p.cur + d) : p.cur + d);
        const up = countsUp(st.rules, p.name, x);
        log(st, `${x.id} ${p.name} ${signed(up ? was - p.cur : p.cur - was)} → ${poolText(st.rules, p.name, p.cur, p.max, x).slice(p.name.length + 1)}`);
        fatigueCheck(st, x); // Fatigue back (or spent): its bands follow
    }
    if (E.hp) {
        const { n, rolls } = diceFormula(E.hp, vars);
        const d = Math.round(n);
        if (d > 0 && healBlocked(x)) log(st, `no healing reaches ${x.id}`);
        else if (d) { const was = x.hp; x.hp = Math.min(x.maxHp, x.hp + d); log(st, `${x.id} HP ${signed(x.hp - was)}${rolls.length ? ` (${rolls.join(' + ')})` : ''} → ${x.hp}/${x.maxHp}`); afterHpChange(st, x, was); }
    }
    if (E.text) log(st, String(E.text));
    if (E.countdown) startCountdown(st, E.countdown, x);
    if (E.summon) {
        const list = summon(st, E.summon, x, vars);
        // brought in by an ability with mods.damage_dice (a school's signature): its own attacks have that many more dice
        const more = ctx?.w ? Math.max(0, Math.round(condMod(x, 'damage_dice', ctx.w))) : 0;
        if (more && list?.length) { for (const c of list) c.ownDice = (Number(c.ownDice) || 0) + more; log(st, `${list.map(c => c.id).join(', ')}: +${more} damage di${more === 1 ? 'e' : 'ce'} (${ctx.w.name})`); }
    }
    if (E.endFight) endFight(st, typeof E.endFight === 'string' ? E.endFight : `${x.id}: ${E.text || 'the fight ends'}`);
    if (E.signal) signal(st, x, String(E.signal).trim(), vars);
}

/**
 * A signal (effect key `signal`): every listener of the ask "signal" gets { name, subject (the combatant), npcId (its
 * scene key: 'user' or an NPC id), vars (the stage's numbers) } and may answer { conditions: [names], text }: those
 * rules conditions go on the subject (a Lichdom transformation), the text is logged. No listener: nothing happens.
 */
function signal(st, x, name, vars) {
    if (!name) return;
    for (const a of collect('signal', st, { name, subject: x, npcId: x.npcId || '', vars: { ...vars } })) {
        if (!a || typeof a !== 'object') continue;
        if (a.text) log(st, String(a.text));
        for (const c of Array.isArray(a.conditions) ? a.conditions : a.conditions ? [a.conditions] : []) putCondition(st, x, x, String(c), {});
    }
}

/** "3" → [3] · "2-4" → [2, 3, 4] (a table row's numbers). */
function parseRange(k) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(String(k));
    if (!m) return [];
    const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
    return Array.from({ length: Math.max(0, Math.min(b - a, 999)) + 1 }, (_, i) => a + i);
}

/** A turn starts for `c`: its per-turn trigger uses count again. */
export const resetTriggerUses = (c) => { c.trigTurn = {}; };

/**
 * A trigger's perTurn / perFight: a whole number (0 = no limit). Text naming an effect param ("{uses}") is kept until
 * the param is put in; a param put in reads as "(3)".
 */
export function useCount(v) {
    const s = String(v ?? '').trim();
    if (/\{\s*[A-Za-z_]+\s*\}/.test(s)) return s;
    const n = Number(s.replace(/[()\s]/g, ''));
    return Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));
}

/** Normalize one trigger (rules hooks / reactions, a macro's or a condition's `on`). null when it has no valid stage. */
export function normalizeTrigger(t, { reaction = false } = {}) {
    if (!t || typeof t !== 'object') return null;
    const at = String(t.at || '').trim();
    if (!STAGES.includes(at)) return null;
    const words = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(x => String(x).trim().toLowerCase()).filter(Boolean);
    const E = t.effect && typeof t.effect === 'object' ? t.effect : {};
    const R = t.roll && typeof t.roll === 'object' && String(t.roll.stat || '').trim() ? { stat: String(t.roll.stat).trim(), mod: String(t.roll.mod ?? ''), dc: String(t.roll.dc ?? ''), ...(String(t.roll.fallback || '').trim() ? { fallback: String(t.roll.fallback).trim() } : {}) } : null;
    return {
        name: String(t.name || '').trim(),
        at,
        who: ['self', 'other', 'ally', 'enemy', 'any'].includes(t.who) ? t.who : 'self',
        only: words(t.only),
        // condition names: it doesn't go off while its owner has one of them (a troll's regeneration while Seared)
        ...(words(t.unless).length ? { unless: words(t.unless) } : {}),
        if: String(t.if ?? '').trim(),
        reaction: t.reaction === true || reaction,
        // a player's choice: true asks the user-controlled owner first, false never asks; unset follows rules.reactions.ask
        ...(typeof t.ask === 'boolean' ? { ask: t.ask } : {}),
        cost: String(t.cost ?? '').trim(),
        pay: t.pay && typeof t.pay === 'object' ? Object.fromEntries(Object.entries(t.pay).map(([k, v]) => [String(k).trim(), String(v ?? '')])) : {},
        // a count, or an effect param still to be put in ("{uses}": a block's uses a round)
        perTurn: useCount(t.perTurn),
        perFight: useCount(t.perFight),
        // true: only while the item it is written on is in hand (counting hands): a shield's block
        ...(t.held === true ? { held: true } : {}),
        // true: it goes off unseen (nothing logged): a hidden trait's (The Ritual)
        ...(t.hidden === true ? { hidden: true } : {}),
        roll: R,
        effect: structuredClone(E),
        text: String(t.text || '').trim(),
    };
}

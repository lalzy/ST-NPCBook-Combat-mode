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
import { check, describeRoll, packOf, rollVars } from './system.js';
import { log } from './state.js';
import { attrRoll, attrName, hasStat, conditions, putCondition, endConditions, nameMatches, isStunned, diceFormula, dropOrphans } from './effects.js';
import { onlyMatches, isRow } from './homebrew.js';
import { defenseNumber, strikeAt, afterHpChange } from './resolve.js';
import { askFirst, askReaction, askSpend, autoSpend } from './choices.js';
import { canPay, pay, costWords } from './economy.js';
import { pool, isReady, countsUp, poolText } from './lookup.js';
import { signed } from '../core/text.js';
import { startCountdown, summon, endFight } from './scenario.js';
import { knockedDown } from './wounds.js';
import { dist } from './geometry.js';
import { emit } from './hooks.js';
import { handsMode } from './held.js';
import { norm } from '../core/text.js';

export const STAGES = ['turnStart', 'turnEnd', 'declare', 'cast', 'roll', 'hit', 'defense', 'defended', 'damage', 'damaged', 'condition', 'move', 'down', 'countdown'];

/** Every trigger `c` has now, with where it comes from. */
export function triggersOf(st, c) {
    const R = st.rules || {};
    return [
        ...(R.hooks || []).map(t => ({ ...t, src: 'rules' })),
        ...(R.reactions?.list || []).map(t => ({ ...t, reaction: true, src: 'rules' })),
        ...(c.homebrew?.triggers || []),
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
            for (const [x, t] of todo) {
                if (ctx.cancel || st.phase === 'over') break;
                if (!askFirst(st, x, t)) { if (!capped(x, t) && fire(st, stage, ctx, x, t, allowed)) count(x, t); continue; }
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
function onlyOk(only, stage, ctx) {
    if (stage === 'condition') return nameMatches(only, ctx.name);
    if ((stage === 'defense' || stage === 'defended') && ctx.defense && (only.includes(ctx.defense.name) || only.includes(ctx.defense.kind))) return true;
    return onlyMatches(only, ctx.w);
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

/** May trigger `t` of `x` go off now? Its checks only (nothing paid or changed): { other, vars, spend }, or null. */
function ready(st, stage, ctx, x, t, allowed) {
    if (!answers(t, x, ctx)) return null;
    if (t.only?.length && !onlyOk(t.only, stage, ctx)) return null;
    if (!rowAllows(t, x, stage, ctx)) return null;
    if (t.held && !inHand(st, x, t)) return null;
    // a roll with the weapon in hand (a parry): only with a melee weapon ready
    if (t.roll?.stat && norm(t.roll.stat) === 'weapon' && !meleeInHand(st, x)) return null;
    if (t.reaction) {
        if (!allowed.includes(stage)) return null;
        if (x.status !== 'ok' || isStunned(x)) return null;
    } else if (!['ok', 'down'].includes(x.status) && stage !== 'down') return null;
    const k = useKey(t);
    if (t.perTurn && (Number(x.trigTurn?.[k]) || 0) >= t.perTurn) return null;
    if (t.perFight && (Number(x.trigFight?.[k]) || 0) >= t.perFight) return null;
    const other = x === ctx.subject ? ctx.other : ctx.subject;
    const vars = { ...formulaVars(x), ...(other ? pairVars(x, other) : {}), ...(other ? { T_DEFENSE: defenseNumber(st, other) } : {}), DEFENSE: defenseNumber(st, x), ...rollVars(st, x.lastRoll), ...ctx.vars };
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
        if (w) return { value: Number(w.skill) || 0, name: w.name };
    }
    if (s === 'row' && t.row) {
        const w = (x.weapons || []).find(w => isRow(t.row, w));
        if (w) return { value: Number(w.skill) || 0, name: w.name };
    }
    // roll.fallback: what it rolls with when `x` has no such stat or skill (untrained Shield: Body)
    const stat = t.roll.fallback && !hasStat(x, t.roll.stat) ? t.roll.fallback : t.roll.stat;
    return { value: attrRoll(st, x, stat), name: `${attrName(x, stat, packOf(st))}${stat !== t.roll.stat ? ` (no ${t.roll.stat})` : ''}` };
}

/** The best ready melee weapon `x` has (not an ability), or null. */
const meleeInHand = (st, x) => (x.weapons || []).filter(w => !w.ability && !w.ranged && isReady(st.rules, x, w)).sort((a, b) => b.skill - a.skill)[0] || null;

/** Trigger `t` of `x` goes off (ready() said it may): paid, counted, rolled, its effect. */
function go(st, stage, ctx, x, t, { other, vars, spend }) {
    const k = useKey(t);
    // used: paid and counted, whatever its roll does
    if (t.cost) pay(st.rules, x, t.cost, { enforce: false });
    for (const s of spend) if (s.n && s.p.max > 0) s.p.set(s.p.cur - s.n);
    x.trigTurn = { ...(x.trigTurn || {}), [k]: (Number(x.trigTurn?.[k]) || 0) + 1 };
    x.trigFight = { ...(x.trigFight || {}), [k]: (Number(x.trigFight?.[k]) || 0) + 1 };
    const label = `${x.id} ${t.reaction ? 'reacts: ' : ''}${t.name || stage}`;
    const paidTxt = [t.cost ? costWords(st.rules, t.cost) : '', ...spend.filter(s => s.n).map(s => `${s.n} ${s.p.name}`)].filter(Boolean).join(', ');
    if (t.roll?.stat) {
        const mod = Math.round(num(t.roll.mod, vars, 0));
        const dc = t.roll.dc ? Math.round(num(t.roll.dc, vars, 0)) : null;
        const base = triggerStat(st, x, t);
        const r = check(st, base.value + mod + (dc !== null && packOf(st).test === 'under' ? -dc : 0), dc !== null && packOf(st).test !== 'under' ? { dc } : {});
        log(st, `${label}${paidTxt ? ` (${paidTxt})` : ''}: ${base.name}${mod ? ` ${signed(mod)}` : ''} ${describeRoll(r)}`);
        if (!r.success) return;
        vars.MARGIN = Number(r.margin) || 0;
    } else log(st, `${label}${paidTxt ? ` (${paidTxt})` : ''}${t.text ? `: ${t.text}` : ''}`);
    applyEffect(st, x, other, t.effect || {}, ctx, vars);
}

/**
 * EFFECT KEYS (all optional; formulas may hold dice, "2d8 + 4"): mod (added to the event's number, see the stage) ·
 * cancel (true) · damage ({DAMAGE}: the damage becomes this) · armor (the armor against this hit) · defendWith
 * ({ stat, mod }: defend with this roll) · strike (true or { roll, weapon, mod }: an attack on the other one with the
 * owner's best ready weapon: rolled against its defense like any attack, or with roll: false a blow that just lands)
 * · condition (a rules condition name, or a list) · conditionOn ('self' | 'other', default 'self') · endCondition (a
 * name: it ends, on whoever has it from this one or on itself) · pools ({ <resource>: formula }: + gains, − loses) ·
 * hp (formula) · endFight (text: the fight ends now) · countdown ({ name, turns, effect }: starts one) · summon
 * ({ name, count }) · text (logged).
 */
function applyEffect(st, x, other, E, ctx, vars) {
    const roll = (f) => Math.round(diceFormula(f, vars).n);
    if (E.mod) {
        const m = roll(E.mod);
        // at 'damage' a + / − goes on the damage itself, so the next trigger reads it in {DAMAGE}
        if (ctx.stage === 'damage') ctx.damage = Math.max(0, (ctx.damage ?? Number(ctx.vars.DAMAGE) ?? 0) + m);
        else ctx.mod += m;
    }
    if (E.cancel) ctx.cancel = true;
    if (E.damage) ctx.damage = Math.max(0, roll(E.damage));
    if (ctx.stage === 'damage' && ctx.damage !== null && ctx.damage !== undefined) ctx.vars.DAMAGE = ctx.damage;
    if (E.armor) ctx.armor = Math.max(0, roll(E.armor));
    if (E.defendWith?.stat) ctx.defendWith = { stat: E.defendWith.stat, mod: roll(E.defendWith.mod), by: x };
    if (E.strike) {
        // strike.target 'next': at another enemy of the owner (not the one in this event), the nearest
        const next = E.strike?.target === 'next' ? st.combatants.filter(o => o.side !== x.side && o !== other && o.status === 'ok').sort((p, q) => dist(p, x) - dist(q, x))[0] : null;
        if (E.strike?.target === 'next') { if (next) strikeAt(st, x, next, E.strike, vars); else log(st, `${x.id}: no one else to strike`); }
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
    const on = E.conditionOn === 'other' && other ? other : x;
    // fixate: the condition is fixed on one combatant: 'subject' (the one this stage is about: who is about to bleed…) or
    // 'other' (the other one in it); never on its own holder
    const fix = E.fixate === 'subject' ? ctx.subject : E.fixate === 'other' ? other : null;
    const fixOn = fix && fix !== on ? fix : null;
    if (E.fixate && !fixOn) { /* nothing to fix on (it is about the holder itself) */ }
    else for (const name of Array.isArray(E.condition) ? E.condition : E.condition ? [E.condition] : []) putCondition(st, x, on, name, { margin: Number(vars.MARGIN) || 0, target: fixOn });
    // endCondition: on the owner, or wherever the owner keeps it up / put it on ("Name*" = every name starting so)
    if (E.endCondition) for (const c of st.combatants) endConditions(st, c, E.endCondition, { keep: (y) => !(c === x || y.keptBy === x.id || y.source === x.id) });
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
    }
    if (E.hp) {
        const { n, rolls } = diceFormula(E.hp, vars);
        const d = Math.round(n);
        if (d) { const was = x.hp; x.hp = Math.min(x.maxHp, x.hp + d); log(st, `${x.id} HP ${signed(x.hp - was)}${rolls.length ? ` (${rolls.join(' + ')})` : ''} → ${x.hp}/${x.maxHp}`); afterHpChange(st, x, was); }
    }
    if (E.text) log(st, String(E.text));
    if (E.countdown) startCountdown(st, E.countdown, x);
    if (E.summon) summon(st, E.summon, x);
    if (E.endFight) endFight(st, typeof E.endFight === 'string' ? E.endFight : `${x.id}: ${E.text || 'the fight ends'}`);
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
        roll: R,
        effect: structuredClone(E),
        text: String(t.text || '').trim(),
    };
}

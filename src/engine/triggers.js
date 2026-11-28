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
import { attrRoll, attrName, conditions, putCondition, isStunned } from './effects.js';
import { onlyMatches } from './homebrew.js';
import { canPay, pay, costWords } from './economy.js';
import { pool } from './lookup.js';
import { signed } from '../core/text.js';
import { startCountdown, summon, endFight } from './scenario.js';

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

/**
 * Run every trigger of stage `stage`. ctx: { subject, other, w, vars, name (a condition's) } plus what effects change:
 * mod (number), cancel (bool), damage / armor (numbers or null), defendWith ({ stat, mod } or null).
 * Returns ctx.
 */
export function runTriggers(st, stage, ctx) {
    ctx.mod = ctx.mod || 0;
    if (!st?.combatants?.length) return ctx;
    st._trig = (st._trig || 0) + 1;
    try {
        if (st._trig > 4) return ctx; // a trigger's effect that sets off triggers: a few levels only
        const allowed = st.rules?.reactions?.stages || [];
        for (const x of st.combatants) {
            for (const t of triggersOf(st, x)) {
                if (t.at !== stage || ctx.cancel) continue;
                if (!answers(t, x, ctx)) continue;
                if (stage === 'condition' ? (t.only?.length && !t.only.includes(String(ctx.name || '').toLowerCase())) : (t.only?.length && !onlyMatches(t.only, ctx.w))) continue;
                if (t.reaction) {
                    if (!allowed.includes(stage)) continue;
                    if (x.status !== 'ok' || isStunned(x)) continue;
                } else if (!['ok', 'down'].includes(x.status) && stage !== 'down') continue;
                const k = useKey(t);
                if (t.perTurn && (Number(x.trigTurn?.[k]) || 0) >= t.perTurn) continue;
                if (t.perFight && (Number(x.trigFight?.[k]) || 0) >= t.perFight) continue;
                const other = x === ctx.subject ? ctx.other : ctx.subject;
                const vars = { ...formulaVars(x), ...(other ? pairVars(x, other) : {}), ...rollVars(st, x.lastRoll), ...(ctx.vars || {}) };
                if (t.if && !num(t.if, vars, 0)) continue;
                if (t.cost && !canPay(st.rules, x, t.cost)) continue;
                const spend = Object.entries(t.pay || {}).map(([name, f]) => ({ name, p: pool(x, name), n: Math.max(0, Math.round(num(f, vars, 0))) }));
                if (spend.some(s => !s.p || s.p.name.toLowerCase() !== spendName(s, t) || (s.p.max > 0 && s.p.cur < s.n))) continue;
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
                    const r = check(st, attrRoll(st, x, t.roll.stat) + mod + (dc !== null && packOf(st).test === 'under' ? -dc : 0), dc !== null && packOf(st).test !== 'under' ? { dc } : {});
                    log(st, `${label}${paidTxt ? ` (${paidTxt})` : ''}: ${attrName(x, t.roll.stat, packOf(st))}${mod ? ` ${signed(mod)}` : ''} ${describeRoll(r)}`);
                    if (!r.success) continue;
                } else log(st, `${label}${paidTxt ? ` (${paidTxt})` : ''}${t.text ? `: ${t.text}` : ''}`);
                applyEffect(st, x, other, t.effect || {}, ctx, vars);
            }
        }
    } finally { st._trig -= 1; }
    return ctx;
}

/**
 * EFFECT KEYS (all optional): mod (formula: added to the event's number, see the stage) · cancel (true) · damage
 * (formula, {DAMAGE}: the damage becomes this) · armor (formula: the armor against this hit) · defendWith ({ stat, mod }:
 * defend with this roll) · strike (true: a blow back at the other one with its best ready weapon) · condition (a rules
 * condition name, or a list) · conditionOn ('self' | 'other', default 'self') · endCondition (a name: it ends, on
 * whoever has it from this one or on itself) · pools ({ <resource>: formula }: + gains, − loses) · hp (formula) ·
 * endFight (text: the fight ends now) · countdown ({ name, turns, effect }: starts one) · summon ({ name, count }) ·
 * text (logged).
 */
function applyEffect(st, x, other, E, ctx, vars) {
    if (E.mod) ctx.mod += Math.round(num(E.mod, vars, 0));
    if (E.cancel) ctx.cancel = true;
    if (E.damage) ctx.damage = Math.max(0, Math.round(num(E.damage, vars, 0)));
    if (E.armor) ctx.armor = Math.max(0, Math.round(num(E.armor, vars, 0)));
    if (E.defendWith?.stat) ctx.defendWith = { stat: E.defendWith.stat, mod: Math.round(num(E.defendWith.mod, vars, 0)), by: x };
    if (E.strike) ctx.strike = x;
    const on = E.conditionOn === 'other' && other ? other : x;
    for (const name of Array.isArray(E.condition) ? E.condition : E.condition ? [E.condition] : []) putCondition(st, x, on, name, { margin: Number(vars.MARGIN) || 0 });
    if (E.endCondition) {
        const n = String(E.endCondition).toLowerCase();
        for (const c of st.combatants) {
            const gone = conditions(c).filter(y => y.name.toLowerCase() === n && (c === x || y.keptBy === x.id || y.source === x.id));
            if (gone.length) { c.conditions = conditions(c).filter(y => !gone.includes(y)); log(st, `${c.id} is no longer ${gone[0].name}`); }
        }
    }
    for (const [name, f] of Object.entries(E.pools || {})) {
        const p = pool(x, name);
        if (!p) continue;
        const d = Math.round(num(f, vars, 0));
        if (!d) continue;
        const was = p.cur;
        p.set(p.max > 0 ? Math.min(p.max, p.cur + d) : p.cur + d);
        log(st, `${x.id} ${p.name} ${signed(p.cur - was)} → ${p.cur}${p.max > 0 ? `/${p.max}` : ''}`);
    }
    if (E.hp) {
        const d = Math.round(num(E.hp, vars, 0));
        if (d) { const was = x.hp; x.hp = Math.min(x.maxHp, x.hp + d); log(st, `${x.id} HP ${signed(x.hp - was)} → ${x.hp}/${x.maxHp}`); }
    }
    if (E.text) log(st, String(E.text));
    if (E.countdown) startCountdown(st, E.countdown, x);
    if (E.summon) summon(st, E.summon, x);
    if (E.endFight) endFight(st, typeof E.endFight === 'string' ? E.endFight : `${x.id}: ${E.text || 'the fight ends'}`);
}

/** A turn starts for `c`: its per-turn trigger uses count again. */
export const resetTriggerUses = (c) => { c.trigTurn = {}; };

/** Normalize one trigger (rules hooks / reactions, a macro's or a condition's `on`). null when it has no valid stage. */
export function normalizeTrigger(t, { reaction = false } = {}) {
    if (!t || typeof t !== 'object') return null;
    const at = String(t.at || '').trim();
    if (!STAGES.includes(at)) return null;
    const words = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(x => String(x).trim().toLowerCase()).filter(Boolean);
    const E = t.effect && typeof t.effect === 'object' ? t.effect : {};
    const R = t.roll && typeof t.roll === 'object' && String(t.roll.stat || '').trim() ? { stat: String(t.roll.stat).trim(), mod: String(t.roll.mod ?? ''), dc: String(t.roll.dc ?? '') } : null;
    return {
        name: String(t.name || '').trim(),
        at,
        who: ['self', 'other', 'ally', 'enemy', 'any'].includes(t.who) ? t.who : 'self',
        only: words(t.only),
        if: String(t.if ?? '').trim(),
        reaction: t.reaction === true || reaction,
        cost: String(t.cost ?? '').trim(),
        pay: t.pay && typeof t.pay === 'object' ? Object.fromEntries(Object.entries(t.pay).map(([k, v]) => [String(k).trim(), String(v ?? '')])) : {},
        perTurn: Math.max(0, Math.floor(Number(t.perTurn) || 0)),
        perFight: Math.max(0, Math.floor(Number(t.perFight) || 0)),
        roll: R,
        effect: structuredClone(E),
        text: String(t.text || '').trim(),
    };
}

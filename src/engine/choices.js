/**
 * A player's choice in the middle of a step: react or not (rules.reactions.ask, or a trigger's own `ask`), and what a
 * roll's left-over symbols buy (rules.spend). Only user-controlled combatants are asked; LLM-controlled ones act on
 * their own (reactions fire, symbols are spent in list order).
 *
 * How a step waits: the step (a queue task, or the answer to a defense) runs as a "unit". Before it runs, the fight's
 * state is kept; every die it rolls is recorded. When a question comes up that has no answer yet, the unit stops, the
 * state goes back to how it was before the unit, and st.pending = { type: 'react' | 'spend', …the question, unit, dice,
 * answers }. Answering adds the answer and runs the unit again from its start, with the same dice: everything before
 * the question happens exactly as it did, the stored answers are given in order, and the rest of the step runs on.
 * All of it is plain JSON in the fight's state, so it survives a reload, and undo goes back to before the step.
 */
import { startTape, stopTape } from './dice.js';
import { costWords } from './economy.js';
import { signed } from '../core/text.js';

class Pause {
    constructor(q) { this.q = q; }
}

/** Is this trigger `t` of `x` the player's choice? */
export function askFirst(st, x, t) {
    if (!st?._choice || x?.controller !== 'user') return false;
    if (t.ask === true) return true;
    if (t.ask === false) return false;
    return !!t.reaction && !!st.rules?.reactions?.ask;
}

/** May the fight ask anything at all? (a user-controlled combatant, and asking turned on somewhere) */
export function wantsChoices(st) {
    // an ability that needs its target's consent: whoever controls the target is asked (the LLM for its own characters)
    if (st?.combatants?.some(c => (c.weapons || []).some(w => w?.hb?.consent))) return true;
    if (!st?.combatants?.some(c => c.controller === 'user')) return false;
    const R = st.rules || {};
    if (R.reactions?.ask || R.spend?.length) return true;
    const asks = (list) => (list || []).some(t => t?.ask === true);
    return asks(R.hooks) || asks(R.reactions?.list) || (R.conditions || []).some(c => asks(c.on))
        || st.combatants.some(c => asks(c.homebrew?.triggers) || (c.conditions || []).some(x => asks(x.on)));
}

/** The next stored answer, or a pause that asks the question. */
function answer(st, q) {
    const C = st._choice;
    if (C.i < C.answers.length) return C.answers[C.i++];
    throw new Pause(q);
}

/** What is happening, in a few words, for the question ("ogre's Club would hit kara by 2"). */
export function eventText(stage, ctx) {
    const s = ctx.subject?.id || '', o = ctx.other?.id || '', w = ctx.w?.name || '';
    const V = ctx.vars || {};
    const by = Number(V.MARGIN) ? ` by ${V.MARGIN}` : '';
    switch (stage) {
        case 'declare': return `${s} goes for ${w || 'an action'}${o && o !== s ? ` on ${o}` : ''}`;
        case 'cast': return `${s} casts ${w}${o && o !== s ? ` on ${o}` : ''}`;
        case 'roll': return `${s} rolled ${w}${by}`;
        case 'hit': return `${o}'s ${w} would hit ${s}${by}`;
        case 'defense': return `${s} defends against ${o}'s ${w}`;
        case 'defended': return `${o}'s ${w} got through to ${s}`;
        case 'damage': return `${o}'s ${w} deals ${V.DAMAGE ?? '?'} to ${s}`;
        case 'damaged': return `${s} took ${V.DAMAGE ?? '?'} from ${o}'s ${w}`;
        case 'condition': return `${s} gets ${ctx.name || 'a condition'}`;
        case 'move': return `${s} moves${o ? ` (from ${o})` : ''}${V.YARDS ? ` ${V.YARDS} yd` : ''}`;
        case 'down': return `${s} goes down`;
        case 'turnStart': return `${s}'s turn starts`;
        case 'turnEnd': return `${s}'s turn ends`;
        case 'countdown': return `${ctx.name || 'a countdown'} goes off`;
        default: return stage;
    }
}

/** What a trigger does, in a few words: its text, or its effect keys. */
export function effectText(t) {
    if (t.text) return t.text;
    const E = t.effect || {};
    const out = [];
    if (E.mod) out.push(/^[+-]?\d+$/.test(String(E.mod).trim()) ? signed(Number(E.mod)) : `+ (${E.mod})`);
    if (E.cancel) out.push('stops it');
    if (E.damage) out.push(`damage becomes ${E.damage}`);
    if (E.armor) out.push(`armor ${E.armor}`);
    if (E.defendWith?.stat) out.push(`defend with ${E.defendWith.stat}`);
    if (E.strike) out.push(E.strike?.roll === false ? 'a blow that lands' : 'an attack');
    if (E.condition) out.push([].concat(E.condition).join(', '));
    if (E.endCondition) out.push(`ends ${E.endCondition}`);
    if (E.ends) out.push(`ends ${[].concat(E.ends).join(', ')} on ${E.conditionOn === 'other' ? 'the other one' : 'itself'}`);
    if (E.hp) out.push(`HP ${E.hp}`);
    for (const [k, v] of Object.entries(E.pools || {})) out.push(`${k} ${v}`);
    if (E.summon) out.push(`summons ${E.summon.name || ''}`.trim());
    if (E.countdown) out.push(`starts ${E.countdown.name || 'a countdown'}`);
    if (E.endFight) out.push('ends the fight');
    return out.join(', ');
}

/** What a trigger costs, as text ("1 reaction, 4 Fatigue, 1 charge · 5/5 left this fight"). */
export function costText(st, t, spend = [], x = null) {
    const k = `${t.src || ''}:${t.name || t.at}`;
    const usedFight = Number(x?.trigFight?.[k] ?? 0) || 0;
    const usedTurn = Number(x?.trigTurn?.[k] ?? 0) || 0;
    const fightTxt = t.perFight ? `1 charge · ${Math.max(0, t.perFight - usedFight)}/${t.perFight} left this fight` : '';
    const turnTxt = t.perTurn && !t.perFight ? `${Math.max(0, t.perTurn - usedTurn)}/${t.perTurn} left this turn` : '';
    return [t.cost ? costWords(st.rules, t.cost) : '', ...spend.filter(s => s.n).map(s => `${s.n} ${s.p.name}`), fightTxt, turnTxt].filter(Boolean).join(', ');
}

/**
 * The player picks one of the reactions `x` may use now (list: [{ t, spend }]), or none: its index, or -1.
 * Asked once for all of x's choices at this moment.
 */
export function askReaction(st, x, stage, ctx, list) {
    const q = {
        type: 'react', owner: x.id, stage, what: eventText(stage, ctx),
        options: list.map(({ t, spend }) => ({ name: t.name || stage, cost: costText(st, t, spend, x), does: effectText(t) })),
    };
    const a = Number(answer(st, q));
    return Number.isInteger(a) && a >= 0 && a < list.length ? a : -1;
}

/**
 * Does `t` agree to `a` using `w` on it (consent)? Asked of whoever controls `t`: the player, or (llm: true) the
 * combat LLM speaking for its character (the screen asks it: ui/consent.js). true = yes.
 */
export function askConsent(st, a, t, w) {
    const q = { type: 'consent', owner: t.id, llm: t.controller !== 'user', by: a.id, ability: w.name, does: w.text || w.notes || '', what: `${a.id} asks ${t.id} to agree to ${w.name}` };
    return answer(st, q) === true;
}

/**
 * The player spends a roll's left-over symbols: options [{ name, symbol, cost, max, text }], left { symbol: n }.
 * Returns { name: times }, kept within what the symbols allow.
 */
export function askSpend(st, x, stage, ctx, options, left) {
    const q = { type: 'spend', owner: x.id, stage, what: eventText(stage, ctx), left: { ...left }, options: options.map(o => ({ name: o.name, symbol: o.symbol, cost: o.cost, max: o.max, text: o.text })) };
    return fitSpend(options, left, answer(st, q));
}

/** Keep a spend answer within the symbols there are (in list order). */
export function fitSpend(options, left, want) {
    const rest = { ...left };
    const out = {};
    for (const o of options) {
        const n = Math.max(0, Math.min(o.max, Math.floor(Number(want?.[o.name]) || 0), Math.floor((rest[o.symbol] || 0) / o.cost)));
        if (n) { out[o.name] = n; rest[o.symbol] -= n * o.cost; }
    }
    return out;
}

/** An LLM-controlled combatant spends: as much as it can, in list order. */
export const autoSpend = (options, left) => fitSpend(options, left, Object.fromEntries(options.map(o => [o.name, o.max])));

const keepOut = ['history', 'rerun', '_choice', '_replay'];

/**
 * Run one unit of work (fn) so a question inside it can pause it. unit: plain JSON naming the work, given back to
 * resume(). Returns true when it paused.
 */
export function runUnit(st, unit, fn) {
    if (st._choice || !wantsChoices(st)) { fn(); return false; }
    const kept = Object.fromEntries(keepOut.map(k => [k, st[k]]));
    const snap = JSON.stringify(Object.fromEntries(Object.entries(st).filter(([k]) => !keepOut.includes(k))));
    const replay = st._replay || null;
    delete st._replay;
    st._choice = { answers: replay?.answers ? [...replay.answers] : [], i: 0 };
    startTape(replay?.dice || []);
    try {
        fn();
        return false;
    } catch (e) {
        if (!(e instanceof Pause)) throw e;
        const dice = stopTape();
        const answers = [...st._choice.answers];
        restore(st, JSON.parse(snap), kept);
        st.pending = { ...e.q, unit, resume: st.pending || null, dice, answers };
        return true;
    } finally {
        stopTape();
        st._choice = null;
        delete st._choice;
    }
}

/** Put the state back to the kept copy. Combatant objects stay the same objects (anything holding one still sees it). */
function restore(st, S, kept) {
    const old = new Map((st.combatants || []).map(c => [c.id, c]));
    S.combatants = (S.combatants || []).map(c => {
        const o = old.get(c.id);
        if (!o) return c;
        for (const k of Object.keys(o)) delete o[k];
        return Object.assign(o, c);
    });
    for (const k of Object.keys(st)) delete st[k];
    Object.assign(st, S);
    for (const [k, v] of Object.entries(kept)) if (v !== undefined && !k.startsWith('_')) st[k] = v;
}

/** Is a choice waiting? */
export const choosing = (st) => ['react', 'spend', 'consent'].includes(st?.pending?.type);

/**
 * The player answers the waiting question (react: an option's index or -1; spend: { name: times }). The unit runs
 * again from its start with the same dice and the answers so far. run(st, unit) does the unit's work.
 */
export function resume(st, value, run) {
    const p = st.pending;
    if (!choosing(st)) return;
    st.pending = p.resume || null;
    st._replay = { dice: p.dice || [], answers: [...(p.answers || []), value] };
    run(st, p.unit);
    delete st._replay;
}

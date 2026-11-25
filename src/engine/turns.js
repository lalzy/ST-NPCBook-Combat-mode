/**
 * Turn flow. The user always drives it:
 *   player ─Next turn→ thinking ─LLM→ review ─Run plan→ running ─(defenses)→ enemyDone ─Next turn→ thinking → review ─Start your turn→ player …
 */
import { byId, log, active, helpless, downThreshold } from './state.js';
import { enqueue, runQueue, finishDefense, checkOver, rearmReactions, afterHpChange } from './resolve.js';
import { tickConditions, addCondition, removeCondition, conditionText } from './effects.js';

/** A user-controlled combatant acts. step = { actor, action, target, weapon, yards, mod } */
export function playerAction(st, step) {
    if (st.phase !== 'player' || st.pending) return;
    const c = byId(st, step.actor);
    if (!active(c) || c.controller !== 'user') return;
    enqueue(st, { t: 'step', step, source: 'player' });
    runQueue(st);
    c.acted = true;
}

/** The user answers a pending defense. */
export function defend(st, defenseName, opts) {
    if (!st.pending) return;
    finishDefense(st, defenseName, opts);
    runQueue(st);
    settleRunning(st);
}

/** Start executing the reviewed plan. */
export function runPlan(st) {
    const rv = st.review;
    st.reactions = (rv.reactions || []).filter(r => !r.off).map(stripReaction);
    rearmReactions(st);
    pushTranscript(st, rv);
    st.review = null;
    st.phase = 'running';
    st.queue = [];
    for (const s of rv.steps.filter(s => !s.off)) {
        enqueue(st, { t: 'step', step: stripStep(s), source: 'plan' });
    }
    runQueue(st);
    settleRunning(st);
}

/** Accept the reviewed reactions and hand the turn to the player. */
export function startPlayerTurn(st) {
    const rv = st.review;
    if (rv) {
        st.reactions = (rv.reactions || []).filter(r => !r.off).map(stripReaction);
        pushTranscript(st, rv);
        st.review = null;
    }
    rearmReactions(st);
    for (const c of st.combatants) c.acted = false;
    st.phase = 'player';
}

function settleRunning(st) {
    if (st.phase === 'running' && !st.pending && !st.queue.length) st.phase = 'enemyDone';
}

/** Close the current turn: its results become the LLM's input. Returns false if not allowed now. */
export function endTurn(st) {
    if (st.pending || !['player', 'enemyDone'].includes(st.phase)) return false;
    const fromPlayer = st.phase === 'player';
    tickConditions(st, fromPlayer ? 'player' : 'enemy');
    st.lastResults = st.turnLog.slice();
    if (st.turnLog.length) st.transcript.push({ who: 'engine', text: st.turnLog.join('\n') });
    st.turnLog = [];
    if (!fromPlayer) st.round += 1;
    st.next = fromPlayer ? 'enemy' : 'player';
    st.phase = 'thinking';
    return true;
}

/** A finishing blow on a helpless foe (down, bound, surrendered): it dies. Works during the player's turn and after the fight. */
export function finishOff(st, id, by = null) {
    const t = byId(st, id);
    if (!helpless(t)) return false;
    const was = t.status;
    t.status = 'dead';
    log(st, `${by ? `${by} finishes off` : 'Finishing blow:'} ${t.id} (${was}) · ${t.id} is dead`);
    if (by) { const a = byId(st, by); if (a) a.acted = true; }
    checkOver(st);
    return true;
}

/** Store the parsed LLM reply for review. */
export function setReview(st, review) {
    st.review = review;
    st.phase = 'review';
}

/** Manual edits from the roster (HP, position, status). */
export function editCombatant(st, id, field, value) {
    const c = byId(st, id);
    if (!c) return;
    if (field === 'hp') {
        const before = c.hp;
        c.hp = Math.trunc(Number(value) || 0);
        log(st, `(edit) ${c.id} HP ${before} → ${c.hp}`);
        if (c.hp > downThreshold(st.rules, c) && c.status === 'down') c.status = 'ok';
        afterHpChange(st, c, before);
        runQueue(st);
    } else if (field === 'fp') {
        const before = c.fp;
        c.fp = Math.trunc(Number(value) || 0);
        log(st, `(edit) ${c.id} FP ${before} → ${c.fp}`);
    } else if (field === 'pos') {
        c.pos = Number(value) || 0;
        log(st, `(edit) ${c.id} position → ${c.pos} yd`);
    } else if (field === 'status') {
        c.status = ['ok', 'down', 'dead', 'fled', 'surrendered', 'bound'].includes(value) ? value : c.status;
        log(st, `(edit) ${c.id} status → ${c.status}`);
    }
    if (st.phase === 'over' && c.status === 'ok') st.phase = st.next === 'enemy' ? 'enemyDone' : 'player';
    checkOver(st);
}

/**
 * Add a condition by hand (for situational effects the engine can't apply on its own).
 * cond = { name, kind: 'stun' | 'buff' | 'debuff' | 'manual', stat, mod, turns }
 */
export function addManualCondition(st, id, cond) {
    const c = byId(st, id);
    if (!c) return;
    const x = addCondition(st, c, { ...cond, source: 'you' });
    log(st, `(edit) ${c.id}: ${conditionText(x)}`);
}

export function removeManualCondition(st, id, i) {
    const c = byId(st, id);
    const x = c ? removeCondition(c, Number(i)) : null;
    if (x) log(st, `(edit) ${c.id}: removed ${x.kind === 'stun' ? 'stun' : x.name}`);
}

function pushTranscript(st, rv) {
    if (rv.narration && rv.narration.trim()) st.transcript.push({ who: 'narrator', text: rv.narration.trim() });
    const steps = (rv.steps || []).filter(s => !s.off).map((s, i) => `${i + 1}. ${stepText(s)}`);
    const reacts = (rv.reactions || []).filter(r => !r.off).map(reactionText);
    const parts = [];
    if (steps.length) parts.push(`Plan:\n${steps.join('\n')}`);
    if (reacts.length) parts.push(`Reactions:\n${reacts.join('\n')}`);
    if (parts.length) st.transcript.push({ who: 'plan', text: parts.join('\n') });
}

export function stepText(s) {
    return [s.actor, s.action, s.target && `→ ${s.target}`, s.weapon && `with ${s.weapon}`, s.yards && `${s.yards} yd`].filter(Boolean).join(' ');
}

const DEFENSE_VERB = { dodge: 'dodges', block: 'blocks', parry: 'parries', none: "doesn't defend" };
const ACTION_VERB = { attack: 'attacks', cast: 'casts', move: 'moves closer', retreat: 'backs off', aim: 'takes aim', ready: 'readies', hold: 'holds its ground', flee: 'flees', surrender: 'surrenders' };

/** A reaction in plain words: "Seraphina: when attacked, dodges." */
export function reactionSentence(r, st) {
    const who = (id) => { const c = id && st?.combatants?.find(x => x.id === id); return c ? (c.name === c.id || /#/.test(c.id) ? c.id : c.name) : id; };
    const name = r.actor ? who(r.actor) : 'Nobody picked yet';
    const other = r.target ? who(r.target) : null;
    const when = {
        if_attacked: `when ${other ? `${other} attacks` : 'attacked'}`,
        if_retreats: `when ${other || 'an opponent'} backs away`,
        if_approached: `when ${other || 'an opponent'} comes closer`,
        if_ally_down: 'when one of its allies goes down',
        if_hp_below: `when its HP drops below ${r.value ?? '?'}`,
    }[r.trigger] || String(r.trigger || '?').replace(/_/g, ' ');
    const verb = DEFENSE_VERB[r.action] || ACTION_VERB[r.action] || `${String(r.action || '?').replace(/_/g, ' ')}s`;
    const detail = r.arg ? (DEFENSE_VERB[r.action] || r.action === 'attack' ? ` with ${r.arg}` : ` ${r.arg}`) : '';
    return `${name}: ${when}, ${verb}${detail}.`;
}

export function reactionText(r) {
    const trig = r.trigger === 'if_hp_below' ? `if HP below ${r.value}` : r.trigger.replace('if_', 'if ').replace('_', ' ');
    return `${r.actor} ${trig}${r.target ? ` (${r.target})` : ''} → ${r.action}${r.arg ? ` ${r.arg}` : ''}`;
}

const stripStep = ({ actor, action, target, weapon, yards, mod }) => ({ actor, action, target: target || null, weapon: weapon || null, yards: yards || null, mod: mod || 0 });
const stripReaction = ({ actor, trigger, value, action, arg, target }) => ({ actor, trigger, value: value ?? null, action, arg: arg || '', target: target || null, fired: false });

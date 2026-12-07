/**
 * Turn flow. The user always drives it:
 *   player ─Next turn→ thinking ─LLM→ review ─Run plan→ running ─(defenses)→ enemyDone ─Next turn→ thinking → review ─Start your turn→ player …
 */
import { byId, log, active, helpless, downThreshold } from './state.js';
import { enqueue, runQueue, answerDefense, answerChoice, checkOver, rearmReactions, afterHpChange, spendFrom, fatigueCheck, execStep, runExpire } from './resolve.js';
import { tickConditions, addCondition, removeCondition, conditionText, startOwnTurn, noteLiveConditions } from './effects.js';
import { putInPosture } from './posture.js';
import { resetUse } from './economy.js';
import { runTriggers, resetTriggerUses } from './triggers.js';
import { tickCountdowns, tickSummons, startCountdown } from './scenario.js';
import { tickZones } from './area.js';
import { pool, canAfford, findWeapon, countsUp, shownValue, actionLabel, effectOf } from './lookup.js';
import { evalFormula, formulaVars } from '../core/formula.js';
import { applySituations, effectiveWeapon } from './abilityRules.js';
import { turnHpRolls, healedHpRolls } from './dying.js';
import { byInitiative, advance } from './initiative.js';
import { space } from './space.js';
import { bindFight } from './vars.js';
import { tickHydraHeads } from './wounds.js';

/** Is `c` one of the combatants taking this turn? (turn order: the current turn's ids; by side: everyone) */
export const inTurn = (st, c) => !Array.isArray(st.turnIds) || st.turnIds.includes(c.id);

/**
 * Dormant sunlight weakness hook: does NOTHING unless NPC Book - Travel is installed and reports direct sunlight.
 * When active, any combatant with `sunlight-weakness` (Vampires) burns to ash and dies.
 */
export function tickSunlightWeakness(st, c) {
    const travel = globalThis.window?.NPCBookTravel;
    if (!travel || typeof travel.isSunlight !== 'function') return;
    if (!c || !['ok', 'down'].includes(c.status)) return;
    if (!(c.homebrew?.list || []).some(e => e.name === 'sunlight-weakness')) return;
    if (!travel.isSunlight(st, c)) return;
    c.status = 'dead';
    c.hp = -Math.max(1, Number(c.maxHp) || 1);
    c.corpse = 'destroyed';
    log(st, `${c.id} is caught in direct sunlight and burns to ash!`);
}

/** These combatants' turn starts: "until its next turn" effects end, defenses and per-weapon attacks count from zero. */
export function beginTurn(st, list) {
    bindFight(st);
    for (const c of list) {
        startOwnTurn(st, c);
        tickHydraHeads(st, c);
        tickSunlightWeakness(st, c);
        c.defUsed = {};
        c.attacksBy = {};
        c.usesTurn = {};
        resetTriggerUses(c);
    }
    // triggers at the start of their turn (rules hooks, macros' and conditions' `on`)
    // (queued, so a player's choice in them can pause: choices.js)
    for (const c of list) if (st.phase !== 'over') { enqueue(st, { t: 'trigger', stage: 'turnStart', subject: c.id }); runQueue(st); }
}

/** A user-controlled combatant acts. step = { actor, action, target, weapon, yards, mod } */
export function playerAction(st, step) {
    bindFight(st);
    if (st.phase !== 'player' || st.pending) return;
    const c = byId(st, step.actor);
    if (!active(c) || c.controller !== 'user' || !inTurn(st, c)) return;
    enqueue(st, { t: 'step', step, source: 'player' });
    runQueue(st);
    (byId(st, c.id) || c).acted = true;
}

/** The user answers a pending defense. */
export function defend(st, defenseName, opts) {
    bindFight(st);
    if (st.pending?.type !== 'defend' && !(st.pending && !st.pending.type)) return;
    if (!st.pending.type) st.pending.type = 'defend';
    answerDefense(st, defenseName, opts);
    runQueue(st);
    settleRunning(st);
}

/** The user answers a reaction choice (an option's index, -1 for none) or a spend ({ option: times }). */
export function choose(st, value) {
    bindFight(st);
    answerChoice(st, value);
    runQueue(st);
    settleRunning(st);
}

/** Start executing the reviewed plan. */
export function runPlan(st) {
    bindFight(st);
    // kept so the turn can be run again with fresh rolls, or planned again (rerunTurn / replanTurn)
    { const { history, rerun, ...rest } = st; st.rerun = JSON.stringify(rest); }
    const rv = st.review;
    rearmReactions(st);
    pushTranscript(st, rv);
    st.review = null;
    st.phase = 'running';
    st.queue = [];
    for (const c of st.combatants) if (c.controller === 'llm') { resetUse(st.rules, c, Number(c.owed) || 0); c.owed = 0; }
    beginTurn(st, st.combatants.filter(c => c.controller === 'llm' && inTurn(st, c)));
    // with a turn order, the plan runs in that order: each combatant's steps when its place comes (its own in the order
    // planned), whatever order the LLM wrote them in
    const order = Array.isArray(st.turnIds) ? st.turnIds : null;
    const rank = (s) => { const i = order ? order.indexOf(s.actor) : -1; return i < 0 ? Infinity : i; };
    const steps = rv.steps.filter(s => !s.off).map((s, i) => ({ s, i })).sort((x, y) => (order ? rank(x.s) - rank(y.s) : 0) || x.i - y.i).map(x => x.s);
    for (const s of steps) {
        enqueue(st, { t: 'step', step: stripStep(s), source: 'plan' });
    }
    runQueue(st);
    settleRunning(st);
}

/** Accept the reviewed narration (if any) and hand the turn to the player. */
export function startPlayerTurn(st) {
    bindFight(st);
    const rv = st.review;
    if (rv) {
        pushTranscript(st, rv);
        st.review = null;
    }
    rearmReactions(st);
    // only your side's actions come back: the LLM's side keeps what it left unused on its own turn (its reactions pay from it)
    for (const c of st.combatants) { c.acted = false; if (c.controller === 'user') { resetUse(st.rules, c, Number(c.owed) || 0); c.owed = 0; } }
    beginTurn(st, st.combatants.filter(c => c.controller === 'user' && inTurn(st, c)));
    st.phase = 'player';
}

function settleRunning(st) {
    if (st.phase === 'running' && !st.pending && !st.queue.length) st.phase = 'enemyDone';
}

/** Close the current turn: its results become the LLM's input. Returns false if not allowed now. */
export function endTurn(st) {
    bindFight(st);
    if (st.pending || !['player', 'enemyDone'].includes(st.phase)) return false;
    const fromPlayer = st.phase === 'player';
    const side = fromPlayer ? 'player' : 'enemy';
    // an extra turn when turns go by side (bonusTurn): only those who have it
    const ids = (byInitiative(st) || st.bonusTurn) && Array.isArray(st.turnIds) ? [...st.turnIds] : null;
    const enders = st.combatants.filter(c => (ids ? ids.includes(c.id) : c.side === side));
    for (const c of enders) runTriggers(st, 'turnEnd', { subject: c });
    // damage over time (poisoned, bleeding…) and conditions counting down (lasting abilities kept up by paying again)
    tickConditions(st, side, ids, (c, before) => {
        // healed (conditions[].perTurn): back on its feet above the down threshold; else what being hurt does
        if (c.hp > before) { healedHpRolls(st, c); if (c.status === 'down' && c.hp > downThreshold(st.rules, c)) { c.status = 'ok'; log(st, `${c.id} is back on their feet`); } }
        else afterHpChange(st, c, before);
        runQueue(st);
    }, (c, x) => maintainPays(st, x));
    expire(st);
    // Fatigue gained or lost over the turn (Poisoned…): its bands follow
    for (const c of st.combatants) if (c.status === 'ok') fatigueCheck(st, c);
    noteLiveConditions(st);
    // charged abilities held ready (macro deliver with turns) run out
    for (const c of enders) {
        if (!Array.isArray(c.charges) || !c.charges.length) continue;
        c.charges = c.charges.filter(x => { if (!x.left) return true; x.left -= 1; if (x.left > 0) return true; log(st, `${c.id}: ${x.weapon} fades unused`); return false; });
    }
    // low-HP rolls made on the character's own turn (death saves, waking up…)
    for (const c of enders) if (st.phase !== 'over') turnHpRolls(st, c);
    checkOver(st);
    st.turnNo = (Number(st.turnNo) || 0) + 1;
    // an extra turn (attack field extraTurn: Stop-time): those who have one go again before anyone else
    const again = st.phase !== 'over' ? enders.filter(c => active(c) && Number(c.extraTurns) > 0) : [];
    for (const c of again) c.extraTurns -= 1;
    if (again.length) log(st, `${again.map(c => c.id).join(', ')} take${again.length === 1 ? 's' : ''} another turn`);
    const bonus = !!st.bonusTurn;
    if (bonus) { delete st.bonusTurn; delete st.turnIds; }
    const round = st.round;
    if (st.phase !== 'over') {
        if (ids && !bonus) {
            if (again.length) st.init.script.splice(st.init.pos, 0, ...again.map(c => c.id));
            advance(st);
        } else if (again.length) {
            st.turnIds = again.map(c => c.id);
            st.bonusTurn = true;
            st.next = fromPlayer ? 'player' : 'enemy';
        } else {
            // a round is both sides' turns: it is over when the side that didn't start it ends its turn
            if (side !== (st.firstSide || 'player')) st.round += 1;
            st.next = fromPlayer ? 'enemy' : 'player';
        }
    }
    // a round went by: countdowns go down, and the ones at 0 go off
    if (st.phase !== 'over' && st.round !== round) { tickZones(st); checkOver(st); if (st.phase !== 'over') { tickSummons(st); tickCountdowns(st); checkOver(st); } }
    if (st.phase === 'over') return true; // the end-of-turn lines stay on screen with the result
    st.lastResults = st.turnLog.slice();
    if (st.turnLog.length) st.transcript.push({ who: 'engine', text: st.turnLog.join('\n') });
    st.turnLog = [];
    st.phase = 'thinking';
    return true;
}

/**
 * Conditions that ran out with an onExpire (rules.conditions[].onExpire: flesh rotted away): the one who had it dies
 * (leaving that corpse) and what `rise` names rises from it, on the side of the one who put the condition on.
 */
function expire(st) {
    const list = st.expired || [];
    delete st.expired;
    for (const E of list) {
        runExpire(st, E);
    }
}

/** A lasting effect ran out: its caster pays its maintenance (if it can and is still fighting) and it goes on. */
function maintainPays(st, x) {
    const M = x.maintain;
    const caster = byId(st, M.caster);
    if (!caster || !active(caster)) return false;
    const pl = pool(caster, M.resource);
    const cost = Math.max(0, Math.round(evalFormula(M.cost, formulaVars(caster)) ?? 0));
    if (cost && pl.max > 0 && !canAfford(caster, { cost, resource: M.resource }, st)) { log(st, `${caster.id} can't pay to keep up ${x.name}`); return false; }
    if (cost && pl.max > 0) spendFrom(st, caster, pl, cost, `keeping up ${x.name}`);
    x.turns = Math.max(1, Number(M.duration) || 1);
    return true;
}

/**
 * Run the last enemy turn again from the same plan, with new rolls (the user's choice, e.g. while testing). The state
 * from before the plan ran comes back, then the plan runs again under the same rules (actions a turn and all).
 * Returns the new state, or `st` when there is nothing to run again.
 */
export function rerunTurn(st) {
    bindFight(st);
    if (!st.rerun || st.pending || !['enemyDone', 'over'].includes(st.phase)) return st;
    const prev = JSON.parse(st.rerun);
    prev.history = st.history || [];
    prev.turnLog = [...(prev.turnLog || []), '(enemy turn run again)'];
    runPlan(prev);
    return prev;
}

/** Go back to before the last enemy plan ran and ask the LLM for a new plan. Returns the new state (phase thinking). */
export function replanTurn(st) {
    bindFight(st);
    if (!st.rerun || st.pending || !['enemyDone', 'over'].includes(st.phase)) return st;
    const prev = JSON.parse(st.rerun);
    prev.history = st.history || [];
    prev.review = null;
    prev.phase = 'thinking';
    return prev;
}

/**
 * Let time pass (long casts, waiting): up to `n` turns go by with nobody acting except those concentrating on a cast,
 * which goes on by itself. Stops early when a cast goes off, the fight ends or something needs the user. The user's
 * choice during their own turn; the rules' skipTurnsMax caps it. Returns the turns that passed.
 */
export function skipTurns(st, n) {
    bindFight(st);
    const max = Number(st.rules.skipTurnsMax) || 0;
    if (st.phase !== 'player' || st.pending || !(max > 0)) return 0;
    const want = Math.max(1, Math.min(max, Math.floor(Number(n) || 1)));
    let done = 0;
    log(st, `Time passes (up to ${want} turn${want === 1 ? '' : 's'}): only casts in progress go on`);
    while (done < want && st.phase !== 'over' && !st.pending) {
        const casting = st.combatants.filter(c => active(c) && c.charging);
        for (const c of casting) {
            const ch = c.charging;
            const w = findWeapon(c, ch.weapon);
            const need = w ? Number(effectiveWeapon(st, c, w, ch.power).castTime) || 0 : 0;
            if (ch.done + 1 < need) { ch.done += 1; ch.turn = -1; continue; } // concentrating, quietly
            execStep(st, { actor: c.id, action: 'cast', weapon: ch.weapon, target: ch.target, location: ch.location, power: ch.power }, 'reaction');
        }
        runQueue(st);
        tickConditions(st, 'player', null, (c, before) => { afterHpChange(st, c, before); runQueue(st); }, (c, x) => maintainPays(st, x));
        tickConditions(st, 'enemy', null, (c, before) => { afterHpChange(st, c, before); runQueue(st); }, (c, x) => maintainPays(st, x));
        for (const c of st.combatants) if (st.phase !== 'over') turnHpRolls(st, c);
        st.turnNo = (Number(st.turnNo) || 0) + 2;
        st.round += 1;
        done += 1;
        checkOver(st);
        // a cast went off (nobody is charging that was before), or nobody is casting at all: stop
        if (!casting.length || casting.some(c => !c.charging)) break;
    }
    for (const c of st.combatants) if (c.charging) { const w = findWeapon(c, c.charging.weapon); log(st, `${c.id} is still casting ${c.charging.weapon} (${c.charging.done}/${w ? effectiveWeapon(st, c, w, c.charging.power).castTime : '?'} turns)`); }
    log(st, `${done} turn${done === 1 ? '' : 's'} passed`);
    return done;
}

/** Switch a fight-wide situation (weather, mana…) on or off. */
export function setSituation(st, name, on) {
    bindFight(st);
    const all = (st.rules.situations || []).map(x => x.name);
    if (!all.includes(name)) return;
    const now = new Set(Array.isArray(st.situations) ? st.situations : (st.rules.situations || []).filter(x => x.on).map(x => x.name));
    if (on) now.add(name); else now.delete(name);
    st.situations = [...now];
    applySituations(st);
    log(st, `(situation) ${name} ${on ? 'on' : 'off'}`);
}

/** A finishing blow on a helpless foe (down, bound, surrendered): it dies. Works during the player's turn and after the fight. */
export function finishOff(st, id, by = null) {
    bindFight(st);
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
    bindFight(st);
    st.review = review;
    st.phase = 'review';
}

/** Manual edits from the roster (HP, position, status). */
export function editCombatant(st, id, field, value) {
    bindFight(st);
    const c = byId(st, id);
    if (!c) return;
    if (field === 'hp') {
        const before = c.hp;
        c.hp = Math.trunc(Number(value) || 0);
        log(st, `(edit) ${c.id} HP ${before} → ${c.hp}`);
        if (c.hp > before) healedHpRolls(st, c);
        if (c.hp > downThreshold(st.rules, c) && c.status === 'down') c.status = 'ok';
        afterHpChange(st, c, before);
        runQueue(st);
    } else if (field === 'fp') {
        const before = c.fp;
        // a resource that counts up is typed as what was used (Fatigue gained): what is left is the max minus it
        const name = c.fpName || 'FP';
        c.fp = countsUp(st.rules, name, c) ? c.maxFp - Math.trunc(Number(value) || 0) : Math.trunc(Number(value) || 0);
        log(st, `(edit) ${c.id} ${name} ${shownValue(st.rules, name, before, c.maxFp, c)} → ${shownValue(st.rules, name, c.fp, c.maxFp, c)}`);
        fatigueCheck(st, c);
    } else if (field === 'pos') {
        c.pos = space().parsePos(value);
        log(st, `(edit) ${c.id} position → ${space().posText(c.pos)}`);
    } else if (field === 'posture') {
        // set by hand: no cost
        if (putInPosture(st.rules, c, value)) log(st, `(edit) ${c.id} posture → ${c.posture.name}`);
    } else if (field === 'status') {
        c.status = ['ok', 'down', 'dead', 'fled', 'surrendered', 'bound'].includes(value) ? value : c.status;
        log(st, `(edit) ${c.id} status → ${c.status}`);
    }
    if (st.phase === 'over' && c.status === 'ok') st.phase = st.next === 'enemy' ? 'enemyDone' : 'player';
    noteLiveConditions(st);
    checkOver(st);
}

/**
 * Add a condition by hand (for situational effects the engine can't apply on its own).
 * cond = { name, kind: 'stun' | 'buff' | 'debuff' | 'manual', stat, mod, turns }
 */
export function addManualCondition(st, id, cond) {
    bindFight(st);
    const c = byId(st, id);
    if (!c) return;
    const x = addCondition(st, c, { ...cond, source: 'you', ...(cond.kind === 'stun' && Number.isFinite(Number(st.rules.stun?.defense)) ? { defMod: Number(st.rules.stun.defense) } : {}) });
    log(st, `(edit) ${c.id}: ${conditionText(x)}`);
}

export function removeManualCondition(st, id, i) {
    bindFight(st);
    const c = byId(st, id);
    const x = c ? removeCondition(c, Number(i)) : null;
    if (x) log(st, `(edit) ${c.id}: removed ${x.kind === 'stun' ? 'stun' : x.name}`);
}

function pushTranscript(st, rv) {
    for (const x of rv.countdowns || []) startCountdown(st, x); // deadlines the LLM's reply set
    if (rv.narration && rv.narration.trim()) st.transcript.push({ who: 'narrator', text: rv.narration.trim() });
    const steps = (rv.steps || []).filter(s => !s.off).map((s, i) => `${i + 1}. ${stepText(s)}`);
    if (steps.length) st.transcript.push({ who: 'plan', text: `Plan:\n${steps.join('\n')}` });
}

export function stepText(s) {
    return [s.actor, s.action, s.spot !== null && s.spot !== undefined ? `→ a spot ${s.spot} yd toward ${s.target || 'the foe'}` : s.targets?.length > 1 ? `→ ${s.targets.join(', ')}` : s.target && `${s.dir === '-' ? 'away from' : '→'} ${s.target}`, s.location && `at the ${s.location}`, s.weapon && `with ${s.weapon}`, s.ammo && `loading ${s.ammo}`, s.power && `power ${s.power}`, s.spot === undefined && s.yards && `${s.yards} yd`].filter(Boolean).join(' ');
}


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
        if_asked_consent: 'when asked to agree to a sacrifice',
        if_hp_below: `when its HP drops below ${r.value ?? '?'}`,
    }[r.trigger] || String(r.trigger || '?').replace(/_/g, ' ');
    // a defense of the pack ("defends: Dodge"), no defense, or an action of the rules by its label
    const defense = (st?.pack?.defense?.names || []).find(n => String(n).toLowerCase() === String(r.action || '').toLowerCase());
    const verb = r.action === 'none' ? "doesn't defend" : r.action === 'agree' || r.action === 'refuse' ? `${r.action}s` : defense ? `defends: ${defense}` : `${st?.rules ? actionLabel(st.rules, r.action) : String(r.action || '?').replace(/_/g, ' ')}`;
    const detail = r.arg ? (defense || effectOf(st?.rules || {}, r.action)?.effect === 'attack' ? ` with ${r.arg}` : ` ${r.arg}`) : '';
    return `${name}: ${when}, ${verb}${detail}.`;
}


const stripStep = ({ actor, action, target, targets, weapon, yards, spot, mod, location, power, posture, dir, ammo }) => ({ actor, action, target: target || null, weapon: weapon || null, yards: yards || null, mod: mod || 0, location: location || null, ...(Number(power) > 0 ? { power: Number(power) } : {}), ...(posture ? { posture } : {}), ...(dir === '-' ? { dir } : {}), ...(ammo ? { ammo } : {}), ...(spot !== null && spot !== undefined && spot !== '' ? { spot: Number(spot) } : {}), ...(Array.isArray(targets) && targets.length ? { targets: [...targets] } : {}) });

/**
 * The rules engine. Everything mutates the combat state and writes lines to st.turnLog.
 * Work is a queue of tasks so an attack on a user-controlled combatant can pause for the
 * user's defense choice (st.pending) and resume afterwards.
 */
import { endFight, summon } from './scenario.js';
import { signed, norm } from '../core/text.js';
import { pickAmmo, ammoChoice, ammoLeft, loadAmmo } from './ammo.js';
import { rollDice, rollDie, sum } from './dice.js';
import { check, describeRoll, packOf, defenseActions, statMod, rollVars, lastRollOf } from './system.js';
import { byId, log, active, helpless, sideOut, deathThreshold, downThreshold } from './state.js';
import { dist, distTo, posText, opponents, nearestOpponent, moveToward, moveAway, moveTo, inReach, clampYards, spotPos, spotOf, spotInReach } from './geometry.js';
import { emit, collect, firstOf } from './hooks.js';
import { defenseWeapon, effectOf, findWeapon, findSkill, pickWeapon, pickAbility, findDefense, bestDefense, allowedDefenses, usableDefenses, againMod, defenseKind, isReady, weaponKey, reachText, weaponsOnly, costsOf, shortOf, canAfford, pool, payVerb, poolText, fpText } from './lookup.js';
import { evalFormula, formulaVars, pairVars } from '../core/formula.js';
import { locationsOn, findLocation, randomLocation, locationMult, locationCap, locationArmor } from './locations.js';
import { effectiveWeapon, blockedBy, resistCapOf, maintainOf } from './abilityRules.js';
import { locationWound, injuryRolls, startBleeding, pushes, handsOf, knockedDown } from './wounds.js';
import { areaAttack, hasArea } from './area.js';
import { chargesOf, chargeTargets } from './multi.js';
import { findPosture, postureCost, postureEntry, postureText } from './posture.js';
import { economyOf, readCost, stepCost, pay, refund, grant, canPay, costWords, leftText, noneLeftText, lowerCost } from './economy.js';
import { handsMode, handsFor, heldName, handOf, takeInHand, takeInOffHand, dropFromHand, shieldsOf } from './held.js';
import { fxOf, aimOf, helpfulOf, defendable, isStunned, condMod, effDr, effMove, resists, applyEffect, rearm, attrValue, attrRoll, attrName, addCondition, conditions, useUp, stunTarget, putCondition, endConditions, fixation, bearings, diceFormula, diceMod, noteLiveConditions, poolOpts, condParts } from './effects.js';
import { actHpRolls, hitHpRolls, healedHpRolls, downedHpRolls } from './dying.js';
import { immunityTo, damageTakenMult, phaseBlock, scopedDice, attackKeywords, levelOf, formOf, cantDealTo, onlyMatches, actionCostFor } from './homebrew.js';
import { runTriggers } from './triggers.js';
import { runUnit, resume, choosing } from './choices.js';
import { onDamaged, disarm } from './effects.js';

/**
 * A home-brew immunity ({{immunity cold}}…) stops a hit from the other side, and combatants in different phases
 * (insubstantial…) can't touch each other at all: logged, true when it did.
 */
export function immune(st, a, t, w) {
  const ph = phaseBlock(a, t, w);
  if (ph) { log(st, `${ph}: ${w.name} has no effect on ${t.id}`); return true; }
  if (!a || !t || a.side === t.side) return false;
  // with damage effects each part is judged on its own (applyDamage): the hit is stopped only when every part is
  if (damageParts(w).length && fxOf(w) === 'damage') {
    const ws = [...(w.damage ? [primaryOf(w)] : []), ...damageParts(w).map(p => partOf(st, a, w, p))];
    const ks = ws.map(x => immunityTo(t, x) || (cantDealTo(a, x) ? 'x' : ''));
    if (ks.some(k => !k)) return false;
    log(st, `${t.id} is immune to every part of it: ${w.name} has no effect`);
    return true;
  }
  const k = immunityTo(t, w);
  if (!k) return false;
  log(st, `${t.id} is immune to ${k === '*' ? 'it' : k}: ${w.name} has no effect`);
  return true;
}

/**
 * A condition that stops whole hits (conditions[].blocksHits: a magic shield): the next hit from the other side does
 * nothing at all (no damage, no conditions), and one of its hits is used up; at 0 the condition is gone. True when it did.
 */
export function warded(st, a, t, w) {
  if (!a || !t || a === t || a.side === t.side) return false;
  const x = conditions(t).find(y => Number(y.blocksHits) > 0);
  if (!x) return false;
  x.blocksHits -= 1;
  log(st, `${t.id}'s ${x.name} stops ${a.id}'s ${w.name}${x.blocksHits > 0 ? ` (${x.blocksHits} more)` : ' and is gone'}`);
  if (!(x.blocksHits > 0)) t.conditions = conditions(t).filter(y => y !== x);
  return true;
}

/** A hit that never lands: an immunity or phase (immune), or a condition that stops it (warded). */
export const stopsHit = (st, a, t, w) => immune(st, a, t, w) || warded(st, a, t, w);

/** The state of `c`'s corpse ('' = it left none, or isn't dead): its own (the corpse effect), else the rules'. */
export const corpseOf = (st, c) => (c?.status === 'dead' ? String(c.corpse || st.rules?.corpseState || '').toLowerCase() : '');

/** A hit's corpse field: the corpse of the one it hit is now in that state (burned to ash: destroyed). */
function setCorpse(st, t, state, w) {
  if (corpseOf(st, t) === state) return;
  t.corpse = state;
  log(st, `${t.id}'s corpse: ${state} (${w.name})`);
}

/** The creature `w` (an animate ability) raises from `c`'s corpse, or '' when its corpse can't be raised. */
export function animateAs(st, c, w) {
  const state = corpseOf(st, c);
  return (state && (w.hb?.animate || []).find(x => x.state === state)?.name) || '';
}

/**
 * Animate (attack field `animate`): a corpse rises as the Bestiary creature its state names, on the user's side, until
 * it is killed (no time limit). One at a time from a corpse: once the risen one is killed, the corpse can rise again.
 */
function animateCorpse(st, a, t, w) {
  if (t.status !== 'dead') { log(st, `${w.name}: ${t.id} is not a corpse · nothing happens`); return; }
  const name = animateAs(st, t, w);
  if (!name) { log(st, `${w.name}: ${t.id}'s corpse ${corpseOf(st, t) ? `is ${corpseOf(st, t)}` : 'is gone'} and can't be raised`); return; }
  const was = t.risen ? byId(st, t.risen) : null;
  if (was && ['ok', 'down'].includes(was.status)) { log(st, `${w.name}: ${t.id}'s corpse already walks (${was.id})`); return; }
  const [c] = summon(st, { name, count: 1, turns: 0 }, a);
  if (!c) return;
  c.pos = t.pos;
  c.raisedFrom = t.id;
  t.risen = c.id;
  log(st, `${t.id}'s ${corpseOf(st, t)} corpse rises as ${c.id}`);
}

/**
 * A guardian (an effect with `guards`) on the target's side stands in the way: an active one strictly between the
 * attacker and its target on the line (same direction, nearer) is attacked instead. Allies in front of it, or beside
 * it, are not covered. Returns the guardian, or null.
 */
export function guardianFor(st, a, t) {
  if (!a || !t || a === t || a.side === t.side) return null;
  const d = (Number(t.pos) || 0) - (Number(a.pos) || 0);
  if (!d) return null;
  return st.combatants.filter(g => g !== t && g.side === t.side && g.status === 'ok' && g.homebrew?.guards)
    .filter(g => { const e = (Number(g.pos) || 0) - (Number(a.pos) || 0); return Math.sign(e) === Math.sign(d) && Math.abs(e) < Math.abs(d); })
    .sort((p, q) => Math.abs(p.pos - a.pos) - Math.abs(q.pos - a.pos))[0] || null;
}

// ── queue ──────────────────────────────────────────────────────────────

export function enqueue(st, task) { st.queue.push(task); }
function enqueueNow(st, tasks) { st.queue.unshift(...tasks); }

/** Run queued tasks until the queue is empty, a defense is needed, or the fight is over. */
export function runQueue(st) {
  while (st.queue.length && !st.pending && st.phase !== 'over') {
    const task = st.queue.shift();
    // a task is a unit a player's choice can pause and run again (choices.js)
    runUnit(st, { t: 'task', task }, () => runTask(st, task));
    noteLiveConditions(st);
    checkOver(st);
  }
  noteLiveConditions(st);
}

function runTask(st, task) {
  if (task.t === 'step') { execStep(st, task.step, task.source || 'plan'); emit('step', st, task.step, task.source || 'plan'); }
  else if (task.t === 'reaction') execReaction(st, task);
  else if (task.t === 'trigger') { const c = byId(st, task.subject); if (c) runTriggers(st, task.stage, { subject: c }); }
  else if (task.t === 'charge') runCharge(st, task);
}

/** One charge of an ability with charges (multi.js), at its own target. */
function runCharge(st, { actor, w, target, n, step }) {
  const a = byId(st, actor);
  if (!a || !active(a)) return;
  const t = abilityTarget(st, a, w, target);
  if (!t) { log(st, `${w.name} charge ${n}: no valid target (${target})`); return; }
  if (t !== a && !inReach(a, w, t)) { log(st, `${w.name} charge ${n} at ${t.id}: out of range (${reachText(a, w, t)})`); return; }
  hitWith(st, a, t, w, step);
}

/** What an attack or ability `w` (paid, rolled where it needs to be) does to target `t`. */
function hitWith(st, actor, t, w, step, finishing = false) {
  // area attacks (macro area / frag): everyone near the spot it lands on
  if (hasArea(w)) { areaAttack(st, actor, t, w, step); return; }
  // aimed at a spot with no area: whoever stands there (within half a yard) is the target
  const spot = spotOf(w, step);
  if (spot !== null) {
    const at = spotPos(st, actor, step.target ? t : null, spot);
    const there = st.combatants.filter(c => c !== actor && ['ok', 'down'].includes(c.status) && distTo(c, at) <= 0.5)
      .sort((a, b) => distTo(a, at) - distTo(b, at))[0];
    if (!there) { log(st, `${actor.id} ${w.name} → a spot ${spot} yd away: nobody there`); return; }
    log(st, `${actor.id} ${w.name} → a spot ${spot} yd away: ${there.id} stands there`);
    t = there;
  }
  // always hits: no roll, no defense, no resistance
  if (w.hits === 'auto' && (w.ability || t.side !== actor.side)) {
    log(st, `${actor.id} ${w.name} → ${t.id === actor.id ? 'self' : t.id}: hits automatically`);
    if (stopsHit(st, actor, t, w)) return;
    if (fxOf(w) === 'damage') applyDamage(st, actor, t, w);
    else applyEffect(st, actor, t, w);
    // its conditions too (macro attack field `condition`), like any hit
    hitConditions(st, actor, t, w, 0);
    return;
  }
  if (finishing) {
    log(st, `${actor.id} ${w.name} → ${t.id} (${t.status}, helpless): no roll, no defense`);
    applyDamage(st, actor, t, w);
    return;
  }
  if (w.ability && hasDc(w) && t.side !== actor.side) saveAbility(st, actor, t, w);
  else if (w.ability && (!defendable(w) || t.side === actor.side)) directAbility(st, actor, t, w, step.mod);
  else attack(st, actor, t, w, step.mod, step.location);
}

/** Run a paused unit again (a queue task, or the answer to a defense). */
export function runUnitAgain(st, unit) {
  if (unit?.t === 'task') runUnit(st, unit, () => runTask(st, unit.task));
  else if (unit?.t === 'defend') runUnit(st, unit, () => finishDefense(st, unit.name, unit.opts));
}

/** The user answers a pending defense: a unit a player's choice later in the attack can pause. */
export function answerDefense(st, name, opts = {}) {
  if (st.pending?.type !== 'defend') return;
  const unit = { t: 'defend', name: name || null, opts: { ...opts } };
  runUnit(st, unit, () => finishDefense(st, unit.name, unit.opts));
}

/** The user answers a reaction or spend question: the paused unit runs again from its start, with the same dice. */
export function answerChoice(st, value) {
  if (!choosing(st)) return;
  resume(st, value, runUnitAgain);
}

export function checkOver(st) {
  if (st.phase === 'over') return true;
  const enemyOut = sideOut(st, 'enemy');
  const playerOut = sideOut(st, 'player');
  if (!enemyOut && !playerOut) return false;
  st.phase = 'over';
  st.queue = [];
  st.pending = null;
  log(st, enemyOut ? 'Combat over: no opponents left standing.' : 'Combat over: the player side is out of the fight.');
  emit('over', st);
  return true;
}

// ── steps ──────────────────────────────────────────────────────────────

/**
 * Execute one action. step = { actor, action, target?, weapon?, yards?, mod? }
 * source: 'player' | 'plan' | 'reaction'
 */
export function execStep(st, step, source) {
  const actor = byId(st, step.actor);
  if (!active(actor)) { log(st, `${step.actor}: can't act (${actor ? actor.status : 'unknown'}) · step skipped`); return; }
  if (isStunned(actor)) { log(st, `${actor.id} is stunned and loses this action · step skipped`); return; }
  // another extension can refuse a step (a wall in the way, a square already taken): its reason goes to the log
  const veto = firstOf('gate', st, step, source);
  if (veto) { log(st, `${actor.id} ${step.action}: ${veto} · step skipped`); return; }
  let eff = effectOf(st.rules, step.action);
  if (!eff) { log(st, `${actor.id}: unknown action "${step.action}" · step skipped`); return; }
  // a move with dir '-' (the move form's −): away from the target instead of toward it
  if (eff.effect === 'move_toward' && step.dir === '-') eff = { ...eff, effect: 'move_away' };
  // what it costs (rules.economy: a main action, a move…; without it one action for attacks, abilities, skills and
  // maneuvers); extra actions come from {{extra-turn}} traits / items and haste effects. Reactions and chained steps
  // don't pay; changing posture pays what rules.postures says (changePosture).
  const preTarget = step.target ? byId(st, step.target) : nearestOpponent(st, actor);
  const preW = ['attack', 'ability'].includes(eff.effect) && !eff.skill
    ? (step.weapon ? findWeapon(actor, step.weapon) : (eff.effect === 'ability' ? pickAbility(st, actor, preTarget) : pickWeapon(actor, preTarget)))
    : null;
  let cost = source === 'reaction' || source === 'chain' || eff.effect === 'posture' ? 'free' : stepCost(st.rules, eff, actor, preW);
  const counts = !readCost(st.rules, cost).free;
  let paid = [];
  if (counts) {
    // the LLM's plan is held to it; you decide for your own characters
    const r = pay(st.rules, actor, cost, { enforce: source === 'plan' });
    if (!r.ok) { log(st, `${actor.id} has ${noneLeftText(st.rules, actor, cost)} · step skipped`); return; }
    paid = r.paid;
  }
  // a step that can't be done (no target, out of reach, nothing to use…) gives back what it paid
  const skip = (text) => { refund(actor, paid); log(st, `${text} · step skipped`); };
  // low-HP rolls made when acting (doing nothing needs none)
  if (eff.effect !== 'none' && source !== 'chain' && !actHpRolls(st, actor)) { checkOver(st); return; }
  // casting over several turns: "cast" with nothing named goes on with it; any other action gives it up
  if (actor.charging && eff.effect === 'ability' && !step.weapon) step = { ...step, weapon: actor.charging.weapon, target: step.target || actor.charging.target, location: step.location || actor.charging.location, spot: step.spot ?? actor.charging.spot ?? null };
  if (actor.charging && counts && eff.effect !== 'ability') { log(st, `${actor.id} stops casting ${actor.charging.weapon}`); actor.charging = null; }
  let target = step.target ? byId(st, step.target) : nearestOpponent(st, actor);
  // fixed on one combatant (a condition with `fixed`: berserk…): attacks, harmful abilities and moves go at it; no getting away
  const fixedBy = fixation(st, actor);
  if (fixedBy) {
    const ft = byId(st, fixedBy.target);
    if (['move_away', 'flee'].includes(eff.effect)) { skip(`${actor.id} can't get away from ${ft.id} (${fixedBy.name})`); return; }
    const aimsOut = eff.effect !== 'ability' || !step.target || (target && target.side !== actor.side);
    if (['attack', 'maneuver', 'move_toward', 'aim'].includes(eff.effect) || (eff.effect === 'ability' && aimsOut)) {
      if (target !== ft) log(st, `${actor.id} is ${fixedBy.name}: goes for ${ft.id}${target ? ` instead of ${target.id}` : ''}`);
      target = ft;
      step = { ...step, target: ft.id };
    }
  }
  // other fixed conditions: afraid of someone (only getting away), charmed by someone (never harming that one)
  const goesAt = ['attack', 'maneuver', 'move_toward', 'aim'].includes(eff.effect) || (eff.effect === 'ability' && (!step.target || (target && target.side !== actor.side)));
  for (const b of bearings(st, actor)) {
    const bt = byId(st, b.target);
    if (b.behavior === 'flee' && goesAt) { skip(`${actor.id} is ${b.name} of ${bt.id}: can only get away`); return; }
    if (b.behavior === 'spare' && goesAt && target === bt) { skip(`${actor.id} is ${b.name} by ${bt.id}: won't harm them`); return; }
  }
  // confused: its attacks and harmful abilities go at someone at random (friend or foe)
  const dazed = conditions(actor).find(x => x.confused);
  if (dazed && goesAt && eff.effect !== 'move_toward') {
    const pool = st.combatants.filter(o => o !== actor && o.status === 'ok');
    if (pool.length) {
      const pick = pool[rollDie(pool.length) - 1];
      if (pick !== target) log(st, `${actor.id} is ${dazed.name}: goes for ${pick.id}${target ? ` instead of ${target.id}` : ''}`);
      target = pick;
      step = { ...step, target: pick.id };
    }
  }

  switch (eff.effect) {
    case 'attack': case 'ability': {
      actor.lastRoll = null; // symbols / level of this action's own roll only
      let w;
      if (eff.skill) {
        const sk = findSkill(actor, eff.skill);
        if (!sk) { skip(`${actor.id}: no "${eff.skill}" skill on sheet`); return; }
        w = { name: step.action, skill: sk.value, ranged: false, reach: 1, range: null, damage: null };
      } else if (step.weapon) {
        w = findWeapon(actor, step.weapon);
      } else {
        w = eff.effect === 'ability' ? pickAbility(st, actor, target) : pickWeapon(actor, target);
      }
      if (!w) { skip(`${actor.id}: no ${eff.effect === 'ability' ? 'ability' : 'weapon'} "${step.weapon || '?'}" on sheet`); return; }
      // a weapon not in hand can't be used: readying it is an action of its own (the rules' ready / Swap held action)
      if (!isReady(st.rules, actor, w)) {
        refund(actor, paid);
        log(st, `${actor.id} ${w.name}: not in hand${readyActionText(st.rules)} · step skipped`);
        return;
      }
      const blocked = blockedBy(st, w);
      if (blocked) { skip(`${actor.id} ${w.name}: can't be used (${blocked})`); return; }
      const perWeapon = Number(st.rules.attacksPerWeapon) || 0;
      if (!w.ability && perWeapon && (Number(actor.attacksBy?.[weaponKey(w.name)]) || 0) >= perWeapon) {
        skip(`${actor.id} ${w.name}: already used ${perWeapon === 1 ? 'once' : `${perWeapon} times`} this turn (each weapon ${perWeapon === 1 ? 'once' : `${perWeapon} times`} a turn)`);
        return;
      }
      // out of shots: it can't shoot until it is reloaded (the rules' reload action)
      if (w.shots && !(Number(w.loaded) > 0)) {
        refund(actor, paid);
        log(st, `${actor.id} ${w.name}: empty${reloadActionText(st.rules)} · step skipped`);
        return;
      }
      // an ammo type with nothing loaded (none of it carried, or not reloaded yet): Reload loads an item of that type
      if (!w.ability && w.ammo && !w.ammo.item) {
        refund(actor, paid);
        log(st, `${actor.id} ${w.name}: no ${w.ammo.type} loaded${reloadActionText(st.rules)} · step skipped`);
        return;
      }
      // memory: an attack or ability named nowhere next time uses this one again
      if (!eff.skill) {
        if (w.ability) actor.lastAbility = w.name;
        else { actor.lastWeapon = w.name; actor.lastAttackOf = { ...(actor.lastAttackOf || {}), [String(w.item || w.name)]: w.name }; }
      }
      if (actor.charging && actor.charging.weapon !== w.name) { log(st, `${actor.id} stops casting ${actor.charging.weapon}`); actor.charging = null; }
      // the weapon itself keeps its shots; the ability as used now gets the rules' cost / cast-time and extra energy
      const raw = w;
      const held = actor.charges?.find(x => x.weapon === raw.name);
      w = effectiveWeapon(st, actor, raw, step.power ?? (actor.charging?.weapon === raw.name ? actor.charging.power : held?.power) ?? 0);
      // used from the off-hand (counting hands): keyword "off-hand", and the rules' held.offHand modifier
      if (!w.ability && handsMode(st.rules) && handOf(actor, raw) === 'off') w = { ...w, offHand: true };
      // a coating on the weapon (an oil, a venom: a condition's weapon fields) goes on this attack
      if (!w.ability) w = coatedWeapon(actor, raw, w);
      // aimed at a spot with no target named (Target "Anywhere"): it needs nobody to aim at
      let t = (w.ability ? abilityTarget(st, actor, w, step.target) : target) || (spotOf(w, step) !== null && !step.target ? actor : null);
      const finishing = source === 'player' && t && !w.ability && helpless(t); // a blow on a helpless foe: no roll, no defense
      if (!t || (!w.ability && !active(t) && !finishing)) { skip(`${actor.id} ${w.name}: no valid target${step.target ? ` (${step.target})` : ''}`); return; }
      // a guardian in the way (between the attacker and its target): a single-target attack or ability goes at it
      // instead (an area attack aimed at a spot lands where it is aimed)
      if (!finishing && spotOf(w, step) === null && !hasArea(w)) { const g = guardianFor(st, actor, t); if (g) { log(st, `${g.id} guards the way to ${t.id}: ${actor.id}'s ${w.name} goes at ${g.id}`); t = g; } }
      // out of range: it is still tried, so the turn (the action) is spent, but it fails (no roll, its own cost not paid)
      // aimed at a spot (an ability that can target anywhere): the spot's distance is what must be in range
      const spot = spotOf(w, step);
      if (spot !== null && !spotInReach(w, spot)) { log(st, `${actor.id} ${w.name} at ${spot} yd: out of range (${w.ranged ? `range ${w.range}` : `reach ${w.reach}`}) · fails, the action is spent`); actor.charging = null; return; }
      if (spot === null && t !== actor && !inReach(actor, w, t)) { log(st, `${actor.id} ${w.name} at ${t.id}: out of range (${reachText(actor, w, t)}) · fails, the action is spent`); actor.charging = null; return; }
      // a charged ability (macro deliver: a missile or a touch held ready) goes off with the delivery roll
      if (held && w.hb?.deliver) { deliverCharge(st, actor, t, w, held, step); return; }
      if (!canAfford(actor, w, st)) { const sh = shortOf(actor, w, st); skip(`${actor.id} ${w.name}: ${sh.pool.kind === 'ammo' ? 'out of' : 'not enough'} ${sh.pool.name} (needs ${sh.need}, has ${sh.pool.cur})`); actor.charging = null; return; }
      // a cast time of 2+ turns: concentrate, and it goes off on the last one (paid then)
      if (w.ability && Number(w.castTime) > 1) {
        const ch = actor.charging;
        if (!ch) {
          actor.charging = { weapon: w.name, target: t.id, location: step.location || null, done: 1, turn: Number(st.turnNo) || 0, power: w.power || 0, ...(spot !== null ? { spot } : {}) };
          log(st, `${actor.id} begins casting ${w.name}${spot !== null ? ` at a spot ${spot} yd away` : t !== actor ? ` at ${t.id}` : ''} (1/${w.castTime} turns)`);
          return;
        }
        if (ch.turn === (Number(st.turnNo) || 0)) { skip(`${actor.id} is already concentrating on ${w.name} this turn`); return; }
        ch.done += 1; ch.turn = Number(st.turnNo) || 0;
        if (ch.done < w.castTime) { log(st, `${actor.id} concentrates on ${w.name} (${ch.done}/${w.castTime} turns)`); return; }
        actor.charging = null;
        log(st, `${actor.id} finishes casting ${w.name}`);
      }
      // two-step abilities: this roll charges it, the next action delivers it
      if (w.ability && w.hb?.deliver) { chargeAbility(st, actor, w, step.mod); return; }
      // a target in a phase this attack can't reach: nothing is rolled or paid (phases, rules.conditions / macros)
      { const ph = t !== actor && spot === null ? phaseBlock(actor, t, w) : ''; if (ph && (fxOf(w) === 'damage' || t.side !== actor.side)) { skip(`${ph}: ${actor.id}'s ${w.name} can't reach ${t.id}`); return; } }
      // triggers 'declare': before anything is paid (mod: + to the roll; cancel: it doesn't happen)
      // {LEVEL}: the ability's level, {COST}: what it costs in all, {N}: its extra energy steps
      const useVars = { LEVEL: levelOf(actor, w), COST: costsOf(w).reduce((n, x) => n + (Number(x.cost) || 0), 0), N: Number(w.power) || 0 };
      const dec = runTriggers(st, 'declare', { subject: actor, other: t, w, vars: { ...useVars } });
      if (dec.cancel) { log(st, `${actor.id} ${w.name}: stopped before it starts · step skipped`); return; }
      if (dec.mod) step = { ...step, mod: (Number(step.mod) || 0) + dec.mod };
      spendFp(st, actor, w);
      // triggers 'cast': an ability is used and paid for (cancel: countered, the cost stays spent)
      if (w.ability && runTriggers(st, 'cast', { subject: actor, other: t, w, vars: { ...useVars } }).cancel) { log(st, `${actor.id} ${w.name} is countered`); return; }
      if (!w.ability) {
        actor.attacksBy = { ...(actor.attacksBy || {}), [weaponKey(w.name)]: (Number(actor.attacksBy?.[weaponKey(w.name)]) || 0) + 1 };
        if (raw.shots) {
          // a rapid-fire weapon spends its rate of fire (what is left in it, at most)
          const used = Math.max(1, Math.min(Number(raw.loaded) || 1, Number(raw.rof) || 1));
          raw.loaded = Number(raw.loaded) - used;
          w = { ...w, rof: used };
          if (!(raw.loaded > 0)) log(st, `${actor.id}'s ${raw.name} is empty (reload: ${raw.reload} turn${raw.reload === 1 ? '' : 's'})`);
        }
      }
      // an ability with charges: cast (and paid) once, then each charge at its own target, one after the other (a
      // charge at the player's side can wait for a defense like any attack)
      const n = spot === null ? chargesOf(actor, w) : 1;
      if (n > 1) {
        const ids = chargeTargets(step, n, t.id);
        log(st, `${actor.id} ${w.name}: ${n} charges → ${ids.join(', ')}`);
        enqueueNow(st, ids.map((id, i) => ({ t: 'charge', actor: actor.id, w, target: id, n: i + 1, step })));
        return;
      }
      hitWith(st, actor, t, w, step, finishing);
      return;
    }
    case 'maneuver': {
      maneuver(st, actor, target, eff, step);
      return;
    }
    case 'reload': {
      const needs = (x) => (x.shots && Number(x.loaded) < Number(x.shots)) || (x.ammo && !x.ammo.item);
      const own = step.weapon ? findWeapon(actor, step.weapon) : weaponsOnly(actor).find(x => needs(x) && isReady(st.rules, actor, x));
      if (!own || !(own.shots || own.ammo)) { skip(`${actor.id}: ${step.weapon ? `${step.weapon} doesn't need reloading` : 'nothing to reload'}`); return; }
      // an ammo type: the item it loads (the pick, else what it had while there is some left, else the first with some)
      const with_ = own.ammo ? pickAmmo(actor, own, step.ammo) : '';
      if (own.ammo) {
        if (!with_) { skip(`${actor.id} ${own.name}: no ${own.ammo.type} left to load`); return; }
        if (!ammoChoice(own, with_)) { skip(`${actor.id} ${own.name}: can't load ${with_} (not ${own.ammo.type})`); return; }
        if (ammoLeft(actor, with_) < (Number(own.ammo.per) || 1)) { skip(`${actor.id} ${own.name}: out of ${ammoChoice(own, with_).item}`); return; }
      }
      const switching = !!own.ammo && norm(with_) !== norm(own.ammo.item);
      if (!switching && (own.shots ? Number(own.loaded) >= Number(own.shots) : true)) { skip(`${actor.id} ${own.name}: already loaded${own.shots ? ` (${own.loaded}/${own.shots})` : ''}${own.ammo?.item ? ` with ${own.ammo.item}` : ''}`); return; }
      if (!isReady(st.rules, actor, own)) { skip(`${actor.id} ${own.name}: not in hand${readyActionText(st.rules)}`); return; }
      if (own.ammo) { own.reloadWith = with_; actor.lastAmmoOf = { ...(actor.lastAmmoOf || {}), [String(own.item || own.name)]: with_ }; }
      swapStep(st, actor, own, 'reload', paid, source);
      return;
    }
    case 'ready': {
      const own = step.weapon ? findWeapon(actor, step.weapon) : null;
      if (own && !isReady(st.rules, actor, own)) {
        if (!canHoldMore(st, actor, own)) { refund(actor, paid); log(st, `${actor.id} ${own.name}: no working hand to hold it · step skipped`); return; }
        swapStep(st, actor, own, 'ready', paid, source); return;
      }
      // a shield (an item it holds that isn't a weapon): into the off-hand
      const shield = !own && step.weapon && handsMode(st.rules) ? shieldsOf(actor).find(n => norm(n) === norm(step.weapon)) : '';
      if (shield) {
        if ((actor.held || []).some(h => norm(h) === norm(shield))) { log(st, `${actor.id} already holds ${shield}`); return; }
        const r = takeInOffHand(actor, shield, usableHands(st, actor));
        log(st, r.ok ? `${actor.id} takes up ${shield}${r.away.length ? ` (puts away ${r.away.join(', ')})` : ''}` : `${actor.id} ${shield}: no working hand to hold it · step skipped`);
        return;
      }
      const got = rearm(actor, step.weapon);
      log(st, got ? `${actor.id} picks up ${got}` : `${actor.id} readies${step.weapon ? ` ${step.weapon}` : ''}`);
      return;
    }
    case 'skill': {
      const sk = findSkill(actor, eff.skill || step.weapon);
      if (!sk) { skip(`${actor.id}: no "${eff.skill || step.weapon}" skill on sheet`); return; }
      const sp = [{ label: sk.name, n: sk.value }, ...condParts(actor, 'skill'), { label: 'mod', n: Number(step.mod) || 0 }].filter(x => x.n);
      const r = check(st, sumParts(sp), { extra: diceMod(actor, 'skill'), parts: sp, ...poolOpts(st, actor, sk) });
      log(st, `${actor.id} ${step.action} (${sk.name}): ${describeRoll(r)}`);
      return;
    }
    case 'move_toward': {
      if (step.to !== undefined && step.to !== null) { moveToSpot(st, actor, step, source); return; }
      if (!target) { skip(`${actor.id} moves: nobody to move toward`); return; }
      if (runTriggers(st, 'move', { subject: actor, other: target, vars: { YARDS: Number(step.yards) || effMove(actor) } }).cancel) { log(st, `${actor.id} can't move`); return; }
      const before = dist(actor, target);
      const moved = moveToward(actor, target, clampYards(step.yards, effMove(actor)));
      log(st, `${actor.id} moves ${moved} yd toward ${target.id} · ${before} → ${dist(actor, target)} yd`);
      if (source === 'player') fireApproach(st, actor);
      return;
    }
    case 'move_away': {
      if (step.to !== undefined && step.to !== null) { moveToSpot(st, actor, step, source); return; }
      const from = target || nearestOpponent(st, actor);
      const threatened = threats(st, actor);
      const before = from ? dist(actor, from) : null;
      if (conditions(actor).some(x => x.stuck)) { skip(`${actor.id} can't move away (${conditions(actor).filter(x => x.stuck).map(x => x.name).join(', ')})`); return; }
      if (runTriggers(st, 'move', { subject: actor, other: from, vars: { YARDS: Number(step.yards) || effMove(actor) } }).cancel) { log(st, `${actor.id} can't move`); return; }
      const moved = moveAway(actor, from, clampYards(step.yards, effMove(actor)));
      if (moved > 0) releaseHolds(st, actor);
      log(st, `${actor.id} moves ${moved} yd away${from ? ` from ${from.id} · ${before} → ${dist(actor, from)} yd` : ''}`);
      if (source === 'player') fireRetreat(st, actor, threatened);
      return;
    }
    case 'aim': {
      actor.aimed = true;
      actor.aimTurns = Math.min(Math.max(1, Number(st.rules.aiming?.maxTurns) || 1), (Number(actor.aimTurns) || 0) + 1);
      const w = step.weapon ? findWeapon(actor, step.weapon) : pickWeapon(actor, target);
      const b = aimBonusFor(st, actor, w);
      log(st, `${actor.id} aims${w && st.rules.aiming?.bonus ? ` ${w.name}` : ''}${b ? ` (${signed(b)} on next attack${actor.aimTurns > 1 ? `, ${actor.aimTurns} turns` : ''})` : ''}`);
      return;
    }
    case 'flee': {
      if (conditions(actor).some(x => x.stuck)) { skip(`${actor.id} can't get away (${conditions(actor).filter(x => x.stuck).map(x => x.name).join(', ')})`); return; }
      releaseHolds(st, actor);
      const from = nearestOpponent(st, actor);
      moveAway(actor, from, effMove(actor));
      const near = nearestOpponent(st, actor);
      if (!near || dist(actor, near) >= st.rules.escapeDistance) {
        actor.status = 'fled';
        actor.ranAway = true;
        log(st, `${actor.id} flees and escapes`);
        fireAllyDown(st, actor);
        // rules.fleeEndsFight: getting away ends the fight (flagged as ran away)
        if (st.rules.fleeEndsFight) { st.ranAway = [...(st.ranAway || []), actor.id]; endFight(st, `${actor.id} ran away`); }
      } else {
        log(st, `${actor.id} flees ${effMove(actor)} yd · ${dist(actor, near)} yd from ${near.id}`);
      }
      return;
    }
    case 'posture':
      changePosture(st, actor, step.posture || eff.posture || step.weapon, source);
      return;
    case 'wake': {
      // wake an ally who passed out from exhaustion (rules.fatigue.wake): within reach, it is back up
      const W = st.rules.fatigue?.wake || {};
      const ally = step.target ? byId(st, step.target) : st.combatants.filter(c => c !== actor && c.side === actor.side && c.status === 'down' && c.exhausted).sort((x, y) => dist(actor, x) - dist(actor, y))[0];
      if (!ally || ally.side !== actor.side || ally.status !== 'down' || !ally.exhausted) { skip(`${actor.id}: nobody to wake${step.target ? ` (${step.target})` : ''}`); return; }
      const reach = Number(W.reach) >= 0 ? Number(W.reach) : 1;
      if (dist(actor, ally) > reach) { skip(`${actor.id}: ${ally.id} is ${dist(actor, ally)} yd away (wake needs ${reach} yd)`); return; }
      wakeUp(st, ally, `${actor.id} wakes ${ally.id}`);
      return;
    }
    case 'surrender':
      actor.status = 'surrendered';
      log(st, `${actor.id} surrenders`);
      fireAllyDown(st, actor);
      return;
    default:
      log(st, `${actor.id}: ${step.action}`);
  }
}

/**
 * Change posture (rules.postures): what it costs comes from rules.postures.moves. A cost in actions uses them up
 * (the LLM's plan is held to the actions left; 'turn' needs the whole turn); 'never' isn't allowed. Reactions don't pay.
 */
export function changePosture(st, c, name, source = 'plan') {
  const p = findPosture(st.rules, name);
  if (!p) { log(st, `${c.id}: no posture "${name || '?'}" in the rules · step skipped`); return false; }
  const from = c.posture?.name || '';
  if (from === p.name) { log(st, `${c.id} is already ${p.name}`); return false; }
  const cost = postureCost(st.rules, from, p.name);
  if (readCost(st.rules, cost).never) { log(st, `${c.id} can't go from ${from || '?'} to ${p.name} (the rules don't allow it) · step skipped`); return false; }
  if (source !== 'reaction' && source !== 'chain') {
    const r = pay(st.rules, c, cost, { enforce: source === 'plan' });
    if (!r.ok) { log(st, `${c.id} can't become ${p.name} now: it costs ${costWords(st.rules, cost)} and ${leftText(st.rules, c)} ${economyOf(st.rules).legacy ? 'action(s) are' : 'are'} left · step skipped`); return false; }
  }
  c.posture = postureEntry(p);
  log(st, `${c.id} ${from ? `goes from ${from} to` : 'takes'} ${postureText(c)} · ${costWords(st.rules, cost)}`);
  return true;
}

/** Can `c` take weapon `w` in hand? (not when every hand that holds things is crippled or gone, or it needs more hands) */
function canHoldMore(st, c, w = null) {
  const h = handsOf(st, c);
  if (h.total && h.free <= 0) return false;
  if (w && handsMode(st.rules)) return handsFor(c, heldName(w)) <= usableHands(st, c);
  return true;
}
/** Hands `c` can hold things with (counting hands): held.hands, fewer when hit locations that hold things are crippled. */
const usableHands = (st, c) => { const h = handsOf(st, c); const n = Number(st.rules.held?.hands) || 2; return h.total ? Math.min(n, h.free) : n; };

/** Take weapon `w` in hand: counting hands, it takes the hands it needs; else the oldest held one is put away when full. */
function readyWeapon(st, c, w, why = '') {
  if (handsMode(st.rules)) {
    const r = takeInHand(c, w, usableHands(st, c));
    if (!r.ok) { log(st, `${c.id} ${w.name}: needs ${handsFor(c, heldName(w))} hands · step skipped`); return; }
    const hand = handOf(c, w) === 'off' ? ` in the ${c.handLabels?.off || 'off-hand'}` : '';
    log(st, `${c.id} readies ${w.name}${hand}${r.away.length ? ` (puts away ${r.away.join(', ')})` : ''}${why}`);
    return;
  }
  const h = handsOf(st, c);
  const max = Math.max(1, Math.min(Number(st.rules.held?.weapons) || 1, h.total ? h.free : Infinity));
  c.held = Array.isArray(c.held) ? c.held : [];
  const away = [];
  while (c.held.length >= max) away.push(c.held.shift());
  c.held.push(w.name);
  log(st, `${c.id} readies ${w.name}${away.length ? ` (puts away ${away.join(', ')})` : ''}${why}`);
}

/**
 * Readying or reloading weapon `w` (kind 'ready' | 'reload'), in place of what `paid` paid for. What it costs: the
 * weapon's quick macro field (w.hb.ready / w.hb.reload: { cost, roll, onFailure }: fast-draw, fast-reload), else
 * rules.economy.costs.ready / .reload, else what was already paid. A quick roll that fails costs its onFailure
 * (default the whole turn) and nothing is readied. Returns { done, more }: more = the step's own action is still
 * there (it went on something else, or the quick one was free), so an attack can still follow.
 */
/** " (use Swap held first)": the rules' action that readies a weapon, when they have one. */
function readyActionText(rules) {
  const a = (rules?.actions || []).find(x => x.effect === 'ready');
  return a ? ` (use ${a.label || a.id} first)` : ' (these rules have no action to ready it)';
}

/** " (Reload it first)": the rules' reload action, when they have one. */
function reloadActionText(rules) {
  const a = (rules?.actions || []).find(x => x.effect === 'reload');
  return a ? ` (${a.label || a.id} it first)` : ' (these rules have no reload action)';
}

/** Is weapon `w` one its sheet has put away (c.stowed: item names, from the sheet's equipFlag)? */
export const isStowed = (c, w) => (c?.stowed || []).some(n => n === norm(heldName(w)) || n === norm(w?.name));

function swapStep(st, c, w, kind, paid, source, why = '') {
  const E = economyOf(st.rules);
  const quick = w.hb?.[kind] || null;
  // a weapon its sheet has put away (stowed: in the pack, not sheathed) costs ready_stowed to ready, when the rules say
  const stowed = kind === 'ready' && isStowed(c, w);
  // a character effect's own cost for it (quick-draw: readying is a minor action) wins over the rules' cost
  const plain = actionCostFor(c, { effect: kind }) || (kind === 'reload' ? (E.costs?.reload ?? E.costs?.ready) : stowed ? (E.costs?.ready_stowed ?? E.costs?.ready) : E.costs?.ready);
  const run = (more) => {
    if (kind === 'reload') return reloadStep(st, c, w, !!quick);
    // taken out once, it is out for the rest of the fight
    if (stowed) c.stowed = c.stowed.filter(n => n !== norm(heldName(w)) && n !== norm(w.name));
    return readyWeapon(st, c, w, more ? '' : why);
  };
  const enforce = source === 'plan';
  if (!quick && (plain === undefined || E.legacy) && !(kind === 'reload' && c.homebrew?.reloadDown)) { run(false); return { done: true, more: false }; }
  refund(c, paid);
  if (quick?.roll) {
    const cv = contestValue(st, c, quick.roll.stat, null, quick.roll.unarmed);
    const mod = Math.round(evalFormula(quick.roll.mod, formulaVars(c)) ?? 0);
    const r = check(st, cv.value + mod);
    log(st, `${c.id} quick ${kind === 'reload' ? 'reload' : 'draw'} of ${w.name}: ${cv.label}${mod ? ` ${signed(mod)}` : ''} ${describeRoll(r)}`);
    if (!r.success) {
      pay(st.rules, c, quick.onFailure, { enforce: false });
      log(st, `${c.id} fumbles ${w.name}: not ${kind === 'reload' ? 'reloaded' : 'readied'} · that costs ${costWords(st.rules, quick.onFailure)}`);
      return { done: false, more: false };
    }
  }
  // fast reload (an effect's reloadDown): reloading costs that many actions less
  const cost = kind === 'reload' ? lowerCost(st.rules, quick ? quick.cost : plain, c.homebrew?.reloadDown) : quick ? quick.cost : plain;
  const r = pay(st.rules, c, cost, { enforce });
  if (!r.ok) { log(st, `${c.id} can't ${kind} ${w.name} now: it costs ${costWords(st.rules, cost)} (${leftText(st.rules, c)} left) · step skipped`); return { done: false, more: false }; }
  const more = !readCost(st.rules, stepCost(st.rules, { effect: 'attack' })).free && canPay(st.rules, c, stepCost(st.rules, { effect: 'attack' })) && (!E.legacy || readCost(st.rules, cost).free);
  run(more);
  return { done: true, more };
}

/** One action of reloading an empty weapon; loaded once its reload turns are done. */
function reloadStep(st, c, w, all = false) {
  // a quick reload (macro reload field) loads it at once
  w.reloading = all ? Number(w.reload) || 1 : (Number(w.reloading) || 0) + 1;
  const what = w.ammo && w.reloadWith ? ` with ${w.reloadWith}` : '';
  if (w.reloading >= (Number(w.reload) || 1)) {
    // an ammo type: now loaded with the item picked (its modifiers and effects go on the next shots)
    if (w.ammo && w.reloadWith) { loadAmmo(w, w.reloadWith); delete w.reloadWith; }
    if (w.shots) w.loaded = w.shots;
    w.reloading = 0;
    log(st, `${c.id} reloads ${w.name}${what}${w.shots ? ` (${w.shots} shot${w.shots === 1 ? '' : 's'})` : ''}`);
  } else log(st, `${c.id} reloads ${w.name}${what} (${w.reloading}/${w.reload} turns)`);
}

/**
 * The value a maneuver's contest rolls: 'weapon' = best inventory weapon (or the named one; without one, the contest's
 * `unarmed` stat, else 0), 'defense' = best defense it can use, else a stat or skill.
 */
function contestValue(st, c, key, weaponName = null, unarmed = '') {
  if (key === 'weapon') {
    const w = (weaponName && findWeapon(c, weaponName)) || c.weapons.filter(x => !x.ability && isReady(st.rules, c, x)).reduce((b, x) => (!b || x.skill > b.skill ? x : b), null);
    if (w) return { value: w.skill, label: w.name };
    return unarmed ? { value: attrRoll(st, c, unarmed), label: `unarmed (${attrName(c, unarmed, packOf(st))})` } : { value: 0, label: 'unarmed' };
  }
  if (key === 'defense') {
    const d = bestDefense(c, usableDefenses(st, c, null));
    return { value: d ? d.value : 0, label: d ? d.name : 'no defense' };
  }
  const sk = findSkill(c, key);
  return sk && norm(sk.name) === norm(key) ? { value: sk.value, label: sk.name } : { value: attrRoll(st, c, key), label: attrName(c, key, packOf(st)) };
}

/**
 * An action mode from the rules (effect 'maneuver'): an optional quick contest, then modifiers on the one doing it
 * and / or its target, then optionally an attack as part of it.
 */
function maneuver(st, a, t, m, step) {
  let margin = 0;
  const stateOn = (c, name, holder = null) => conditions(c).find(x => x.kind === 'state' && x.state === name && (!holder || x.holder === holder));
  if (m.requires && (!t || !stateOn(t, m.requires))) { log(st, `${a.id} ${m.id}: ${t ? `${t.id} isn't ${m.requires}` : 'no target'} · step skipped`); return; }
  if (m.contest) {
    // breaking free is a contest against whoever holds you
    const holderId = m.ends ? stateOn(a, m.ends)?.holder : null;
    const opp = holderId ? byId(st, holderId) : t;
    if (!opp || opp.side === a.side || !active(opp)) { log(st, `${a.id} ${m.id}: no opponent to use it on · step skipped`); return; }
    t = opp;
    const mine = contestValue(st, a, m.contest.stat, step.weapon, m.contest.unarmed);
    const theirs = contestValue(st, t, m.contest.vs, null, m.contest.unarmed);
    const r1 = check(st, mine.value + condMod(a, 'skill'));
    const r2 = check(st, theirs.value);
    const won = r1.success && (!r2.success || r1.margin > r2.margin);
    margin = won ? (r2.success ? r1.margin - r2.margin : r1.margin) : 0;
    log(st, `${a.id} ${m.id} → ${t.id}: ${mine.label} ${describeRoll(r1)} vs ${t.id} ${theirs.label} ${describeRoll(r2)} → ${won ? `wins by ${margin}` : 'fails'}`);
    if (!won) return;
  } else log(st, `${a.id} ${m.id}${t && (m.target || m.state) ? ` → ${t.id}` : ''}`);
  if (m.ends) {
    // break free: the state on the doer ends; else let go of a state it holds on the target
    const own = conditions(a).filter(x => x.kind === 'state' && x.state === m.ends);
    if (own.length) { a.conditions = conditions(a).filter(x => !own.includes(x)); log(st, `${a.id} is no longer ${m.ends}`); }
    else if (t) { const held = conditions(t).filter(x => x.kind === 'state' && x.state === m.ends && x.holder === a.id); if (held.length) { t.conditions = conditions(t).filter(x => !held.includes(x)); log(st, `${a.id} lets go: ${t.id} is no longer ${m.ends}`); } }
  }
  const put = (who, mods, clock) => {
    if (!who || !mods) return;
    const vars = { ...formulaVars(who), MARGIN: margin };
    const bits = [];
    for (const [stat, f] of Object.entries(mods)) {
      if (['noDefense', 'uses', 'defenses', 'actions'].includes(stat)) continue;
      const v = Math.round(evalFormula(f, vars) ?? 0);
      if (!v) continue;
      addCondition(st, who, { name: `${m.id} (${stat})`, kind: v > 0 ? 'buff' : 'debuff', stat, mod: v, turns: m.turns || 1, untilStart: !m.turns && !clock, clock, uses: mods.uses, source: a.id });
      bits.push(`${signed(v)} ${stat}`);
    }
    if (mods.noDefense) { addCondition(st, who, { name: m.id, kind: 'nodefense', stat: 'defense', mod: 0, turns: m.turns || 1, untilStart: !m.turns && !clock, clock, source: a.id }); bits.push('no defense'); }
    if (mods.defenses) { addCondition(st, who, { name: `${m.id} (defenses)`, kind: 'buff', stat: 'none', mod: 0, defenses: mods.defenses, turns: m.turns || 1, untilStart: !m.turns && !clock, clock, source: a.id }); bits.push(`${mods.defenses === 1 ? 'a second defense' : `${mods.defenses} more defenses`} against an attack`); }
    if (mods.actions && who === a) { grant(st.rules, a, mods.actions); bits.push(`+${mods.actions} action${mods.actions === 1 ? '' : 's'} this turn`); }
    if (bits.length) log(st, `${who.id}: ${bits.join(', ')} (${mods.uses ? `next ${mods.uses === 1 ? 'roll' : `${mods.uses} rolls`}, ` : ''}${clock ? `through ${a.id}'s ${m.turns > 1 ? `next ${m.turns} turns` : 'next turn'}` : m.turns ? `${m.turns} turn${m.turns === 1 ? '' : 's'}` : 'until its next turn'})`);
  };
  put(a, m.self, null);
  if (t && t.side !== a.side) put(t, m.target, a.id);
  // a held state on the target (grappled, pinned…): it lasts while the doer keeps hold
  if (m.state && t && t.side !== a.side) {
    const S = m.state;
    const mods = {};
    for (const [k, f] of Object.entries(S.mods || {})) { const v = Math.round(evalFormula(f, { ...formulaVars(t), MARGIN: margin }) ?? 0); if (v) mods[k] = v; }
    addCondition(st, t, { name: S.name, kind: 'state', state: S.name, stat: '', mod: 0, mods, stuck: S.stuck, noActions: S.noActions, noDefense: S.noDefense, holder: a.id, turns: 1, source: a.id });
    const bits = [...Object.entries(mods).map(([k, v]) => `${signed(v)} ${k}`), S.stuck && "can't move away", S.noActions && "can't act", S.noDefense && "can't defend"].filter(Boolean);
    log(st, `${t.id} is ${S.name} by ${a.id}${bits.length ? ` (${bits.join(', ')})` : ''}`);
  }
  if (m.damage && t && t.side !== a.side) {
    const w = m.damage === 'weapon' ? contestWeapon(st, a, step.weapon) : { name: m.id, skill: 0, damage: { ...m.damage, mult: woundMultOf(st, a, m.damage.type) }, tags: m.id };
    if (hasDamage(w)) applyDamage(st, a, t, w, { margin: m.contest ? margin : null });
  }
  if (m.then === 'attack') {
    // several attacks (rapid strike…), each with another ready weapon when `each` is weapon (dual weapons)
    const count = Math.max(1, Math.floor(evalFormula(m.count, { ...formulaVars(a), MARGIN: margin }) ?? 1));
    const ready = a.weapons.filter(x => !x.ability && isReady(st.rules, a, x));
    for (let i = 0; i < count; i++) {
      if (!active(a) || st.pending) { if (st.pending) for (let j = i; j < count; j++) enqueueNow(st, [{ t: 'step', step: { ...step, action: 'attack', weapon: m.each === 'weapon' ? ready[j]?.name || step.weapon : step.weapon }, source: 'chain' }]); break; }
      const weapon = m.each === 'weapon' ? (ready[i]?.name || null) : step.weapon;
      if (m.each === 'weapon' && !ready[i]) break;
      execStep(st, { ...step, action: 'attack', weapon }, 'chain');
    }
  }
}

/** The weapon a maneuver's damage uses ('weapon'): the named one, else the best ready one. */
function contestWeapon(st, c, name) {
  return (name && findWeapon(c, name)) || c.weapons.filter(x => !x.ability && hasDamage(x) && isReady(st.rules, c, x)).reduce((b, x) => (!b || x.skill > b.skill ? x : b), null);
}
/** A damage type's usual multiplier, from the combatant's weapons of that type (1 when none). */
function woundMultOf(st, c, type, own = null) {
  if (own?.damage && String(own.damage.type).toLowerCase() === String(type || '').toLowerCase()) return Number(own.damage.mult) || 1;
  if (!c?.weapons) return 1;
  const w = c.weapons.find(x => x.damage && String(x.damage.type).toLowerCase() === String(type || '').toLowerCase());
  return w ? Number(w.damage.mult) || 1 : 1;
}

/** `c` lets go (moved off, went down…): states it held others in end. */
export function releaseHolds(st, c) {
  for (const o of st.combatants) {
    const held = conditions(o).filter(x => x.kind === 'state' && x.holder === c.id);
    if (!held.length) continue;
    o.conditions = conditions(o).filter(x => !held.includes(x));
    log(st, `${o.id} is no longer ${held.map(x => x.state || x.name).join(', ')} (${c.id} let go)`);
  }
}

/**
 * Who an ability lands on. enemy: the named opponent, else the nearest. self: the user.
 * ally: the named ally (a downed one only for healing), else the most hurt ally for heal / fp, else the user.
 * any: whoever is named, else as ally for helpful effects and as enemy for the rest.
 */
export function abilityTarget(st, actor, w, targetId) {
  const aim = aimOf(w);
  const helpful = helpfulOf(w);
  const named = targetId ? byId(st, targetId) : null;
  // someone down can still be healed, woken, bandaged… (an effect that heals, revives, restores or ends conditions)
  const forDown = !!(w.hb?.heal || w.hb?.revive || w.hb?.restore || w.hb?.ends?.length);
  // raising the dead (animate): only a corpse; none named, the nearest one that can be raised
  if (w.hb?.animate) {
    if (named) return named.status === 'dead' ? named : null;
    return st.combatants.filter(c => c.status === 'dead' && animateAs(st, c, w)).sort((p, q) => dist(p, actor) - dist(q, actor))[0] || null;
  }
  const usable = (c) => c && (active(c) || (forDown && c.status === 'down'));
  if (aim === 'self') return actor;
  if (named) {
    if (!usable(named)) return null;
    if (aim === 'enemy' && named.side === actor.side) return null;
    if (aim === 'ally' && named.side !== actor.side) return null;
    return named;
  }
  if (aim === 'ally' || (aim === 'any' && helpful)) {
    if (w.hb?.heal || w.hb?.restore) {
      const key = w.hb?.heal ? ['hp', 'maxHp'] : ['fp', 'maxFp'];
      const side = st.combatants.filter(c => c.side === actor.side && usable(c) && c[key[1]] > 0);
      const hurt = side.filter(c => c[key[0]] < c[key[1]]).sort((a, b) => a[key[0]] / a[key[1]] - b[key[0]] / b[key[1]]);
      return hurt[0] || actor;
    }
    return actor;
  }
  return nearestOpponent(st, actor);
}

export const hasDc = (w) => w.dc !== null && w.dc !== undefined && w.dc !== '' && Number.isFinite(Number(w.dc)) && !!w.resist;

/**
 * An ability with a DC: the caster doesn't roll; the target rolls its resist stat against the DC
 * (in roll-under systems the DC is a modifier to that roll). A made save stops it, or halves damage (save: half).
 */
export function saveAbility(st, a, t, w, { factor = 1, from = null } = {}) {
  const over = packOf(st).test === 'over';
  const parts = [{ label: attrName(t, w.resist, packOf(st)), n: attrRoll(st, t, w.resist) }, ...condParts(t, 'resist', w), { label: 'DC', n: over ? 0 : Number(w.dc) || 0 }].filter(x => x.n);
  const value = sumParts(parts);
  const r = check(st, value, { ...(over ? { dc: Number(w.dc), vs: 'DC' } : {}), extra: diceMod(t, 'resist', w), parts });
  log(st, `${a.id} ${w.name} → ${t.id}: ${t.id} saves with ${attrName(t, w.resist, packOf(st))}: ${describeRoll(r)} → ${r.success ? 'saved' : 'fails'}`);
  if (r.success && !(w.save === 'half' && fxOf(w) === 'damage')) return;
  if (stopsHit(st, a, t, w)) return;
  if (fxOf(w) === 'damage') applyDamage(st, a, t, w, { half: r.success, factor, from, margin: -r.margin });
  else applyEffect(st, a, t, w);
  if (!r.success) hitConditions(st, a, t, w, -r.margin);
}

/** An ability the target can't defend against (or used on an ally): skill roll, then resistance, then the effect. */
function directAbility(st, a, t, w, mod) {
  const ally = t.side === a.side;
  const parts = [...condParts(a, ally ? 'skill' : 'attack', w), ...(ally ? [] : theirs(t, condParts(t, 'attacked', w))), { label: 'mod', n: Number(mod) || 0 }, { label: 'range', n: t !== a ? rangeMod(st, w, dist(a, t)) : 0 }, ...(ally ? [] : collect('attackMods', st, a, t, w))].filter(x => x.n);
  const bonus = sumParts(parts);
  const value = cappedSkill(st, a, t, w, w.skill + bonus);
  let r = check(st, value, { extra: diceMod(a, ally ? 'skill' : 'attack', w, ally ? null : t), parts: mathParts(w.name, w.skill, parts, value) });
  a.lastRoll = lastRollOf(r);
  log(st, `${a.id} ${w.name} → ${t.id === a.id ? 'self' : t.id}${bonus ? ` (${signed(bonus)})` : ''}: ${describeRoll(r)}`);
  r = rollStage(st, a, t, w, r);
  if (!r.success) return;
  // several shots (macro rof): as many hits as the rules' rapidFire.hits gives
  const fw = withFireRate(a, w);
  const rof = Math.max(1, Number(fw.rof) || 1);
  const rf = st.rules.rapidFire || {};
  const n = rof > 1 && rf.hits ? Math.max(1, Math.min(rof, Math.floor(evalFormula(rf.hits, { MARGIN: r.margin, ROF: rof, RECOIL: Number(fw.recoil) || 1 }) ?? 1))) : 1;
  if (n > 1) log(st, `${n} of ${rof} hit`);
  hitTimes(st, a, t, fw, r.margin, r.crit, n);
}

/** A hit landed (no defense or failed defense): resistance, then damage or the ability's effect. */
function applyHit(st, a, t, w, margin = 0, crit = null) {
  spendCoatings(st, a, w);
  if (stopsHit(st, a, t, w)) return;
  if (w.ability && resists(st, a, t, w, margin)) return;
  if (fxOf(w) === 'damage') applyDamage(st, a, t, w, { crit, margin });
  else applyEffect(st, a, t, w);
  hitConditions(st, a, t, w, margin);
}

/**
 * Weapon `w` (the attack as used now; `raw`: the weapon itself) with the coatings on it: every condition of `c` with
 * `weapon` fields (an oil, a venom) that is on this weapon (the one it was put on, by item name) and matches its
 * `only`. Lists (condition, ends, deals, push) add up; other fields replace the weapon's own. w.coats: their names.
 */
export function coatedWeapon(c, raw, w) {
  const list = conditions(c).filter(x => x.weapon?.fields && (!x.weapon.item || norm(x.weapon.item) === norm(heldName(raw))) && onlyMatches(x.weapon.only, w));
  if (!list.length) return w;
  const hb = { ...(w.hb || {}) };
  for (const x of list) {
    for (const [k, v] of Object.entries(x.weapon.fields)) hb[k] = ['push', 'condition', 'ends', 'deals'].includes(k) && hb[k] ? [...hb[k], ...structuredClone(v)] : structuredClone(v);
  }
  return { ...w, hb, coats: list.map(x => x.name) };
}

/** A hit with a coated weapon uses up one of each coating's hits; at 0 the coating is gone. */
function spendCoatings(st, a, w) {
  for (const name of w?.coats || []) {
    const x = conditions(a).find(y => y.name === name);
    if (!x || !(Number(x.hitsLeft) > 0)) continue;
    x.hitsLeft -= 1;
    if (x.hitsLeft <= 0) { a.conditions = conditions(a).filter(y => y !== x); log(st, `${a.id}'s ${name} is used up`); }
  }
}

/** The rules conditions an attack puts on what it hits (macro attack field `condition`). */
export function hitConditions(st, a, t, w, margin = 0) {
  // first what it ends (macro attack field `ends`: First Aid stops bleeding), then what it puts on (a change: end one, put on another)
  if (w?.hb?.ends?.length && ['ok', 'down'].includes(t.status)) endConditions(st, t, w.hb.ends, { max: w.hb.endsMax || 0, why: `${a?.id || ''} ${w.name}`.trim() });
  hitExtras(st, a, t, w, margin);
  for (const name of w?.hb?.condition || []) {
    if (!['ok', 'down'].includes(t.status)) continue;
    const x = putCondition(st, a, t, name, { margin });
    // an ability with upkeep (ability rules `maintain`): what it puts on lasts while its user pays for it
    if (x && a && w.ability && w.maintain && !x.maintain) x.maintain = { ...w.maintain, caster: a.id, duration: Number(x.turns) || 1 };
    // kept up by concentration: what the same ability did to it (extra actions, buffs) is kept up by it too, and ends with it
    if (x?.keptBy && a) for (const y of conditions(t)) if (y !== x && y.source === a.id && y.name === w.name && !y.keptBy) { y.keptBy = a.id; y.keptWith = x.name; }
  }
}

/**
 * The other attack fields of an effect, on the one it hits or is used on: heal, restore (resources), revive (wake up),
 * disarm (drops its primary weapon), knockdown; and blink (the user moves away from its nearest enemy).
 */
function hitExtras(st, a, t, w, margin) {
  const H = w?.hb;
  if (!H) return;
  if (H.animate) animateCorpse(st, a, t, w);
  if (H.corpse && t.status === 'dead') setCorpse(st, t, H.corpse, w);
  const vars = { ...formulaVars(a || t), MARGIN: Number(margin) || 0, N: Number(w.power) || 0, LEVEL: a ? levelOf(a, w) : 0 };
  const alive = ['ok', 'down'].includes(t.status);
  if (H.heal && alive) {
    const { n: hn, rolls } = diceFormula(H.heal, vars); const n = Math.round(hn);
    if (n > 0) { const was = t.hp; t.hp = Math.min(t.maxHp, t.hp + n); log(st, `${t.id} heals ${t.hp - was}${rolls.length ? ` (${rolls.join(' + ')})` : ''} → HP ${t.hp}/${t.maxHp}`); afterHpChange(st, t, was); revive(st, t); }
  }
  for (const [name, f] of Object.entries(H.restore || {})) {
    if (!alive) break;
    const p = pool(t, name);
    const d = Math.round(diceFormula(f, vars).n);
    if (!p || !d) continue;
    const was = p.cur;
    p.set(p.max > 0 ? Math.min(p.max, p.cur + d) : p.cur + d);
    log(st, `${t.id} ${p.name}: ${poolText(st.rules, p.name, was, p.max, t).slice(p.name.length + 1)} → ${poolText(st.rules, p.name, p.cur, p.max, t).slice(p.name.length + 1)}`);
  }
  if (H.revive && t.status === 'down') {
    if (t.exhausted) wakeUp(st, t, `${t.id} is brought round by ${a?.id || 'it'}`);
    else if (t.hp > downThreshold(st.rules, t)) revive(st, t);
    else log(st, `${t.id} is too badly hurt to get up (HP ${t.hp})`);
  }
  if (H.disarm && t.status === 'ok' && t !== a) {
    // with hands: what is in its primary hand; without: its best weapon (and the parry that goes with it)
    const n = handsMode(st.rules) ? dropFromHand(t, 'primary') : disarm(t)?.name || '';
    log(st, n ? `${t.id} drops ${n}${handsMode(st.rules) ? '' : ' (use "ready" to pick it up)'}` : `${t.id} has nothing in hand to drop`);
  }
  if (H.knockdown && t.status === 'ok') knockedDown(st, t);
  if (H.blink && a && a.status === 'ok') {
    const from = nearestOpponent(st, a);
    const yd = Math.max(0, Math.floor(evalFormula(H.blink, vars) ?? 0));
    if (from && yd) { moveAway(a, from, yd); log(st, `${a.id} blinks ${yd} yd away from ${from.id} (now ${dist(a, from)} yd)`); }
  }
}

/** How much armor attack `w` ignores (its effects' armorPierce). */
const armorPierceOf = (a, w) => (w?.hb?.armorPierce ? Math.max(0, Math.floor(evalFormula(w.hb.armorPierce, { ...formulaVars(a), N: Number(w.power) || 0, LEVEL: levelOf(a, w) }) ?? 0)) : 0);

/** Healed above the "down" threshold → back in the fight. */
function revive(st, c) {
  healedHpRolls(st, c);
  if (c.status === 'down' && c.hp > downThreshold(st.rules, c)) {
    c.status = 'ok';
    log(st, `${c.id} is back on their feet`);
  }
}

/**
 * Pay an ability's cost from the resource it names (FP, mana, slots, an item's charges…), and what an item attack
 * uses up (its ammo, resource pools). Only resources that are tracked.
 */
function spendFp(st, actor, w) {
  for (const x of costsOf(w)) {
    const pl = pool(actor, x.resource);
    if (!(pl.max > 0)) continue;
    spendFrom(st, actor, pl, x.cost, w.name);
  }
}

/** Take `cost` from resource `pl` of `c`; for the first resource (FP) the rules' fatigue applies (HP below 0, low-FP effects). */
export function spendFrom(st, c, pl, cost, what) {
  const before = pl.cur;
  pl.set(pl.cur - cost);
  log(st, `${c.id} ${pl.kind === 'ammo' ? 'uses' : payVerb(st.rules, pl.name, c)} ${cost} ${pl.name} on ${what} · ${poolText(st.rules, pl.name, before - cost, pl.max, c)}`);
  if (pl.hp) { afterHpChange(st, c, before); return; }
  if (pl.name !== (c.fpName || 'FP')) return;
  fpDropped(st, c, before, cost);
}

/** The first resource (FP) went down by `cost` from `before`: below 0 costs HP (rules.fatigue.hpPerFp), then the low-FP effects. */
function fpDropped(st, c, before, cost) {
  const F = st.rules.fatigue || {};
  // spent below 0: HP too
  const below = Math.max(0, -Math.min(0, before - cost) - Math.max(0, -before));
  if (below > 0 && F.hpPerFp > 0) {
    const hp = Math.ceil(below * F.hpPerFp);
    const was = c.hp;
    c.hp -= hp;
    log(st, `${c.id} pushes past exhaustion: ${hp} HP · HP ${c.hp}/${c.maxHp}`);
    afterHpChange(st, c, was);
  }
  fatigueCheck(st, c, true);
}

/**
 * Low-FP effects (rules.fatigue.effects): the modifiers of every band `c` is in (read by condMod as c.fatigue),
 * going down when a band says so, and a band's roll when FP was just spent while in it.
 */
export function fatigueCheck(st, c, spent = false) {
  const list = st.rules.fatigue?.effects || [];
  if (!list.length || !(c.maxFp > 0)) return;
  const vars = formulaVars(c);
  const mods = {};
  const now = [];
  for (const e of list) {
    const at = evalFormula(e.below, vars);
    if (at === null || c.fp > at) continue;
    now.push(e);
    for (const [k, f] of Object.entries(e.mods || {})) mods[k] = (mods[k] || 0) + Math.round(evalFormula(f, vars) ?? 0);
  }
  const was = (c.fatigue?.bands || []);
  c.fatigue = { mods, bands: now.map(e => e.text || e.below) };
  for (const e of now) if (e.text && !was.includes(e.text)) log(st, `${c.id}: ${e.text}`);
  for (const e of now) {
    if (c.status !== 'ok') break;
    if (e.status === 'down') { releaseHolds(st, c); c.status = 'down'; c.exhausted = true; c.downTurn = Number(st.turnNo) || 0; log(st, `${c.id} collapses from exhaustion (${c.fpName || 'FP'} ${c.fp})`); fireAllyDown(st, c); break; }
    if (spent && e.roll) {
      const mod = Math.round(evalFormula(e.roll.mod, vars) ?? 0);
      const r = check(st, attrRoll(st, c, e.roll.stat) + mod);
      log(st, `${c.id} stays conscious? ${attrName(c, e.roll.stat, packOf(st))}${mod ? ` ${signed(mod)}` : ''} ${describeRoll(r)}`);
      if (!r.success) { releaseHolds(st, c); c.status = 'down'; c.exhausted = true; c.downTurn = Number(st.turnNo) || 0; log(st, `${c.id} passes out from exhaustion`); fireAllyDown(st, c); break; }
    }
  }
}

/**
 * Back up after passing out from exhaustion (rules.fatigue.wake): FP becomes `fp` (formula; '' = 0, i.e. as tired as
 * it can be without passing out again), and `condition` (a rules condition name) is put on when given.
 */
export function wakeUp(st, c, why, condition = '') {
  const W = st.rules.fatigue?.wake || {};
  const v = W.fp ? evalFormula(W.fp, formulaVars(c)) : 0;
  c.fp = Math.max(fpFloorOf(st, c), Math.min(c.maxFp, Math.round(v ?? 0)));
  c.status = 'ok';
  c.exhausted = false;
  log(st, `${why} · ${fpText(st.rules, c)}`);
  fatigueCheck(st, c);
  if (condition) putCondition(st, null, c, condition);
}
const fpFloorOf = (st, c) => { const f = st.rules.fatigue?.min; const v = f ? evalFormula(f, formulaVars(c)) : 0; return v === null || v === undefined ? 0 : Math.min(0, Math.floor(v)); };

/**
 * A two-step ability (macro deliver: a missile or a touch): the cast roll charges it, paid now; the next use delivers it
 * with the deliver skill as an attack the target can defend against.
 */
function chargeAbility(st, a, w, mod) {
  const bonus = condMod(a, 'skill', w) + (Number(mod) || 0);
  const r = check(st, w.skill + bonus, { extra: diceMod(a, 'skill', w) });
  log(st, `${a.id} casts ${w.name}${w.power ? ` (power ${w.power})` : ''}${bonus ? ` (${signed(bonus)})` : ''}: ${describeRoll(r)}`);
  if (!r.success) return;
  spendFp(st, a, w);
  const D = w.hb.deliver;
  a.charges = [...(a.charges || []).filter(x => x.weapon !== w.name), { weapon: w.name, power: w.power || 0, left: D.turns || 0, turn: Number(st.turnNo) || 0 }];
  log(st, `${a.id} holds ${w.name} ready${D.turns ? ` (${D.turns} turn${D.turns === 1 ? '' : 's'})` : ''}: its next use ${D.use === 'melee' ? 'touches' : 'throws'} it with ${D.skill}`);
}

/** Deliver a charged ability: an attack with the deliver skill (the target defends), then its effect or damage. */
function deliverCharge(st, a, t, w, held, step) {
  const D = w.hb.deliver;
  a.charges = (a.charges || []).filter(x => x !== held);
  const sk = findSkill(a, D.skill);
  const value = sk && norm(sk.name) === norm(D.skill) ? sk.value : attrRoll(st, a, D.skill);
  const dw = { ...w, skill: value, use: D.use, ranged: D.use === 'ranged', defendWith: D.defenses.length ? D.defenses : w.defendWith, hb: { ...w.hb, deliver: null } };
  log(st, `${a.id} ${D.use === 'melee' ? 'touches' : 'throws'} ${w.name} (${sk ? sk.name : D.skill} ${value})`);
  if (t.side === a.side) { applyHit(st, a, t, dw, 0, null); return; }
  if (hasArea(dw)) { areaAttack(st, a, t, dw, step); return; }
  attack(st, a, t, dw, step.mod, step.location);
}

/** The rules' off-hand attack modifier (held.offHand formula), 0 when none. */
function offHandMod(st, a) {
  const f = st.rules.held?.offHand;
  return f ? Math.round(evalFormula(f, formulaVars(a)) ?? 0) : 0;
}

/** Opponents that could hit `c` in melee right now (used for retreat reactions). */
/** A move to a position the step names (step.to, the active space's value: a grid square…), at most the mover's Move. */
function moveToSpot(st, actor, step, source) {
  if (conditions(actor).some(x => x.stuck)) { log(st, `${actor.id} can't move (${conditions(actor).filter(x => x.stuck).map(x => x.name).join(', ')})`); return; }
  if (runTriggers(st, 'move', { subject: actor, other: null, vars: { YARDS: Number(step.yards) || effMove(actor) } }).cancel) { log(st, `${actor.id} can't move`); return; }
  const threatened = threats(st, actor);
  const before = posText(actor.pos);
  const moved = moveTo(actor, step.to, clampYards(step.yards, effMove(actor)));
  if (moved === null) { log(st, `${actor.id} can't move to ${JSON.stringify(step.to)}: this space has no moveTo`); return; }
  if (moved > 0) releaseHolds(st, actor);
  log(st, `${actor.id} moves ${moved} yd · ${before} → ${posText(actor.pos)}`);
  if (source !== 'player') return;
  fireApproach(st, actor);
  const still = threats(st, actor);
  fireRetreat(st, actor, threatened.filter(id => !still.includes(id)));
}

function threats(st, c) {
  return opponents(st, c).filter(o => o.weapons.some(w => !w.ranged && inReach(o, w, c))).map(o => o.id);
}

// ── attack, defense, damage ────────────────────────────────────────────

/** Bonus for aiming: the pack's, else the Combat rules'. */
export const aimBonus = (st) => (packOf(st).aim ?? st.rules.aimBonus) || 0;
/** The aim bonus for weapon `w`: the rules' aiming.bonus formula ({ACC} the weapon's accuracy, {TURNS} turns aimed), else aimBonus. */
export function aimBonusFor(st, a, w) {
  const f = st.rules.aiming?.bonus;
  if (!f) return aimBonus(st);
  const acc = Number.isFinite(Number(w?.acc)) ? Number(w.acc) : Math.round(evalFormula(w?.hb?.acc, formulaVars(a)) ?? 0);
  return Math.round(evalFormula(f, { ...formulaVars(a), ACC: acc, TURNS: Math.max(1, Number(a.aimTurns) || 1) }) ?? 0);
}

/** Range modifier for `w` at `yards` (rules.rangeMods: tables and formulas; entries with no match only count for ranged attacks). */
export function rangeMod(st, w, yards) {
  if (!(yards > 0)) return 0;
  let m = 0;
  for (const r of st.rules.rangeMods || []) {
    if (r.to) continue; // goes to a pool kind or dice variable instead (poolOpts)
    if (r.match.length ? !r.match.some(k => attackKeywords(w).includes(` ${k} `)) : !w.ranged) continue;
    if (r.table.length) { const row = r.table.find(x => yards <= x.upTo) || r.table[r.table.length - 1]; m += row.mod; }
    if (r.mod) m += Math.round(evalFormula(r.mod, { YARDS: yards }) ?? 0);
  }
  return m;
}

/**
 * The value a resisted ability is rolled at against `t`: capped by the rules' resistCap ({SKILL} the caster's value,
 * {RESIST} the target's), e.g. "min({SKILL}, max(16, {RESIST}))".
 */
function cappedSkill(st, a, t, w, value) {
  const cap = w?.ability && w.resist && t && t.side !== a.side ? resistCapOf(st, w) : '';
  if (!cap) return value;
  const resist = attrRoll(st, t, w.resist) + condMod(t, 'resist', w);
  const v = evalFormula(cap, { ...formulaVars(a), SKILL: value, RESIST: resist });
  return v === null ? value : Math.min(value, Math.floor(v));
}
/**
 * Retreat bonus for defense `d` (only in packs where the defender rolls and may step back). The rules' retreatBonus is
 * one number for every defense, or a map per defense kind ({ dodge: 3, parry: 1, block: 1, default: 0 }).
 * Without `d`: the largest bonus (does retreating help at all?).
 */
export function retreatBonus(st, d = null) {
  const pk = packOf(st);
  if (pk.defense.model !== 'active' || !pk.defense.retreat) return 0;
  const rb = st.rules.retreatBonus;
  if (!rb || typeof rb !== 'object') return Number(rb) || 0;
  if (!d) return Math.max(0, ...Object.values(rb).map(Number).filter(Number.isFinite));
  const kind = defenseKind(pk, d);
  return Number(rb[kind] ?? rb.default ?? 0) || 0;
}

/** Retreat bonus as text for the defend panel: "+3", or "+3 dodge, +1 parry, +1 block". */
export function retreatText(st) {
  const rb = st.rules.retreatBonus;
  if (!retreatBonus(st)) return '';
  if (!rb || typeof rb !== 'object') return signed(Number(rb) || 0);
  return Object.entries(rb).filter(([, n]) => Number(n)).map(([k, n]) => `${signed(Number(n))} ${k === 'default' ? 'other' : k}`).join(', ');
}

/** Modifier on defense `d` of `t` from conditions and macros: "defense" ones, plus ones that name its kind (block…). */
export function defenseMod(st, t, d, w = null) {
  return sumParts(defenseParts(st, t, d, w));
}
/** defenseMod as named parts. */
export function defenseParts(st, t, d, w = null) {
  const kind = defenseKind(packOf(st), d);
  return [...condParts(t, 'defense', w), ...(kind && kind !== 'defense' ? condParts(t, kind, w) : [])];
}

const sumParts = (list) => list.reduce((n, x) => n + (Number(x.n) || 0), 0);
/** The target's modifiers in the attacker's math: "goblin prone". */
const theirs = (t, list) => list.map(x => ({ label: `${t.id} ${x.label}`, n: x.n }));
/** The math of a roll's value: its base (by name), the modifiers, and a cap when one lowered it. */
function mathParts(name, base, parts, value) {
  const out = [{ label: name, n: Number(base) || 0 }, ...parts];
  const left = value - sumParts(out);
  if (left) out.push({ label: 'capped', n: left });
  return out;
}

/**
 * The fixed number an attack must reach in packs with a passive defense (armor class):
 * the sheet's own value, else the pack's base + the defense stat's modifier (+ armor, when armor adds to it).
 */
export function defenseNumber(st, t) {
  const p = packOf(st);
  let v;
  if (Number.isFinite(Number(t.ac)) && t.ac !== null && t.ac !== '') v = Number(t.ac);
  else {
    v = p.defense.passiveBase + (p.defense.passiveStat ? statMod(st, attrValue(t, p.defense.passiveStat), p.defense.passiveStat) : 0);
    if (p.armor === 'class') v += effDr(t);
  }
  return v + sumParts(passiveMods(st, t));
}
/** The modifiers in a passive defense number, by name. */
function passiveMods(st, t) {
  const own = String(packOf(st).defense.passiveName || '').trim().toLowerCase();
  return [...condParts(t, 'defense'), ...(own && own !== 'defense' ? condParts(t, own) : [])];
}
/** defenseNumber as named parts: the base number, then its modifiers. */
export function defenseNumberParts(st, t) {
  const mods = passiveMods(st, t);
  const total = defenseNumber(st, t);
  return [{ label: `${t.id}`, n: total - sumParts(mods) }, ...mods];
}

/**
 * Rate of fire and recoil of `w`: the sheet text ("RoF 3", "Rcl 2") first, else the macro attack fields `rof` / `recoil`
 * (formulas, read with the user's variables and the ability's {N} / {LEVEL}).
 */
export function withFireRate(a, w) {
  if (!w?.hb || (!w.hb.rof && !w.hb.recoil)) return w;
  const vars = { ...formulaVars(a), N: Number(w.power) || 0, LEVEL: levelOf(a, w) };
  const val = (f) => { const v = evalFormula(f, vars); return Number.isFinite(v) ? Math.max(1, Math.floor(v)) : null; };
  const out = { ...w };
  if (!(Number(w.rof) > 1) && w.hb.rof && val(w.hb.rof)) out.rof = val(w.hb.rof);
  if (!(Number(w.recoil) > 0) && w.hb.recoil && val(w.hb.recoil)) out.recoil = val(w.hb.recoil);
  return out;
}

export function attack(st, a, t, w, mod, location = null, { noWait = false } = {}) {
  const p = packOf(st);
  w = withFireRate(a, w);
  // an aimed blow (hit locations on for the target): the location's penalty, and the hit lands there
  const loc = locationsOn(st, t) && location ? findLocation(st, location, t) : null;
  if (loc) w = { ...w, hitLoc: loc.name };
  const rof = Math.max(1, Number(w.rof) || 1) * Math.max(1, Number(w.pellets) || 1);
  const rf = st.rules.rapidFire || {};
  const rofBonus = rof > 1 && rf.bonus ? Math.round(evalFormula(rf.bonus, { ROF: rof }) ?? 0) : 0;
  // every modifier by name: the log's math lists them
  const parts = [
    ...(a.aimed ? [{ label: 'aim', n: aimBonusFor(st, a, w) }] : []),
    ...(w.offHand ? [{ label: 'off-hand', n: offHandMod(st, a) }] : []),
    ...condParts(a, 'attack', w),
    ...theirs(t, condParts(t, 'attacked', w)),
    { label: 'mod', n: Number(mod) || 0 }, ...(loc ? [{ label: loc.name, n: loc.mod }] : []),
    // effects' `aimed` mod (a marksman): off an aimed location's penalty, never past 0
    ...(loc && loc.mod < 0 ? [{ label: 'aimed', n: Math.min(-loc.mod, Math.max(0, condMod(a, 'aimed', w))) }] : []),
    { label: 'range', n: rangeMod(st, w, dist(a, t)) }, { label: 'rapid fire', n: rofBonus },
    ...collect('attackMods', st, a, t, w),
  ].filter(x => x.n);
  const bonus = sumParts(parts);
  a.aimed = false; a.aimTurns = 0;
  const value = cappedSkill(st, a, t, w, w.skill + bonus);
  const math = mathParts(w.name, w.skill, parts, value);
  const hitsOf = (margin) => (rof > 1 && rf.hits ? Math.max(1, Math.min(rof, Math.floor(evalFormula(rf.hits, { MARGIN: margin, ROF: rof, RECOIL: Number(w.recoil) || 1 }) ?? 1))) : 1);
  const extra = diceMod(a, 'attack', w, t);
  if (p.defense.model === 'passive') {
    // no defense roll: the attack must reach the target's armor class
    // roll-over packs: the total must reach the number; roll-under packs: the number comes off the value rolled under
    // hits direct: no defense, so no defense number either
    const direct = !defendable(w);
    const ap = direct ? 0 : armorPierceOf(a, w);
    const dn0 = direct ? 0 : defenseNumber(st, t);
    const dn = Math.max(0, dn0 - ap);
    const dps = direct ? [] : [...defenseNumberParts(st, t), ...(ap ? [{ label: 'armor-pierce', n: -(dn0 - dn) }] : [])];
    let r = p.test === 'under'
      ? check(st, value - dn, { extra, parts: [...math, ...dps.map((x, i) => ({ label: i ? x.label : `${t.id}'s ${p.defense.passiveName}`, n: -x.n }))], ...poolOpts(st, a, w, dist(a, t)) })
      : check(st, value, { dc: dn, dcParts: dps, vs: p.defense.passiveName, extra, parts: math, ...poolOpts(st, a, w, dist(a, t)) });
    a.lastRoll = lastRollOf(r);
    useUp(st, a, 'attack');
    log(st, `${a.id} ${w.name} → ${t.id}${loc ? ` at the ${loc.name}` : ''}${bonus ? ` (${signed(bonus)})` : ''}: ${describeRoll(r)}`);
    r = rollStage(st, a, t, w, r);
    if (!r.success) return;
    // hits direct: no defense reactions either (block, parry, dodge…)
    if (direct) log(st, `${w.name} hits direct: ${t.id} can't defend`);
    const hm = direct ? r.margin : hitStage(st, a, t, w, r);
    if (hm === null) return;
    if (r.crit === 'success') log(st, `Critical hit on ${t.id}`);
    passiveReaction(st, t, a);
    hitTimes(st, a, t, w, hm, r.crit, hitsOf(hm));
    return;
  }
  let r = check(st, value, { extra, parts: math, ...poolOpts(st, a, w, dist(a, t)) });
  a.lastRoll = lastRollOf(r);
  useUp(st, a, 'attack');
  log(st, `${a.id} ${w.name} → ${t.id}${loc ? ` at the ${loc.name}` : ''}${bonus ? ` (${signed(bonus)})` : ''}: ${describeRoll(r)}`);
  r = rollStage(st, a, t, w, r);
  // opposed packs (meet-or-beat): the attack isn't stopped by its own target number, only by the defense roll (or a
  // critical failure); with nothing to defend with, the target number decides. Roll-under packs need the roll made.
  const vsRoll = p.defense.model === 'opposed' && p.test === 'over';
  if (!r.success && !(vsRoll && r.crit !== 'failure')) return;
  if (!defendable(w)) {
    // hits direct: rolled, but no defense roll and no defense reactions
    if (!r.success) return;
    log(st, `${w.name} hits direct: ${t.id} can't defend`);
    passiveReaction(st, t, a);
    hitTimes(st, a, t, w, r.margin, r.crit, hitsOf(r.margin));
    return;
  }
  const hm = hitStage(st, a, t, w, r, vsRoll);
  if (hm === null) return;
  if (hm !== r.margin) r = { ...r, margin: hm, total: r.total - (r.margin - hm) };
  const hits = hitsOf(r.margin);
  if (hits > 1) log(st, `${hits} of ${rof} shots hit`);
  if (r.crit === 'success' && p.crit.effect === 'nodefense') {
    log(st, `Critical hit: ${t.id} can't defend`);
    passiveReaction(st, t, a);
    hitTimes(st, a, t, w, r.margin, r.crit, hits);
    return;
  }
  st.pending = { type: 'defend', attacker: a.id, target: t.id, weapon: { ...w }, margin: r.margin, crit: r.crit, hits, ...(p.defense.model === 'opposed' ? { roll: { total: r.total, margin: r.margin, success: r.success, rank: Number(r.rank) || 0, level: r.level || '' } } : {}) };
  if (t.controller === 'user' && !noWait) return; // the UI asks the user, then calls finishDefense

  const plan = plannedDefense(st, t, a, w);
  finishDefense(st, plan.defense, { note: plan.note });
}

/**
 * Triggers 'roll': an attack roll is made ({ROLL}, {MARGIN}, {SUCCESS}, the pack's {S_…} symbols). mod: added to the
 * roll (a spent luck point, a bless); cancel: it fails. A critical stays what it was. The roll as it now stands.
 */
function rollStage(st, a, t, w, r) {
  const x = runTriggers(st, 'roll', { subject: a, other: t, w, vars: { ROLL: Number(r.total) || 0, MARGIN: Number(r.margin) || 0, SUCCESS: r.success ? 1 : 0 } });
  if (x.cancel) { log(st, `${a.id} ${w.name}: the roll fails`); return { ...r, success: false, crit: r.crit === 'success' ? null : r.crit }; }
  if (!x.mod) return r;
  const under = packOf(st).test === 'under';
  const margin = (Number(r.margin) || 0) + x.mod;
  const success = r.crit === 'success' ? true : r.crit === 'failure' ? false : margin >= 0;
  log(st, `${a.id} ${w.name}: roll ${signed(x.mod)} → ${success ? 'success' : 'failure'} by ${Math.abs(margin)}`);
  return { ...r, margin, total: (Number(r.total) || 0) + (under ? -x.mod : x.mod), success };
}

/**
 * Triggers 'hit': an attack would hit `t` (before its defense roll, if any). mod: raises its defense against this
 * attack (the margin goes down by it: below 0 it misses); cancel: it misses. The margin left, or null for a miss.
 */
function hitStage(st, a, t, w, r, opposed = false) {
  const x = runTriggers(st, 'hit', { subject: t, other: a, w, vars: { ROLL: Number(r.total) || 0, MARGIN: Number(r.margin) || 0 } });
  if (x.cancel) { log(st, `${a.id} ${w.name} misses ${t.id}`); return null; }
  const margin = (Number(r.margin) || 0) - (x.mod || 0);
  if (x.mod && margin < 0 && !opposed && r.crit !== 'success') { log(st, `${a.id} ${w.name} misses ${t.id} now (${signed(-x.mod)})`); return null; }
  return margin;
}

/** Several hits from one attack (rapid fire): each does its own damage (and lands at its own random location). */
function hitTimes(st, a, t, w, margin, crit, n) {
  for (let i = 0; i < Math.max(1, n); i++) { if (!['ok', 'down'].includes(t.status) && i > 0) break; applyHit(st, a, t, w, margin, crit); }
}

/** No defense roll is possible: a planned non-defense reaction to being attacked (counterattack…) still happens. */
function passiveReaction(st, t, a) {
  const r = st.reactions.find(x => x.actor === t.id && x.trigger === 'if_attacked' && !x.fired && (!x.target || x.target === a.id));
  if (!r || defenseActions(st).includes(r.action)) return;
  enqueueNow(st, [{ t: 'reaction', reaction: r, target: a.id }]);
}

/** Defenses follow the phase rule too: one made with an item (a parry, a block) must reach the attacker's phase. */
export function phaseDefenses(t, a, list) {
  return list.filter(d => { const dw = defenseWeapon(t, d); return !dw || !phaseBlock(t, a, dw); });
}

/** Defense chosen by the defender's pre-planned reaction, or a fallback. */
function plannedDefense(st, t, a, w = null) {
  const ok = phaseDefenses(t, a, usableDefenses(st, t, w));
  const r = st.reactions.find(x => x.actor === t.id && x.trigger === 'if_attacked' && !x.fired && (!x.target || x.target === a.id));
  if (r) {
    if (defenseActions(st).includes(r.action)) r.fired = true; // other reactions are marked when they run
    if (r.action === 'none') return { defense: null, note: 'pre-planned: no defense' };
    if (defenseActions(st).includes(r.action)) {
      const d = findDefense(t, r.action, r.arg);
      if (d && ok.includes(d)) return { defense: d.name, note: 'pre-planned' };
    } else {
      // a non-defense reaction (e.g. counterattack) happens after this attack resolves
      enqueueNow(st, [{ t: 'reaction', reaction: r, target: a.id }]);
    }
  }
  const d = bestDefense(t, ok);
  return { defense: d ? d.name : null, note: d ? 'fallback: no planned defense' : noDefenseWhy(st, t, w) };
}

/**
 * Resolve the pending attack with the given defense (by name) or none.
 * opts: { mod, retreat, note }
 */
export function finishDefense(st, defenseName, opts = {}) {
  const p = st.pending;
  if (!p || (p.type && p.type !== 'defend')) return;
  st.pending = null;
  const a = byId(st, p.attacker);
  const t = byId(st, p.target);
  const note = opts.note ? ` [${opts.note}]` : '';
  let hits = Math.max(1, Number(p.hits) || 1);
  let d = defenseName ? t.defenses.find(x => x.name === defenseName) : null;
  // triggers 'defense': before the defense roll. defendWith: { stat, mod }: defend with that roll instead; mod: + to
  // the defense roll; cancel: the attack is stopped
  const dx = runTriggers(st, 'defense', { subject: t, other: a, w: p.weapon, defense: defenseOf(st, d), vars: { MARGIN: Number(p.margin) || 0, ...defenseVars(st, d) } });
  if (dx.cancel) { log(st, `${t.id} stops ${a.id}'s ${p.weapon.name}`); defendedStage(st, t, a, p.weapon, 0); return; }
  if (dx.mod) opts = { ...opts, mod: (Number(opts.mod) || 0) + dx.mod };
  if (dx.defendWith) {
    const D = dx.defendWith;
    const value = attrRoll(st, t, D.stat) + (Number(D.mod) || 0) + (Number(opts.mod) || 0);
    const r = p.roll ? opposedRoll(st, value, p.roll) : check(st, value);
    useUp(st, t, 'defense');
    log(st, `${t.id} defends with ${attrName(t, D.stat, packOf(st))}${D.mod ? ` ${signed(D.mod)}` : ''}${note}: ${describeRoll(r)}${r.opposed ? (r.success ? ' → stops it' : ` → the attack wins by ${r.net}`) : ''}`);
    if (r.success) { defendedStage(st, t, a, p.weapon, r.margin, { name: D.stat }); return; }
    if (r.opposed) p.margin = r.net;
    hitTimes(st, a, t, p.weapon, p.margin || 0, p.crit || null, hits);
    return;
  }
  if (d && !phaseDefenses(t, a, usableDefenses(st, t, p.weapon)).includes(d)) {
    const kind = defenseKind(packOf(st), d);
    const why = !allowedDefenses(t, p.weapon, packOf(st)).includes(d) ? `can't ${kind} ${p.weapon.name}`
      : conditions(t).some(x => x.kind === 'nodefense') ? "can't defend now" : againMod(packOf(st), t, d) === null ? `already used ${kind} this turn` : `has nothing in hand to ${kind} with`;
    log(st, `${t.id} ${why}`);
    d = null;
  }
  if (!d) {
    log(st, `${t.id}: no defense${note}`);
    // an opposed roll with no defense against it: the attack's own target number decides
    if (p.roll && !p.roll.success) { log(st, `${a.id} ${p.weapon.name} misses ${t.id}`); return; }
    hitTimes(st, a, t, p.weapon, p.margin || 0, p.crit || null, hits);
    return;
  }
  const tried = [];
  while (d) {
    tried.push(defenseKind(packOf(st), d));
    const r = rollDefense(st, t, d, p, opts, note);
    if (r && r.success) {
      // rapid fire: a made defense stops only some of the hits (rules.rapidFire.dodged)
      const rf = st.rules.rapidFire || {};
      if (hits > 1 && rf.dodged) {
        const stopped = Math.max(1, Math.floor(evalFormula(rf.dodged, { MARGIN: r.margin, RECOIL: Number(p.weapon.recoil) || 1 }) ?? hits));
        hits -= stopped;
        log(st, `${t.id} avoids ${Math.min(stopped, hits + stopped)} of ${hits + stopped} hits`);
        if (hits > 0) hitTimes(st, a, t, p.weapon, p.margin || 0, p.crit || null, hits);
      }
      defendedStage(st, t, a, p.weapon, r.margin, d);
      return;
    }
    // an all-out defense (maneuver self.defenses): another, different defense after a failed one
    const extra = conditions(t).find(x => Number(x.defenses) > 0);
    if (!extra) break;
    const next = bestDefense(t, phaseDefenses(t, a, usableDefenses(st, t, p.weapon)).filter(x => !tried.includes(defenseKind(packOf(st), x))));
    if (!next) break;
    extra.defenses -= 1;
    log(st, `${t.id} defends again (${extra.name.replace(/ \(.*\)$/, '')})`);
    d = next;
    opts = { ...opts, retreat: false };
  }
  hitTimes(st, a, t, p.weapon, p.margin || 0, p.crit || null, hits);
}

/** Triggers 'defended': `t` stopped `a`'s attack ({MARGIN}: what the defense made it by). */
function defendedStage(st, t, a, w, margin, d = null) {
  runTriggers(st, 'defended', { subject: t, other: a, w, defense: defenseOf(st, d), vars: { MARGIN: Number(margin) || 0, ...defenseVars(st, d) } });
}

/** The defense used, as triggers see it: { name, kind } (lower case), or null. */
function defenseOf(st, d) {
  if (!d) return null;
  return { name: String(d.name || '').toLowerCase(), kind: String(defenseKind(packOf(st), d) || d.name || '').toLowerCase() };
}
/** {D_<NAME>} and {D_<KIND>} = 1 for the defense used ({D_PARRY}, {D_DODGE}…). */
function defenseVars(st, d) {
  const x = defenseOf(st, d);
  if (!x) return {};
  const key = (n) => `D_${String(n).toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`;
  return { [key(x.name)]: 1, [key(x.kind)]: 1 };
}

/**
 * A trigger's `strike`: `by` attacks `t` now with its best ready weapon (or spec.weapon). spec: true or
 * { roll, weapon, mod }. roll (default true): a normal attack, rolled against t's defense or armor class (t defends as
 * planned, never waiting for a choice); roll: false: the blow just lands (its damage and conditions). mod: a formula.
 */
export function strikeAt(st, by, t, spec, vars = {}) {
  if (!by || !t || by === t || t.status !== 'ok' && t.status !== 'down') return;
  const S = spec && typeof spec === 'object' ? spec : {};
  const named = S.weapon ? findWeapon(by, String(S.weapon)) : null;
  const bw = named || pickWeapon(by, t) || by.weapons.find(v => !v.ability && fxOf(v) === 'damage' && isReady(st.rules, by, v));
  if (!bw) { log(st, `${by.id} has nothing to strike ${t.id} with`); return; }
  const mod = Math.round(evalFormula(S.mod, vars) ?? 0);
  if (S.roll === false) { log(st, `${by.id} strikes ${t.id} with ${bw.name}`); applyHit(st, by, t, bw, Number(vars.MARGIN) || 0, null); return; }
  const was = st.pending;
  st.pending = null;
  log(st, `${by.id} strikes at ${t.id}`);
  attack(st, by, t, bw, mod, null, { noWait: true });
  if (was && !st.pending) st.pending = was;
}

/** One defense roll against the pending attack (abilities used as a defense pay their cost). The roll, or null. */
function rollDefense(st, t, d, p, opts, note) {
  const pk = packOf(st);
  const again = againMod(pk, t, d) || 0;
  const kind = defenseKind(pk, d);
  t.defUsed = { ...(t.defUsed || {}), [kind]: (Number(t.defUsed?.[kind]) || 0) + 1 };
  if (d.ability) {
    const w = findWeapon(t, d.ability);
    const eff = w ? effectiveWeapon(st, t, w, 0) : null;
    if (eff && !canAfford(t, eff, st)) { log(st, `${t.id} ${d.name}: not enough ${pool(t, eff.resource).name}`); return null; }
    if (eff) spendFp(st, t, eff);
    if (w?.hb?.asDefense?.action) { t.owed = (Number(t.owed) || 0) + 1; }
  }
  const dp = [{ label: d.name, n: d.value }, ...defenseParts(st, t, d, p.weapon), { label: 'again', n: again }, { label: 'retreat', n: opts.retreat ? retreatBonus(st, d) : 0 }, { label: 'mod', n: Number(opts.mod) || 0 }].filter(x => x.n);
  const value = sumParts(dp);
  const dd = diceMod(t, 'defense', p.weapon);
  const r = p.roll ? opposedRoll(st, value, p.roll, { extra: dd, parts: dp, ...poolOpts(st, t, d) }) : check(st, value, { extra: dd, parts: dp, ...poolOpts(st, t, d) });
  useUp(st, t, 'defense');
  if (kind !== 'defense') useUp(st, t, kind);
  log(st, `${t.id} ${d.name}${opts.retreat ? ' + retreat' : ''}${again ? ` (again: ${signed(again)})` : ''}${note}: ${describeRoll(r)}${r.opposed ? (r.success ? ' → stops it' : ` → the attack wins by ${r.net}`) : ''}`);
  // what the attack won by against this roll ({MARGIN} for its damage)
  if (r.opposed && !r.success) p.margin = r.net;
  return r;
}

/**
 * A defense roll against an attack's roll (pack defense.model 'opposed'). `att`: { total, margin, success }.
 * Meet-or-beat packs: the defense total must reach the attack total (ties as the pack says). Roll-under packs: the
 * defense must succeed by at least as much as the attack did. Returns the roll with success = stopped it, and
 * net = what the attack won by.
 */
export function opposedRoll(st, value, att, { extra = 0, ...more } = {}) {
  const pk = packOf(st);
  const attackerTies = pk.defense.ties === 'attacker';
  if (pk.defense.compare === 'levels' && pk.levels?.length) {
    // the higher result level wins; on the same level, the margins decide (ties as the pack says)
    const r = check(st, value, { extra, ...more });
    const ar = att.success ? Number(att.rank) || 0 : -1, dr = r.success ? Number(r.rank) || 0 : -1;
    const stopped = r.crit === 'success' || (r.crit !== 'failure' && (dr > ar || (dr === ar && (r.margin > att.margin || (r.margin === att.margin && !attackerTies)))));
    return { ...r, success: stopped, opposed: true, net: stopped ? 0 : Math.max(0, (Number(att.margin) || 0) - (r.success ? Number(r.margin) || 0 : 0)) };
  }
  if (pk.test === 'over') {
    const r = check(st, value, { dc: att.total + (attackerTies ? 1 : 0), vs: 'the attack', extra, ...more });
    const stopped = r.crit === 'success' || (r.crit !== 'failure' && r.total >= att.total + (attackerTies ? 1 : 0));
    return { ...r, success: stopped, opposed: true, net: att.total - r.total };
  }
  const r = check(st, value, { extra, ...more });
  const stopped = r.crit === 'success' || (r.success && (r.margin > att.margin || (r.margin === att.margin && !attackerTies)));
  return { ...r, success: stopped, opposed: true, net: r.success ? att.margin - r.margin : att.margin };
}

/** Why `t` has no defense against `w` (for the log). */
function noDefenseWhy(st, t, w) {
  if (!t.defenses.length) return 'no defense on sheet';
  if (conditions(t).some(x => x.kind === 'nodefense')) return "can't defend now";
  const works = allowedDefenses(t, w, packOf(st));
  if (!works.length) return `no defense that works against ${w?.name || 'this'}`;
  return 'its defenses are used up this turn';
}

/**
 * Roll damage for a hit. The pack decides whether armor soaks damage, whether wound multipliers apply,
 * which stat adds its modifier, and what a critical hit does (double dice / max dice).
 */
/**
 * The stat modifier added to a weapon's damage: a pack rule whose word is in the weapon's name or stat text
 * (damage.bonus.weapons: the best of its stats), else the melee / ranged stat. Abilities and improvised attacks add none.
 */
export function damageStatBonus(st, a, w) {
  if (w.ability || w.improvised) return { bonus: 0, by: '' };
  const p = packOf(st);
  const text = `${w.name} ${w.tags || ''}`.toLowerCase();
  const rule = (p.damage.bonus.weapons || []).find(x => new RegExp(`\\b${x.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text));
  const stats = rule ? rule.stats : [w.ranged ? p.damage.bonus.ranged : p.damage.bonus.melee].filter(Boolean);
  if (!stats.length) return { bonus: 0, by: '' };
  const best = stats.map(s => ({ s, v: statMod(st, attrValue(a, s), s) })).reduce((b, x) => (x.v > b.v ? x : b));
  return { bonus: best.v, by: rule ? `${rule.match}: ${attrName(a, best.s, p)}` : '' };
}

/** The resource attack `w` damages instead of HP (macro attack field `track`), as a pool of `t`; null = HP. */
function damageTrack(st, t, w) {
  const name = String(w?.hb?.track || '').trim();
  if (!name) return null;
  const n = name.toLowerCase();
  const isFp = n === 'fp' || n === String(t.fpName || 'FP').toLowerCase();
  if (!isFp && !(t.pools || []).some(p => p.name.toLowerCase() === n)) {
    log(st, `${w.name}: ${t.id} has no "${name}" to damage · it takes HP damage instead`);
    return null;
  }
  return pool(t, isFp ? t.fpName || 'FP' : name);
}

/** Damage to a second track: the resource goes down (the first resource / FP also gets the rules' fatigue). */
function trackDamage(st, a, t, w, pl, d) {
  const before = pl.cur;
  const left = pl.name === (t.fpName || 'FP') ? before - d.injury : Math.max(0, before - d.injury);
  pl.set(left);
  const math = (d.dice.length ? `${d.dice.join(' + ')}${d.add ? ` ${d.add > 0 ? '+' : '-'} ${Math.abs(d.add)}` : ''} = ${d.full}` : `${d.full}`) + (d.half ? ` (saved: half) = ${d.halved}` : '') + (d.factor !== 1 ? ` × ${Math.round(d.factor * 100) / 100} = ${d.total}` : '');
  log(st, `Damage ${d.count ? `${d.count}d${d.sides}${d.moreTxt}${signed(d.add)}` : `${d.add}`}${d.type ? ` ${d.type}` : ''} to ${pl.name}: ${math}${d.soak ? ` − DR ${d.dr}` : ''} → ${d.injury} ${pl.name} · ${t.id} ${pl.name} ${left}/${pl.max}`);
  if (pl.name === (t.fpName || 'FP')) fpDropped(st, t, before, d.injury);
  if (t.status !== 'ok') releaseHolds(st, t);
}

/**
 * opts: crit · half (a made save) · factor (area falloff: damage × factor before armor) · from (where pushes come from:
 * an explosion's center) · noPush.
 * Returns { injury, loc } (injury 0 when nothing got through).
 */
export function applyDamage(st, a, t, w, opts = {}) {
  const parts = damageParts(w);
  if (!parts.length) return applyDamageOnce(st, a, t, w, opts);
  // damage effects (deals): each part is its own damage roll with its own type, so an immunity, resistance or weakness
  // counts for that part only (a cold-immune enemy hit by a sword of cold takes the slash, not the cold)
  let injury = 0, loc = null, first = true;
  if (w.damage) { const r = applyDamageOnce(st, a, t, primaryOf(w), opts); injury += r.injury; loc = r.loc; first = false; }
  for (const p of parts) {
    if (t.status === 'dead') break;
    const wp = partOf(st, a, w, p);
    const r = applyDamageOnce(st, a, t, wp, { ...opts, noPush: opts.noPush || !first });
    injury += r.injury; loc = loc || r.loc; first = false;
  }
  return { injury, loc };
}

/** The attack's own damage (the sheet's) without its damage effects. */
const primaryOf = (w) => ({ ...w, hb: { ...w.hb, deals: [] } });
/** One damage effect of the attack as an attack of its own: that damage, that type. */
const partOf = (st, a, w, p) => ({ ...w, damage: { n: p.n, sides: p.sides, add: p.add, type: p.type, mult: woundMultOf(st, a, p.type, w) }, keywords: [...(Array.isArray(w.keywords) ? w.keywords : []), ...(p.type ? [p.type] : [])], hb: { ...w.hb, deals: [] } });
/** The damage parts of an attack's damage effects (homebrew deals, read: { n, sides, add, type }). */
export const damageParts = (w) => (Array.isArray(w?.hb?.deals) ? w.hb.deals.filter(p => p && (Number(p.n) > 0 || Number(p.add) !== 0)) : []);
/** Does it do damage: a damage roll on the sheet, or a damage effect. */
export const hasDamage = (w) => !!w?.damage || damageParts(w).length > 0;

function applyDamageOnce(st, a, t, w, { crit = null, half = false, factor = 1, from = null, noPush = false, margin = null } = {}) {
  if (immune(st, a, t, w)) return { injury: 0, loc: null }; // home-brew immunity / phases (also checked earlier on the normal hit path)
  // what the attacker can't deal (cantDeal: an immaterial one does no physical damage)
  { const k = a && w.damage ? cantDealTo(a, w) : ''; if (k) { log(st, `${a.id} can't deal ${k} damage: ${w.name}${w.damage.type ? ` (${w.damage.type})` : ''} does nothing to ${t.id}`); return { injury: 0, loc: null }; } }
  if (!w.damage) { log(st, `${a.id} ${w.name} hits ${t.id} · no damage linked on the sheet, adjust HP by hand if needed`); return { injury: 0, loc: null }; }
  const p = packOf(st);
  const { type } = w.damage;
  const n = Math.max(0, Number(w.damage.n) || 0); // 0 dice = flat damage
  const sides = Number(w.damage.sides) || 6;
  const mult = p.damage.multipliers ? (Number(w.damage.mult) || 1) : 1;
  const { bonus: statBonus } = a ? damageStatBonus(st, a, w) : { bonus: 0 };
  const dmgMod = a ? condMod(a, 'damage', w) : 0;
  if (dmgMod) useUp(st, a, 'damage');
  // damage from the margin (rules damageMargin, or the attack's own macro damageMargin): {MARGIN} = what the attack won by
  const mf = w.hb?.damageMargin || st.rules.damageMargin || '';
  const marginAdd = mf && Number.isFinite(Number(margin)) ? Math.round(evalFormula(mf, { ...formulaVars(a), ...rollVars(st, a?.lastRoll), MARGIN: Number(margin), N: Number(w.power) || 0, LEVEL: a ? levelOf(a, w) : 0 }) ?? 0) : 0;
  const add = (Number(w.damage.add) || 0) + statBonus + dmgMod + marginAdd;
  const critEffect = crit === 'success' ? p.crit.effect : 'none';
  const count = critEffect === 'double' ? n * 2 : n;
  // dice of other sizes (1d8 + 2d6): doubled / maxed on a critical like the rest
  const extra = [...(Array.isArray(a?.homebrew?.damageDice) ? a.homebrew.damageDice : []), ...scopedDice(a, w)]; // dice from home-brew macros (mods.damage "1d6")
  const more = [...(Array.isArray(w.damage.more) ? w.damage.more : []), ...extra].map(m => ({ n: critEffect === 'double' ? m.n * 2 : m.n, sides: m.sides }));
  const dice = critEffect === 'max' ? [...Array(n).fill(sides), ...more.flatMap(m => Array(m.n).fill(m.sides))]
    : [...rollDice(count, sides), ...more.flatMap(m => rollDice(m.n, m.sides))];
  const moreTxt = more.map(m => `+${m.n}d${m.sides}`).join('');
  const full = Math.max(st.rules.minDamage, sum(dice) + add);
  const halved = half ? Math.floor(full / 2) : full;
  let total = factor !== 1 ? Math.max(0, Math.floor(halved * factor)) : halved;
  // triggers 'damage': the damage is rolled, before armor ({DAMAGE}). damage: it becomes this; mod: + to it;
  // armor: the armor against it; cancel: none of it lands
  const dz = runTriggers(st, 'damage', { subject: t, other: a, w, vars: { DAMAGE: total }, damage: null, armor: null });
  if (dz.cancel) { log(st, `${t.id} takes no damage from ${w.name}`); return { injury: 0, loc: null }; }
  if (dz.damage !== null && dz.damage !== undefined) total = dz.damage;
  if (dz.mod) total = Math.max(0, total + dz.mod);
  // hit locations (when the target's table has them): aimed, else random / default; armor there, multiplier, cap
  let loc = null, locRoll = null;
  if (locationsOn(st, t)) {
    if (w.hitLoc) loc = findLocation(st, w.hitLoc, t);
    if (!loc) ({ loc, roll: locRoll } = randomLocation(st, t));
  }
  const tf = formOf(t);
  const tw = tf.woundMult;
  const tKey = String(type || '').toLowerCase();
  const own = Object.prototype.hasOwnProperty.call(tw, tKey) ? tw[tKey] : null; // the target's own multiplier for this type (injury tolerance)
  const lm = locationMult(loc, type);
  const useMult = own !== null && (tf.woundMultAt === 'all' || lm === null) ? own : lm !== null ? lm : mult;
  // a second damage track (macro attack field track): armor only counts on it when rules.armorTracks names it
  const track = damageTrack(st, t, w);
  const armored = !track || (st.rules.armorTracks || []).includes(String(track.name).toLowerCase());
  const soak = p.armor === 'reduce';
  let dr = 0;
  if (soak && armored) {
    dr = locationArmor(st, t, loc, effDr(t, w), condMod(t, 'dr', w)) + (loc ? loc.dr : 0);
    // armor divisors ("(2)" in the damage text, or a macro's armorDivisor): only when the rules turn them on
    const div = st.rules.armorDivisors ? (Number(w.damage.div) || Number(evalFormula(w.hb?.armorDivisor, formulaVars(a))) || 1) : 1;
    if (div !== 1 && div > 0) dr = Math.floor(dr / div);
  }
  if (dz.armor !== null && dz.armor !== undefined) dr = dz.armor;
  // armor-pierce: that much of the armor doesn't count (packs with an armor class take it off the Defense number instead)
  if (soak && armored && dr > 0 && packOf(st).armor !== 'class') dr = Math.max(0, dr - armorPierceOf(a, w));
  const pen = Math.max(0, total - dr);
  const caps = [locationCap(loc, t), ...tf.injuryCaps.map(f => { const v = evalFormula(f, { ...formulaVars(t), INJURY: pen }); return v === null ? null : Math.max(0, Math.floor(v)); })].filter(x => x !== null);
  const cap = caps.length ? Math.min(...caps) : null;
  // home-brew damageTaken (resistance / vulnerability by keyword): 0 stops the injury
  const hb = a && t && a.side !== t.side ? damageTakenMult(t, w) : { mult: 1, why: '' };
  const raw = pen > 0 && hb.mult > 0 && useMult > 0 ? Math.max(1, Math.floor(pen * useMult * hb.mult)) : 0;
  const injury = cap !== null ? Math.min(raw, cap) : raw;
  // a second damage track: the damage comes off that resource, not HP
  if (track) { trackDamage(st, a, t, w, track, { injury, count, sides, moreTxt, add, type, dice, full, half, halved, factor, total, dr, soak, critEffect }); damagedStage(st, a, t, w, total, injury); return { injury: 0, loc: null }; }
  const before = t.hp;
  // temporary health (a condition's absorb: a magic shield): the damage comes off it first
  let injuryLeft = injury;
  for (const x of conditions(t)) {
    if (!(Number(x.absorb) > 0) || injuryLeft <= 0) continue;
    const took = Math.min(Number(x.absorb), injuryLeft);
    x.absorb -= took; injuryLeft -= took;
    log(st, `${t.id}'s ${x.name} absorbs ${took}${x.absorb > 0 ? ` (${x.absorb} left)` : ` and is gone`}`);
    if (!(x.absorb > 0)) t.conditions = conditions(t).filter(y => y !== x);
  }
  t.hp -= injuryLeft;
  t.lastHitBy = a && a !== t ? a.id : '';
  const math = (dice.length ? `${dice.join(' + ')}${add ? ` ${add > 0 ? '+' : '-'} ${Math.abs(add)}` : ''} = ${full}` : `${full}`) + (half ? ` (saved: half) = ${halved}` : '') + (factor !== 1 ? ` × ${Math.round(factor * 100) / 100} = ${total}` : '');
  const critTxt = critEffect === 'double' ? ' (critical: dice doubled)' : critEffect === 'max' ? ' (critical: maximum damage)' : '';
  const capTxt = cap !== null && raw > cap ? ` (at most ${cap}${loc && cap === locationCap(loc, t) ? ` at the ${loc.name}` : ''})` : '';
  const hbTxt = hb.mult !== 1 && pen > 0 ? ` × ${hb.mult} (${hb.why})` : '';
  const after = soak ? ` − DR ${dr} = ${pen}${useMult !== 1 && pen > 0 ? ` × ${useMult}` : ''}${hbTxt} → ${injury} injury${capTxt}` : `${useMult !== 1 && pen > 0 ? ` × ${useMult}` : ''}${hbTxt} → ${injury} damage${capTxt}`;
  const where = loc ? ` to the ${loc.name}${locRoll !== null ? ` (rolled ${locRoll})` : ''}` : '';
  log(st, `Damage ${count ? `${count}d${sides}${moreTxt}${signed(add)}` : `${add}`}${type ? ` ${type}` : ''}${where}${critTxt}: ${math}${after} · ${t.id} HP ${t.hp}/${t.maxHp}`);
  if (injuryLeft > 0 && t.exhausted && t.status === 'down' && st.rules.fatigue?.wake?.onHit && t.hp > downThreshold(st.rules, t)) wakeUp(st, t, `${t.id} is jolted awake by the hit`, st.rules.fatigue.wake.hitCondition || '');
  if (injuryLeft > 0) {
    afterInjury(st, t, injuryLeft);
    locationWound(st, t, loc, injuryLeft, w, raw, crit, a);
    injuryRolls(st, t, injuryLeft, loc, w);
    startBleeding(st, t, injuryLeft, w);
  }
  afterHpChange(st, t, before);
  t.lastHitBy = '';
  if (!noPush && a) pushes(st, a, t, w, { damage: total, injury: injuryLeft, from });
  damagedStage(st, a, t, w, total, injuryLeft);
  return { injury: injuryLeft, loc };
}

/** After damage landed: conditions that end when hurt, keeping up concentration, and triggers 'damaged' ({DAMAGE}, {INJURY}). */
function damagedStage(st, a, t, w, damage, injury) {
  onDamaged(st, t, injury);
  runTriggers(st, 'damaged', { subject: t, other: a, w, vars: { DAMAGE: Number(damage) || 0, INJURY: Number(injury) || 0 } });
}

/** Shock (a penalty after being hurt) and losing a spell being cast, as the rules set them. */
function afterInjury(st, t, injury) {
  const S = st.rules.shock;
  if (S && S.max > 0 && t.status === 'ok' && S.applies.length) {
    const per = Math.max(1, evalFormula(S.per, formulaVars(t)) || 1);
    const pen = Math.min(S.max, Math.floor(injury / per));
    if (pen > 0) {
      const old = conditions(t).find(x => x.name === 'shock');
      const mod = Math.max(-S.max, (old ? Number(old.mod) || 0 : 0) - pen);
      if (old) t.conditions = t.conditions.filter(x => x !== old);
      addCondition(st, t, { name: 'shock', kind: 'debuff', stat: S.applies.join(','), mod, turns: 1 });
      log(st, `${t.id} is in shock: ${mod} to ${S.applies.join(', ')} until the end of its next turn`);
    }
  }
  const B = st.rules.castBreak;
  if (t.charging && B && B.stat) {
    const mod = Math.round(evalFormula(B.mod, { ...formulaVars(t), INJURY: injury }) ?? 0);
    const r = check(st, attrRoll(st, t, B.stat) + mod);
    log(st, `${t.id} keeps casting ${t.charging.weapon}? ${attrName(t, B.stat, packOf(st))}${mod ? ` ${signed(mod)}` : ''}: ${describeRoll(r)}${r.success ? '' : ' → loses the spell'}`);
    if (!r.success) t.charging = null;
  }
}

/** HP threshold reactions and going down. Also used when the user edits HP by hand. */
/** Who did the damage that just took `t` down (its last hit this action), or null. */
const downedBy = (st, t) => (t.lastHitBy ? byId(st, t.lastHitBy) || null : null);

export function afterHpChange(st, t, before) {
  if (t.status !== 'ok') releaseHolds(st, t);
  for (const r of st.reactions) {
    if (r.actor === t.id && r.trigger === 'if_hp_below' && !r.fired && before >= r.value && t.hp < r.value) {
      enqueueNow(st, [{ t: 'reaction', reaction: r }]);
    }
  }
  hitHpRolls(st, t, before); // low-HP rolls made when hurt (and failures from being hit while down)
  if (t.status === 'dead') { releaseHolds(st, t); return; }
  const dies = deathThreshold(st.rules, t);
  if (dies !== null && t.hp <= dies && ['ok', 'down', 'bound', 'surrendered'].includes(t.status)) {
    const was = t.status;
    t.status = 'dead';
    log(st, `${t.id} is dead (HP ${t.hp}, dies at ${dies} or less)`);
    if (was === 'ok') fireAllyDown(st, t);
    runTriggers(st, 'down', { subject: t, other: downedBy(st, t), vars: { HP: t.hp, DEAD: 1 } });
  } else if (t.status === 'ok' && t.hp <= downThreshold(st.rules, t)) {
    releaseHolds(st, t);
    t.status = 'down';
    t.downTurn = Number(st.turnNo) || 0;
    downedHpRolls(st, t);
    log(st, `${t.id} is down (unconscious${dies !== null ? `; dies at ${dies} HP` : ''})`);
    fireAllyDown(st, t);
    runTriggers(st, 'down', { subject: t, other: downedBy(st, t), vars: { HP: t.hp, DEAD: 0 } });
  }
}

// ── reactions ──────────────────────────────────────────────────────────

export function fireAllyDown(st, fallen) {
  const tasks = [];
  for (const r of st.reactions) {
    const who = byId(st, r.actor);
    if (r.trigger === 'if_ally_down' && !r.fired && active(who) && who.side === fallen.side && who.id !== fallen.id) {
      tasks.push({ t: 'reaction', reaction: r });
    }
  }
  enqueueNow(st, tasks);
}

function fireApproach(st, mover) {
  const tasks = [];
  for (const r of st.reactions) {
    const who = byId(st, r.actor);
    if (r.trigger !== 'if_approached' || r.fired || !active(who) || who.side === mover.side) continue;
    if (r.target && r.target !== mover.id) continue;
    if (who.weapons.some(w => !w.ranged && inReach(who, w, mover)) || dist(who, mover) <= 1) tasks.push({ t: 'reaction', reaction: r, target: mover.id });
  }
  enqueueNow(st, tasks);
}

function fireRetreat(st, mover, threatenedBy) {
  const tasks = [];
  for (const r of st.reactions) {
    if (r.trigger !== 'if_retreats' || r.fired || !threatenedBy.includes(r.actor)) continue;
    if (r.target && r.target !== mover.id) continue;
    tasks.push({ t: 'reaction', reaction: r, target: mover.id });
  }
  enqueueNow(st, tasks);
}

function execReaction(st, task) {
  const r = task.reaction;
  if (r.fired) return;
  r.fired = true;
  if (defenseActions(st).includes(r.action)) return; // defenses are used inside attack()
  log(st, `${r.actor} reacts (pre-planned, ${r.trigger.replace('if_', 'if ')}): ${r.action}${r.arg ? ` ${r.arg}` : ''}`);
  execStep(st, { actor: r.actor, action: r.action, target: task.target || r.target || null, weapon: r.arg || null }, 'reaction');
}

/** Clear fired flags at the start of a turn. */
export function rearmReactions(st) {
  for (const r of st.reactions) r.fired = false;
}

/**
 * The rules engine. Everything mutates the combat state and writes lines to st.turnLog.
 * Work is a queue of tasks so an attack on a user-controlled combatant can pause for the
 * user's defense choice (st.pending) and resume afterwards.
 */
import { endFight, summon } from './scenario.js';
import { signed, norm } from '../core/text.js';
import { pickAmmo, ammoChoice, ammoLeft, loadAmmo } from './ammo.js';
import { rollDice, rollDie, sum } from './dice.js';
import { check, describeRoll, packOf, defenseActions, statMod, rollVars, lastRollOf, critSuccessFaces, critFace, plainRoll } from './system.js';
import { byId, log, active, helpless, sideOut, deathThreshold, downThreshold } from './state.js';
import { dist, distTo, posText, opponents, nearestOpponent, moveToward, moveAway, moveTo, inReach, clampYards, spotPos, spotOf, spotInReach, inGuardCone, rayFirstInPath, teleportTo, canFleeSpace } from './geometry.js';
import { space } from './space.js';
import { emit, collect, firstOf } from './hooks.js';
import { defenseWeapon, effectOf, findWeapon, findSkill, pickWeapon, pickAbility, usableItemsFor, findDefense, bestDefense, allowedDefenses, usableDefenses, againMod, defenseKind, isReady, weaponKey, reachText, weaponsOnly, costsOf, shortOf, canAfford, pool, payVerb, poolText, fpText } from './lookup.js';
import { evalFormula, formulaVars, pairVars } from '../core/formula.js';
import { locationsOn, findLocation, randomLocation, locationMult, locationCritMult, locationCap, locationArmor, lifeLeft, locationList, landingVars } from './locations.js';
import { effectiveWeapon, blockedBy, resistCapOf } from './abilityRules.js';
import { endSustained } from './sustain.js';
import { locationWound, injuryRolls, startBleeding, pushes, handsOf, knockedDown, severOne, woundConditions, hydraStumpEffect, hydraSelfSever } from './wounds.js';
import { areaAttack, hasArea, groundHazard, wallOf } from './area.js';
import { chargesOf, chargeTargets } from './multi.js';
import { findPosture, postureCost, postureEntry, postureText } from './posture.js';
import { economyOf, readCost, stepCost, pay, refund, grant, canPay, costWords, leftText, noneLeftText, lowerCost } from './economy.js';
import { handsMode, handsFor, heldName, handOf, takeInHand, takeInOffHand, dropFromHand, shieldsOf } from './held.js';
import { fxOf, aimOf, helpfulOf, defendable, isStunned, isFlying, passesSolid, condMod, effDr, effMove, resists, applyEffect, rearm, attrValue, attrRoll, attrName, addCondition, conditions, useUp, putCondition, endConditions, fixation, bearings, diceFormula, diceMod, noteLiveConditions, poolOpts, condParts, unseenBy } from './effects.js';
import { actHpRolls, hitHpRolls, healedHpRolls, downedHpRolls } from './dying.js';
import { immunityTo, damageTakenMult, phaseBlock, scopedDice, attackKeywords, levelOf, formOf, cantDealTo, healBlocked, onlyMatches, actionCostFor, actionCostRule, countCostUse, notExcepted, scopeMatches, parseDamageText, healTakenMult, updateLatches } from './homebrew.js';
import { runTriggers } from './triggers.js';
import { runUnit, resume, choosing, askConsent } from './choices.js';
import { onDamaged, disarm, syncFormAttacks, nameMatches } from './effects.js';
import { cancelForm } from './transform.js';
import { bindFight } from './vars.js';

/**
 * A home-brew immunity ({{immunity cold}}…) stops a hit, and combatants in different phases (insubstantial…) can't touch
 * each other at all: logged, true when it did. From its own side (friendly fire, its own blast) only a hit that deals
 * damage is stopped: a helpful ability (a heal, a ward) on an ally always lands.
 */
export function immune(st, a, t, w) {
  const ph = phaseBlock(a, t, w);
  if (ph) { log(st, `${ph}: ${w.name} has no effect on ${t.id}`); return true; }
  if (!a || !t) return false;
  if (a.side === t.side && !w?.damage && !damageParts(w).length) return false;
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

/** `t` just died: the corpse the killing hit leaves (its corpse field), set before the death triggers run. */
function killCorpse(st, t) {
  if (t.killedBy && t.status === 'dead') setCorpse(st, t, t.killedBy.state, t.killedBy.w);
}

/**
 * Base target number for an attack/spell roll.
 * When rules.spellAttackCurve is enabled (Core rules rework): spell attacks roll d100 <= (2 * SL) + T, capped at 99
 * (so natural 100 always remains a critical failure), where T = Tier 1: +10, Tier 2: -50, Tier 3: -99.
 * Innate abilities and item scrolls/wands (Lore) are exempt.
 */
export function spellBaseTarget(st, w) {
  const sl = Number(w?.skill) || 0;
  const curve = st?.rules?.spellAttackCurve;
  if (!curve || w?.ability !== 'spell' || w?.item || String(w?.skillName || '').toLowerCase() === 'lore') return sl;
  const tier = Number(w.tier) || Number(/^Tier\s+(\d+)/i.exec(String(w.effect || ''))?.[1]) || 1;
  const off = Number(curve[tier] ?? curve[String(tier)] ?? 0);
  return Math.min(99, Math.max(0, 2 * sl + off));
}

/** Resurrect actual dead combatant `t` in place as an undead Zombie under `a`'s control, keeping stats & abilities. */
function raiseAsZombie(st, a, t, why) {
  t.status = 'ok';
  let bonusHp = 0;
  for (const b of a?.homebrew?.summonBonus || []) {
    if (!b.only?.length || b.only.includes('zombie')) bonusHp += Number(b.hp) || 0;
  }
  t.maxHp = Math.max(1, (Number(t.maxHp) || 10) + bonusHp);
  t.hp = t.maxHp;
  if (a) {
    delete t.homeSide;
    t.side = a.side;
    t.controller = a.controller;
    t.raisedBy = a.id;
  }
  delete t.corpse;
  delete t.risen;
  t.homebrew = t.homebrew || {};
  t.homebrew.list = [...(t.homebrew.list || []), { name: 'undead', args: [], from: 'Zombie', text: 'risen zombie' }];
  t.homebrew.immuneConditions = [...new Set([...(t.homebrew.immuneConditions || []), 'Bleeding*', 'Severed limb', 'Poisoned', 'Frightened', 'Asleep', 'Life ended'])];
  addCondition(st, t, { name: 'Zombie', kind: 'state', state: 'zombie', permanent: true, source: 'zombie' });
  for (const b of a?.homebrew?.summonBonus || []) {
    if (!b.only?.length || b.only.includes('zombie')) {
      for (const cn of b.condition || []) putCondition(st, a, t, cn);
    }
  }
  log(st, `${t.id} rises as a Zombie${a ? ` under ${a.id}'s control` : ''} (${why}): HP ${t.hp}/${t.maxHp}`);
}

/** The creature `w` (an animate ability) raises from `c`'s corpse, or '' when its corpse can't be raised. */
export function animateAs(st, c, w) {
  const state = corpseOf(st, c);
  return (state && (w.hb?.animate || []).find(x => x.state === state)?.name) || '';
}

/**
 * Animate (attack field `animate`): a corpse rises as the Bestiary creature its state names, on the user's side, until
 * it is killed (no time limit). Fresh corpses raised as Zombie resurrect the actual combatant in place as an undead zombie.
 */
function animateCorpse(st, a, t, w) {
  if (t.status !== 'dead') { log(st, `${w.name}: ${t.id} is not a corpse · nothing happens`); return; }
  const name = animateAs(st, t, w);
  if (!name) { log(st, `${w.name}: ${t.id}'s corpse ${corpseOf(st, t) ? `is ${corpseOf(st, t)}` : 'is gone'} and can't be raised`); return; }
  const was = t.risen ? byId(st, t.risen) : null;
  if (was && ['ok', 'down'].includes(was.status)) { log(st, `${w.name}: ${t.id}'s corpse already walks (${was.id})`); return; }
  if (name.toLowerCase() === 'zombie') {
    raiseAsZombie(st, a, t, w.name);
    return;
  }
  const [c] = summon(st, { name, count: 1, turns: 0, ...(w.hb?.animateSkills ? { skills: w.hb.animateSkills } : {}) }, a, { LEVEL: levelOf(a, w) });
  if (!c) return;
  c.pos = t.pos;
  c.raisedFrom = t.id;
  t.risen = c.id;
  log(st, `${t.id}'s ${corpseOf(st, t)} corpse rises as ${c.id}`);
}

/**
 * Resurrect (attack field `resurrect`: the share of its max HP, a formula): a corpse that can still be raised (the
 * ability's onCorpse states) lives again, on its own side, with that share of its HP (at least enough to stand). Not while it walks as something risen.
 */
function resurrect(st, a, t, w) {
  if (t.status !== 'dead') { log(st, `${w.name}: ${t.id} is not dead · nothing happens`); return; }
  if (t.noReturn || t.homebrew?.noResurrect) { log(st, `${w.name}: ${t.id} is beyond return · nothing happens`); return; }
  const was = t.risen ? byId(st, t.risen) : null;
  if (was && ['ok', 'down'].includes(was.status)) { log(st, `${w.name}: ${t.id}'s body walks as ${was.id} · it can't come back`); return; }
  const share = Math.max(0, evalFormula(w.hb.resurrect, { ...formulaVars(a || t), LEVEL: a ? levelOf(a, w) : 0 }) ?? 0);
  const hp = Math.max(downThreshold(st.rules, t) + 1, 1, Math.floor(t.maxHp * share));
  t.status = 'ok';
  t.hp = Math.min(t.maxHp, hp);
  delete t.corpse; delete t.risen;
  log(st, `${t.id} lives again (${w.name}${a && a !== t ? ` by ${a.id}` : ''}): HP ${t.hp}/${t.maxHp}`);
}

/**
 * A failed roll of an ability with attack field lastChance on the dead (a resurrection gone wrong): that one can never be
 * brought back (t.noReturn), and the trait it names goes on its sheet after the fight (t.gainedTraits, ui/heldBack.js).
 */
function lastChance(st, a, t, w) {
  const L = w?.hb?.lastChance;
  if (!L || t?.status !== 'dead' || t.noReturn) return;
  t.noReturn = true;
  if (typeof L === 'string' && !(t.gainedTraits ||= []).includes(L)) t.gainedTraits.push(L);
  log(st, `${a.id}'s ${w.name} fails: ${t.id} is lost for good and can never be brought back${typeof L === 'string' ? ` (${L})` : ''}`);
}

/**
 * Regrow (attack field `regrow`): every severed or crippled location of `t` is whole again, and the conditions those
 * wounds bring (the locations' onCripple / onSever conditions, their effects' too) end once no wound left needs them. A limb missing from
 * the start (wounds[].from: a sheet trait such as Missing Arm) is noted in t.regrownTraits: that trait comes off the
 * sheet after the fight (ui/heldBack.js).
 */
export function regrow(st, t, w) {
  if (t.homebrew?.noRegrow) { log(st, `${w.name}: ${t.id}'s wounds never heal back · nothing happens`); return; }
  const back = Object.entries(t.wounds || {}).filter(([, s]) => s && (s.state === 'severed' || s.state === 'crippled'));
  if (!back.length) return;
  for (const [, s] of back) if (s.missing && s.from && !(t.regrownTraits ||= []).includes(s.from)) t.regrownTraits.push(s.from);
  wholeAgain(st, t, back.map(([loc]) => loc), w.name);
}

/** Mend (trigger effect `mend`): `t`'s crippled locations are whole again; a severed one stays lost (no regrow needed). */
export function mend(st, t, why) {
  const back = Object.entries(t.wounds || {}).filter(([, s]) => s?.state === 'crippled').map(([loc]) => loc);
  if (back.length) wholeAgain(st, t, back, why);
}

/** Locations `locs` of `t` are whole again: their wounds go, and the conditions they brought end unless a wound left brings them too. */
function wholeAgain(st, t, locs, why) {
  for (const loc of locs) delete t.wounds[loc];
  const defs = locationList(st, t);
  const condsOf = (name) => { const l = defs.find(x => x.name === name) || defs.find(x => (x.groups || []).includes(String(name).toLowerCase())); return l ? [...woundConditions(st, l.onCripple), ...woundConditions(st, l.onSever)] : []; };
  const still = new Set(Object.keys(t.wounds || {}).flatMap(condsOf).map(n => n.toLowerCase()));
  const gone = [...new Set(locs.flatMap(condsOf))].filter(n => !still.has(n.toLowerCase()));
  if (gone.length) endConditions(st, t, gone, { why });
  log(st, `${t.id}: ${locs.join(', ')} whole again (${why})`);
}

/**
 * Reattach (attack field `reattach` { within, limbs: [{ group, trait, unless }] }): a fresh limb goes on in place of one
 * of `t`'s severed no more than `within` rounds ago, of a group a `limbs` entry names (arm, leg). That entry's trait goes
 * on its sheet after the fight (t.gainedTraits: Numbness). Refused for a limb whose entry `t` already bears: its effect
 * `unless` (from the sheet) or its trait (gained this fight). A limb missing from the start is never fresh.
 */
function reattach(st, t, w) {
  const R = w.hb.reattach;
  const defs = locationList(st, t);
  const fresh = Object.entries(t.wounds || {}).filter(([, s]) => s?.state === 'severed' && !s.missing && Number.isFinite(Number(s.round)) && (Number(st.round) || 0) - Number(s.round) <= R.within);
  const refused = [];
  for (const [loc] of fresh) {
    const l = defs.find(x => x.name === loc);
    const groups = [loc, ...(l?.groups || [])].map(g => String(g).toLowerCase());
    const limb = R.limbs.find(x => groups.includes(x.group));
    if (!limb) continue;
    // Each specific limb (arm (primary), arm (off), leg 1, leg 2) can only be replaced once
    const locKey = String(loc).toLowerCase();
    if ((t.transplanted || []).includes(locKey)) { refused.push(`${loc} (already transplanted once)`); continue; }
    if (limb.unless && (t.homebrew?.list || []).some(e => e.name === limb.unless)) { refused.push(`${loc} (${limb.trait || limb.unless} already)`); continue; }
    wholeAgain(st, t, [loc], w.name);
    (t.transplanted ||= []).push(locKey);
    if (limb.trait) { (t.gainedTraits ||= []).push(limb.trait); log(st, `${t.id} gets ${limb.trait}`); }
    if (limb.group === 'leg') {
      log(st, `${t.id}'s transplanted ${loc} operates at 50% Move efficiency`);
    }
    return;
  }
  log(st, `${w.name}: ${refused.length ? `${t.id} can't take another limb there: ${refused.join(', ')}` : `${t.id} has no limb severed in the last ${R.within} round${R.within === 1 ? '' : 's'} to put back`}`);
}

/** The first one not on `a`'s side on the way from `a` toward `t` (the nearest, `t` included), within w's reach or range. */
export function firstInPath(st, a, t, w) {
  const far = w.ranged ? Number(w.range) || 0 : Number(w.reach) || 1;
  return rayFirstInPath(st, a, t, far);
}

const isImmaterial = (c) => (c?.homebrew?.list || []).some(e => String(e.name || '').toLowerCase() === 'immaterial');

/**
 * A guardian (an effect with `guards`) on the target's side stands in the way: on the line, strictly between `a` and `t`;
 * in 2D, `t` is inside the 90° cone behind `g` away from `a` (or whatever `space().inGuardCone` defines).
 * Immaterial attackers pass right through guardians, and immaterial creatures cannot body-block as guardians.
 * Nearest guardian to `a` intercepts first. Returns the guardian, or null.
 */
export function guardianFor(st, a, t) {
  if (!a || !t || a === t || a.side === t.side || isImmaterial(a)) return null;
  return st.combatants.filter(g => g !== t && g.side === t.side && g.status === 'ok' && g.homebrew?.guards && !isImmaterial(g) && inGuardCone(a, g, t))
    .sort((p, q) => dist(a, p) - dist(a, q))[0] || null;
}

/** Flight & ground-hazard block: returns reason string when attack `w` from `a` cannot hit `t`, else ''. */
export function flightBlock(a, t, w) {
  if (!a || !t || !w) return '';
  const isGround = !!(w.hb?.ground || (w.keywords || []).includes('ground'));
  if (isGround && t !== a && passesSolid(t)) return `${t.id} passes over ground hazards`;
  if (t !== a && !w.ranged) {
    if (isFlying(t)) return `${t.id} is flying (melee cannot reach it)`;
    if (isFlying(a)) return `${a.id} is flying (cannot use melee while airborne)`;
  }
  return '';
}

// ── queue ──────────────────────────────────────────────────────────────

export function enqueue(st, task) { st.queue.push(task); }
export function enqueueNow(st, tasks) { st.queue.unshift(...tasks); }

/** Run queued tasks until the queue is empty, a defense is needed, or the fight is over. */
export function runQueue(st) {
  bindFight(st);
  while (st.queue.length && !st.pending && st.phase !== 'over') {
    const task = st.queue.shift();
    // a task is a unit a player's choice can pause and run again (choices.js)
    runUnit(st, { t: 'task', task }, () => runTask(st, task));
    endSustained(st);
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
  const t = (step?.forceTarget && target ? byId(st, target) : null) || abilityTarget(st, a, w, target);
  if (!t) { log(st, `${w.name} charge ${n}: no valid target (${target})`); return; }
  if (t !== a && !inReach(a, w, t)) { log(st, `${w.name} charge ${n} at ${t.id}: out of range (${reachText(a, w, t)})`); return; }
  hitWith(st, a, t, w, step);
}

/**
 * `t` dies now, whatever its HP (a shattered frozen body, an exploding caster): its corpse is left in state `corpse`
 * ('' = the rules' usual; "mist": nothing is left).
 */
export function killNow(st, t, why = '', corpse = '') {
  if (!t || t.status === 'dead') return;
  const was = t.status;
  releaseHolds(st, t);
  t.status = 'dead';
  t.hp = Math.min(t.hp, 0);
  if (corpse) t.corpse = corpse;
  log(st, `${t.id} is dead${why ? ` (${why})` : ''}${corpse ? `; its corpse: ${corpse}` : ''}`);
  if (was === 'ok') fireAllyDown(st, t);
  runTriggers(st, 'down', { subject: t, other: null, vars: { HP: t.hp, DEAD: 1 } });
}

/**
 * Place (attack field `place`: a wall, a tree): aimed at a spot, it brings its Bestiary creature in there on the user's
 * side, after the ability's own roll. The spot must be empty: anyone standing there (friend or foe) and it fails.
 */
function placeAt(st, actor, w, step, at, spot, there = null) {
  const spotLabel = typeof spot === 'object' ? `spot ${posText(spot)}` : `a spot ${spot} yd away`;
  if (!there && distTo(actor, at) <= 0.5) there = actor; // its user's own spot is taken too
  if (there) { log(st, `${actor.id} ${w.name} → ${spotLabel}: ${there.id} stands there · the spot is taken, nothing happens`); return; }
  if (w.hits !== 'auto') {
    const bonus = condMod(actor, 'skill', w) + (Number(step.mod) || 0);
    const r = check(st, w.skill + bonus, { extra: diceMod(actor, 'skill', w) });
    actor.lastRoll = lastRollOf(r);
    log(st, `${actor.id} ${w.name} → ${spotLabel}${bonus ? ` (${signed(bonus)})` : ''}: ${describeRoll(r)}`);
    if (!r.success) return;
  } else log(st, `${actor.id} ${w.name} → ${spotLabel}`);
  const turns = Math.max(0, Math.floor(evalFormula(w.hb.place.turns, formulaVars(actor)) ?? 0));
  // a wall (attack field wallLine): the placed creature is one ({ thick, span, from, dir?, end? } on it as c.wall), standing at the spot
  const wall = wallOf(actor, w, formulaVars(actor), step);
  for (const c of summon(st, { name: w.hb.place.name, count: 1, turns, sustain: !!w.hb.sustain, at, ...(wall ? { wall } : {}) }, actor)) log(st, `${c.id} stands at ${posText(c.pos)}${c.wall ? ` (${c.wall.thick} yd thick${c.wall.span ? `, ${c.wall.span} yd long off the line` : ''})` : ''}`);
}

/** What an attack or ability `w` (paid, rolled where it needs to be) does to target `t`. */
function hitWith(st, actor, t, w, step, finishing = false) {
  hitOnly(st, actor, t, w, step, finishing);
  // selfDestruct (attack field): the user dies once it is used (an explosion), leaving that corpse
  if (w?.hb?.selfDestruct && actor.status !== 'dead') killNow(st, actor, `${w.name} takes its user with it`, w.hb.selfDestruct);
}

/**
 * A volley (attack field volley: meteors): `count` strikes at `t` (or the spot), each with `miss` % to miss; a miss
 * leaves hazardous ground where it fell (volley.ground). Each strike that lands does the ability's damage and conditions.
 */
function volley(st, a, t, w, at) {
  const V = w.hb.volley;
  const vars = formulaVars(a);
  // mods.damage_dice (a school's signature): more strikes, that many more dice of the count's own size; the strikes
  // themselves do their own damage
  const more = Math.max(0, Math.round(condMod(a, 'damage_dice', w)));
  const n = Math.max(0, Math.round(diceFormula(more ? moreDice(V.count, more) : V.count, vars).n));
  w = { ...w, noOwnDice: true };
  if (V.random) { randomVolley(st, a, w, n); return; }
  log(st, `${a.id} ${w.name}: ${n} strike${n === 1 ? '' : 's'}${t ? ` at ${t.id}` : ` at ${posText(at)}`}`);
  for (let i = 1; i <= n && st.phase !== 'over'; i++) {
    const miss = Math.max(0, evalFormula(V.miss, vars) ?? 0);
    const there = t && ['ok', 'down'].includes(t.status);
    if (!there || rollDie(100) <= miss) {
      log(st, `${w.name} ${i}/${n} misses${there ? ` ${t.id}` : ''}`);
      if (V.ground) groundHazard(st, a, w, there ? t.pos : at, V.ground, vars);
      continue;
    }
    log(st, `${w.name} ${i}/${n} strikes ${t.id}`);
    if (stopsHit(st, a, t, w)) continue;
    applyDamage(st, a, t, w);
    hitConditions(st, a, t, w, 0);
  }
}

/** A dice count ("2d6", "1d6+1") with `more` dice of its first size added ("3d6"); a count with no dice stays. */
function moreDice(count, more) {
  return String(count).replace(/(\d*)d(\d+)/i, (m, k, d) => `${(Number(k) || 1) + more}d${d}`);
}

/**
 * A random volley (volley.random): each strike falls on someone on the field (up or down, any side, the user too, at
 * any distance), picked at random from the first volley.prefer group anyone is in, else from everyone. Each one that
 * lands does the ability's damage and conditions; volley.miss still lets a strike miss.
 */
function randomVolley(st, a, w, n) {
  const V = w.hb.volley;
  log(st, `${a.id} ${w.name}: ${n} strike${n === 1 ? '' : 's'} fall at random`);
  for (let i = 1; i <= n && st.phase !== 'over'; i++) {
    const field = st.combatants.filter(c => ['ok', 'down'].includes(c.status) && !c.wall);
    if (!field.length) break;
    let pool = field;
    for (const f of V.prefer || []) {
      const hit = field.filter(c => (evalFormula(f, formulaVars(c)) || 0) !== 0);
      if (hit.length) { pool = hit; break; }
    }
    const t = pool[rollDie(pool.length) - 1];
    const miss = Math.max(0, evalFormula(V.miss, formulaVars(a)) ?? 0);
    if (miss > 0 && rollDie(100) <= miss) { log(st, `${w.name} ${i}/${n} misses ${t.id}`); continue; }
    log(st, `${w.name} ${i}/${n} strikes ${t.id}`);
    if (stopsHit(st, a, t, w)) continue;
    applyDamage(st, a, t, w);
    hitConditions(st, a, t, w, 0);
  }
}

function hitOnly(st, actor, t, w, step, finishing = false) {
  // area attacks (macro area / frag): everyone near the spot it lands on
  if (hasArea(w)) { areaAttack(st, actor, t, w, step); return; }
  // aimed at a spot with no area: whoever stands there (within half a yard) is the target
  const spot = spotOf(w, step);
  if (spot !== null) {
    const at = typeof spot === 'object' ? structuredClone(spot) : spotPos(st, actor, step.target ? t : null, spot);
    const spotLabel = typeof spot === 'object' ? `spot ${posText(spot)}` : `a spot ${spot} yd away`;
    const there = st.combatants.filter(c => c !== actor && ['ok', 'down'].includes(c.status) && distTo(c, at) <= 0.5)
      .sort((a, b) => distTo(a, at) - distTo(b, at))[0];
    if (!there && w.hb?.volley) { volley(st, actor, null, w, at); return; }
    if (w.hb?.place) { placeAt(st, actor, w, step, at, spot, there); return; }
    if (!there) { log(st, `${actor.id} ${w.name} → ${spotLabel}: nobody there`); return; }
    log(st, `${actor.id} ${w.name} → ${spotLabel}: ${there.id} stands there`);
    t = there;
  }
  if (w.hb?.volley) { volley(st, actor, t, w, t.pos); return; }
  // always hits: no roll, no defense, no resistance
  if (w.hits === 'auto' && (w.ability || t.side !== actor.side)) {
    log(st, `${actor.id} ${w.name} → ${t.id === actor.id ? 'self' : t.id}: hits automatically`);
    if (stopsHit(st, actor, t, w)) return;
    if (fxOf(w) === 'damage') applyDamage(st, actor, t, w);
    else applyEffect(st, actor, t, w);
    // its conditions too (macro attack field `condition`), like any hit
    hitConditions(st, actor, t, w, 0, step);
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
 * source: 'player' | 'plan' | 'reaction' (free: a cast finishing) | 'planned' (a reaction table row: it pays its action like
 * any step, from what the actor has left of its own turn; it can't be paid, it doesn't happen)
 */
/** Is what a step costs held to what the actor has left? (the LLM's plan, and its reaction table rows) */
const enforced = (source) => source === 'plan' || source === 'planned';

export function execStep(st, step, source) {
  const actor = byId(st, step.actor);
  syncFormAttacks(actor); // its natural attacks are those of the conditions it has now
  if (!active(actor)) { log(st, `${step.actor}: can't act (${actor ? actor.status : 'unknown'}) · step skipped`); return; }
  if (isStunned(actor)) { log(st, `${actor.id} is stunned and loses this action · step skipped`); return; }
  // another extension can refuse a step (a wall in the way, a square already taken): its reason goes to the log
  const veto = firstOf('gate', st, step, source);
  if (veto) { log(st, `${actor.id} ${step.action}: ${veto} · step skipped`); return; }
  let eff = effectOf(st.rules, step.action);
  if (!eff) { log(st, `${actor.id}: unknown action "${step.action}" · step skipped`); return; }
  // a move with dir '-' (the move form's −): away from the target instead of toward it
  if (eff.effect === 'move_toward' && step.dir === '-') eff = { ...eff, effect: 'move_away' };
  // an action its effects block (macro blocks: never flee or surrender)
  if ((actor.homebrew?.blocks || []).includes(eff.effect)) { log(st, `${actor.id} can't ${step.action} (its ${blockSource(actor)}) · step skipped`); return; }
  // what it costs (rules.economy: a main action, a move…; without it one action for attacks, abilities, skills and
  // maneuvers); extra actions come from {{extra-turn}} traits / items and haste effects. Reactions and chained steps
  // don't pay; changing posture pays what rules.postures says (changePosture).
  const preTarget = step.target ? byId(st, step.target) : nearestOpponent(st, actor);
  const preW = ['attack', 'ability'].includes(eff.effect) && !eff.skill
    ? (step.weapon ? findWeapon(actor, step.weapon) : (eff.effect === 'ability' ? pickAbility(st, actor, preTarget, eff) : pickWeapon(actor)))
    : null;
  let cost = source === 'reaction' || source === 'chain' || eff.effect === 'posture' ? 'free' : stepCost(st.rules, eff, actor, preW);
  // an effect's cost that holds only so many times a turn (actionCostPerTurn: a free bandage once a turn) counts this one
  const costRule = source === 'reaction' || source === 'chain' || eff.effect === 'posture' || (eff.cost !== undefined && eff.cost !== '') ? null : actionCostRule(actor, eff, preW);
  const counts = !readCost(st.rules, cost).free;
  let paid = [];
  if (counts) {
    // the LLM's plan is held to it; you decide for your own characters
    const r = pay(st.rules, actor, cost, { enforce: enforced(source) });
    if (!r.ok) { log(st, `${actor.id} has ${noneLeftText(st.rules, actor, cost)} · ${source === 'planned' ? `can't react with ${step.action}` : 'step skipped'}`); return; }
    paid = r.paid;
  }
  countCostUse(actor, costRule);
  // a step that can't be done (no target, out of reach, nothing to use…) gives back what it paid
  const skip = (text) => { refund(actor, paid); countCostUse(actor, costRule, -1); log(st, `${text} · step skipped`); };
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
  // it must close in (an effect's mustClose: the war god's curse): every move goes toward its nearest enemy (of two as
  // near, the one it picked), up to 1 yard off it, never away from or past it. When the move asked was another, or there
  // is no closer to get, the effect's text is logged
  if (actor.homebrew?.mustClose && ['move_toward', 'move_away'].includes(eff.effect)) {
    const foes = opponents(st, actor);
    if (foes.length) {
      const say = () => log(st, `${actor.id}: ${actor.homebrew.mustClose}`);
      const spot = step.to !== undefined && step.to !== null ? step.to : null;
      const d = Math.min(...foes.map(o => dist(actor, o)));
      const near = foes.filter(o => dist(actor, o) === d);
      const pick = spot !== null ? [...near].sort((p, q) => distTo(p, spot) - distTo(q, spot))[0]
        : eff.effect === 'move_away' ? near.find(o => o !== target) || near[0]
        : near.includes(target) ? target : near[0];
      if (d <= 1) { say(); skip(`${actor.id} stays by ${pick.id}`); return; }
      // the move asked: toward the one it goes to, short of it (a spot between them on the line, or any closer tile in 2D), else it is turned
      const isLine = space().id === 'line';
      const fits = spot !== null
        ? (isLine ? distTo(pick, spot) >= 1 && Math.abs(distTo(actor, spot) + distTo(pick, spot) - d) < 0.01 : distTo(pick, spot) >= 1 && distTo(pick, spot) < d)
        : eff.effect === 'move_toward' && target === pick;
      if (!fits && !(eff.effect === 'move_away' && pick !== target && spot === null)) say();
      const yards = spot !== null && fits ? Math.min(Number(step.yards) || effMove(actor), distTo(actor, spot)) : step.yards;
      eff = { ...eff, effect: 'move_toward' };
      target = pick;
      step = { ...step, target: pick.id, to: !isLine && fits && spot !== null ? spot : null, dir: '', yards };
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
    case 'attack': case 'ability': case 'item': {
      actor.lastRoll = null; // symbols / level of this action's own roll only
      let w;
      if (eff.skill) {
        const sk = findSkill(actor, eff.skill);
        if (!sk) { skip(`${actor.id}: no "${eff.skill}" skill on sheet`); return; }
        w = { name: step.action, skill: sk.value, ranged: false, reach: 1, range: null, damage: null };
      } else if (step.weapon) {
        w = findWeapon(actor, step.weapon);
      } else {
        w = eff.effect === 'ability' ? pickAbility(st, actor, target, eff) : eff.effect === 'item' ? usableItemsFor(actor)[0] : pickWeapon(actor);
      }
      if (!w) { skip(`${actor.id}: no ${eff.effect === 'item' ? 'item' : eff.effect === 'ability' ? 'ability' : 'weapon'} "${step.weapon || '?'}" on sheet`); return; }
      // a weapon not in hand can't be used: readying it is an action of its own (the rules' ready / Swap held action)
      if (!isReady(st.rules, actor, w)) {
        refund(actor, paid);
        if (w.unarmed) { log(st, `${actor.id} ${w.name}: no free hand · step skipped`); return; }
        log(st, `${actor.id} ${w.name}: not in hand${firstActionText(st.rules, 'ready')} · step skipped`);
        return;
      }
      const blocked = blockedBy(st, w, actor);
      if (blocked) { skip(`${actor.id} ${w.name}: can't be used (${blocked})`); return; }
      const perWeapon = Number(st.rules.attacksPerWeapon) || 0;
      if (!w.ability && perWeapon && (Number(actor.attacksBy?.[weaponKey(w.name)]) || 0) >= perWeapon) {
        skip(`${actor.id} ${w.name}: already used ${perWeapon === 1 ? 'once' : `${perWeapon} times`} this turn (each weapon ${perWeapon === 1 ? 'once' : `${perWeapon} times`} a turn)`);
        return;
      }
      // out of shots: it can't shoot until it is reloaded (the rules' reload action)
      if (w.shots && !(Number(w.loaded) > 0)) {
        refund(actor, paid);
        log(st, `${actor.id} ${w.name}: empty${firstActionText(st.rules, 'reload')} · step skipped`);
        return;
      }
      // an ammo type with nothing loaded (none of it carried, or not reloaded yet): Reload loads an item of that type
      if (!w.ability && w.ammo && !w.ammo.item) {
        refund(actor, paid);
        log(st, `${actor.id} ${w.name}: no ${w.ammo.type} loaded${firstActionText(st.rules, 'reload')} · step skipped`);
        return;
      }
      // memory: an attack or ability named nowhere next time uses this one again
      if (!eff.skill) {
        if (w.ability) actor.lastAbility = w.name;
        else { actor.lastWeapon = w.name; actor.lastAttackOf = { ...(actor.lastAttackOf || {}), [String(w.item || w.name)]: w.name }; }
      }
      if (actor.charging && actor.charging.weapon !== w.name) { log(st, `${actor.id} stops casting ${actor.charging.weapon}`); actor.charging = null; }
      // an ability that strikes with the melee weapon in hand (attack field withWeapon: a smash, a hook, a disarm): that
      // weapon's skill, damage and effects, with the ability's own effects and cost on top
      if (w.ability && w.hb?.withWeapon) {
        const mw = meleeWeaponInHand(st, actor);
        if (!mw) { skip(`${actor.id} ${w.name}: needs a melee weapon in hand`); return; }
        w = weaponAbility(w, mw);
      }
      // uses a turn / a fight (attack fields perTurn / perFight)
      const lim = limitHit(actor, w, st);
      if (lim) { skip(`${actor.id} ${w.name}: ${lim}`); return; }
      // the weapon itself keeps its shots; the ability as used now gets the rules' cost / cast-time and extra energy
      const raw = w;
      const held = actor.charges?.find(x => x.weapon === raw.name);
      w = effectiveWeapon(st, actor, raw, step.power ?? (actor.charging?.weapon === raw.name ? actor.charging.power : held?.power) ?? 0);
      // used from the off-hand (counting hands): keyword "off-hand", and the rules' held.offHand modifier
      if (!w.ability && handsMode(st.rules) && handOf(actor, raw) === 'off') w = { ...w, offHand: true };
      // a coating on the weapon (an oil, a venom: a condition's weapon fields) goes on this attack
      if (!w.ability) w = coatedWeapon(actor, raw, w);
      // aimed at a spot with no target named (Target "Anywhere"): it needs nobody to aim at
      let t = (step.forceTarget && step.target ? byId(st, step.target) : null)
        || (w.ability ? abilityTarget(st, actor, w, step.target) : target)
        || (spotOf(w, step) !== null && !step.target ? actor : null);
      // a spell cast over several turns at an area (an area, a volley: Inferno, Meteors) whose target fell during the
      // cast lands where the target last was: it isn't lost
      if (!t && w.ability && Number(w.castTime) > 1 && actor.charging?.weapon === w.name && (hasArea(w) || w.hb?.volley)) {
        const fell = byId(st, actor.charging.target);
        if (fell && fell !== actor && fell.pos !== undefined && fell.pos !== null) { t = fell; log(st, `${actor.id}'s ${w.name}: ${fell.id} fell during the cast · it lands where ${fell.id} was`); }
      }
      const finishing = source === 'player' && t && !w.ability && helpless(t); // a blow on a helpless foe: no roll, no defense
      if (!t || (!w.ability && !active(t) && !finishing)) { skip(`${actor.id} ${w.name}: no valid target${step.target ? ` (${step.target})` : ''}`); return; }
      // Nekomata tail-limb check: if the ability requires a specific tail limb (tail (grab) / tail (smash)) and it is crippled or severed, cancel
      if (w.hb?.tailLimb) {
        const tw = actor.wounds?.[w.hb.tailLimb];
        if (tw && (tw.state === 'crippled' || tw.state === 'severed')) {
          skip(`${actor.id} ${w.name}: ${w.hb.tailLimb} is ${tw.state} · cannot use`);
          return;
        }
      }
      // a guardian in the way (between the attacker and its target): blocks line-of-fire attacks AND spells (Fireball, Arcane Wave, etc.),
      // exempting attacks from above (Meteors, Wrath of the Heavens) or pass-through (Chain Lightning)
      if (w.hb?.firstInPath && t) { const f = firstInPath(st, actor, t, w); if (f && f !== t) { log(st, `${actor.id}'s ${w.name} runs into ${f.id} first`); t = f; } }
      const guardExempt = !!(w.hb?.fromAbove || w.hb?.passThrough || /chain lightning/i.test(String(w.name || '')) || (w.hb?.area?.center === 'self'));
      if (!finishing && !guardExempt && active(t)) {
        const g = guardianFor(st, actor, t);
        if (g) {
          log(st, `${g.id} guards the way to ${t.id}: ${actor.id}'s ${w.name} is intercepted by ${g.id}`);
          t = g;
          if (step.spot !== undefined && step.spot !== null) step = { ...step, spot: null, target: g.id };
        }
      }
      // out of range: it is still tried, so the turn (the action) is spent, but it fails (no roll, its own cost not paid)
      // aimed at a spot (an ability that can target anywhere): the spot's distance is what must be in range
      let spot = spotOf(w, step);
      if (spot !== null && !spotInReach(w, spot, actor)) { log(st, `${actor.id} ${w.name} at ${typeof spot === 'object' ? posText(spot) : `${spot} yd`}: out of range (${w.ranged ? `range ${w.range}` : `reach ${w.reach}`}) · fails, the action is spent`); actor.charging = null; return; }
      if (spot === null && t !== actor && !inReach(actor, w, t)) { log(st, `${actor.id} ${w.name} at ${t.id}: out of range (${reachText(actor, w, t)}) · fails, the action is spent`); actor.charging = null; return; }
      // a charged ability (macro deliver: a missile or a touch held ready) goes off with the delivery roll
      if (held && w.hb?.deliver) { deliverCharge(st, actor, t, w, held, step); return; }
      if (!canAfford(actor, w, st)) { const sh = shortOf(actor, w, st); skip(`${actor.id} ${w.name}: ${sh.pool.kind === 'ammo' ? 'out of' : 'not enough'} ${sh.pool.name} (needs ${sh.need}, has ${sh.pool.cur})`); actor.charging = null; return; }
      // a cast time of 2+ turns: concentrate, and it goes off on the last one (paid then); charging spends ALL actions for the turn
      if (w.ability && Number(w.castTime) > 1) {
        const ch = actor.charging;
        if (!ch) {
          actor.charging = { weapon: w.name, target: t.id, location: step.location || null, done: 1, turn: Number(st.turnNo) || 0, power: w.power || 0, ...(spot !== null ? { spot } : {}) };
          for (const k of Object.keys(actor.actions || {})) actor.actions[k] = 0;
          log(st, `${actor.id} begins casting ${w.name}${spot !== null ? ` at ${typeof spot === 'object' ? `spot ${posText(spot)}` : `a spot ${spot} yd away`}` : t !== actor ? ` at ${t.id}` : ''} (1/${w.castTime} turns)`);
          return;
        }
        if (ch.turn === (Number(st.turnNo) || 0)) { skip(`${actor.id} is already concentrating on ${w.name} this turn`); return; }
        ch.done += 1; ch.turn = Number(st.turnNo) || 0;
        if (ch.done < w.castTime) {
          for (const k of Object.keys(actor.actions || {})) actor.actions[k] = 0;
          log(st, `${actor.id} concentrates on ${w.name} (${ch.done}/${w.castTime} turns)`);
          return;
        }
        actor.charging = null;
        log(st, `${actor.id} finishes casting ${w.name}`);
      }
      // two-step abilities: this roll charges it, the next action delivers it
      if (w.ability && w.hb?.deliver) { chargeAbility(st, actor, w, step.mod); return; }
      // flight & ground hazards: flying targets cannot be hit by melee or ground hazards, and flying attackers cannot use melee
      { const fl = spot === null && t ? flightBlock(actor, t, w) : ''; if (fl && (fxOf(w) === 'damage' || t.side !== actor.side)) { skip(`${fl}: ${actor.id}'s ${w.name} can't hit ${t.id}`); return; } }
      // a target in a phase this attack can't reach: nothing is rolled or paid (phases, rules.conditions / macros)
      { const ph = t !== actor && spot === null ? phaseBlock(actor, t, w) : ''; if (ph && (fxOf(w) === 'damage' || t.side !== actor.side)) { skip(`${ph}: ${actor.id}'s ${w.name} can't reach ${t.id}`); return; } }
      // consent (attack field): used on someone else, they must agree first (a sacrifice: Discarding the body)
      if (w.hb?.consent && t && t !== actor && ['ok', 'down'].includes(t.status) && !consents(st, actor, t, w)) { skip(`${t.id} refuses: ${actor.id}'s ${w.name} doesn't happen`); return; }
      // triggers 'declare': before anything is paid (mod: + to the roll; cancel: it doesn't happen)
      // {LEVEL}: the ability's level, {COST}: what it costs in all, {N}: its extra energy steps, {NOROLL}: 1 when its
      // user makes no roll for it (it hits automatically, or the target saves): a roll's penalty can't reach it
      const noRoll = w.ability && (w.hits === 'auto' || (hasDc(w) && t && t.side !== actor.side)) ? 1 : 0;
      const useVars = { LEVEL: levelOf(actor, w), COST: costsOf(w).reduce((n, x) => n + (Number(x.cost) || 0), 0), N: Number(w.power) || 0, NOROLL: noRoll };
      st.trigFx = null;
      const dec = runTriggers(st, 'declare', { subject: actor, other: t, w, vars: { ...useVars } });
      if (dec.cancel) { log(st, `${actor.id} ${w.name}: stopped before it starts · step skipped`); return; }
      if (dec.mod) step = { ...step, mod: (Number(step.mod) || 0) + dec.mod };
      spendFp(st, actor, w);
      countUse(actor, w, st);
      // triggers 'cast': an ability is used and paid for (cancel: countered, the cost stays spent)
      const cast = w.ability ? runTriggers(st, 'cast', { subject: actor, other: t, w, vars: { ...useVars } }) : {};
      if (cast.cancel) {
        log(st, cast.cancelledBy?.own ? `${actor.id} ${w.name} fizzles${cast.cancelledBy.text ? ` (${cast.cancelledBy.text})` : ''}` : `${actor.id} ${w.name} is countered`);
        // Magically Charged: countering a spell still triggers +10 Move for 2 turns even though the spell never hits!
        if (!cast.cancelledBy?.own && w.ability === 'spell') {
          const charged = [cast.cancelledBy?.by, t].filter((c, i, arr) => c && arr.indexOf(c) === i && (c.homebrew?.list || []).some(e => e.name === 'magically-charged'));
          for (const c of charged) putCondition(st, actor, c, 'Magically Charged', { w });
        }
        return;
      }
      // its own triggers did something (a summon): not "no automatic effect" (effects.js applyEffect)
      if (dec.fired || cast.fired) st.trigFx = `${actor.id}|${w.name}`;
      // conditions that last a number of uses (uses + only: a prayer for the next holy spell) count this one
      useConditions(st, actor, w);
      // Mad science! instability: 3+ combined effects risk exploding at the user (d100 <= instabilityPct; 100% at 6+)
      if (Number(w.instabilityPct) > 0) {
        const pct = Number(w.instabilityPct);
        const r = pct >= 100 ? { success: true, total: 100 } : check(st, pct);
        if (r.success) {
          log(st, `INSTABILITY EXPLOSION! ${w.name} (${pct}% risk${pct < 100 ? `, rolled ${r.total}` : ''}) detonates on ${actor.id}!`);
          t = actor;
          spot = null;
          w = { ...w, hits: 'auto', hb: { ...(w.hb || {}), area: null } };
        } else {
          log(st, `${w.name} instability check (${pct}%): rolled ${r.total} — stable!`);
        }
      }
      // a backfire (macro backfire: a wild magic): harmful, it hits its user; a heal hurts; anything else fizzles
      const bf = backfires(actor, w);
      if (bf) {
        log(st, `${actor.id} ${w.name} backfires (${bf})`);
        if (!helpfulOf(w)) { t = actor; step = { ...step, target: actor.id, spot: null }; }
        else if (w.hb?.heal) { applyDamage(st, actor, t, { ...w, ability: true, hb: { ...w.hb, heal: '', deals: [] }, damage: parseDamageText(w.hb.heal), hits: 'auto', name: `${w.name} (backfire)` }); return; }
        else { log(st, `${w.name} fizzles`); return; }
      }
      // its effects spare its own side (macro spareAllies: a dragon's breath, controlled chaos): a harmful one at an ally does nothing
      // (an area's target is only its centre: whom it spares is decided per victim, in the area)
      if (!step.forceTarget && t && t !== null && !hasArea(w) && spareOwn(actor, t, w)) { log(st, `${actor.id}'s ${w.name} spares ${t === actor ? 'itself' : t.id}: no effect`); return; }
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
      if (!isReady(st.rules, actor, own)) { skip(`${actor.id} ${own.name}: not in hand${firstActionText(st.rules, 'ready')}`); return; }
      if (own.ammo) { own.reloadWith = with_; actor.lastAmmoOf = { ...(actor.lastAmmoOf || {}), [String(own.item || own.name)]: with_ }; }
      swapStep(st, actor, own, 'reload', paid, source);
      return;
    }
    case 'ready': {
      if (actor.homebrew?.noHold) { refund(actor, paid); log(st, `${actor.id}: its hands can't hold anything · step skipped`); return; }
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
      { const h = heldInPlace(st, actor); if (h) { skip(`${actor.id} can't move: ${h.id} stands in the way (it holds the line)`); return; } }
      if (step.to !== undefined && step.to !== null) { moveToSpot(st, actor, step, source); return; }
      if (!target) { skip(`${actor.id} moves: nobody to move toward`); return; }
      if (runTriggers(st, 'move', { subject: actor, other: target, vars: { YARDS: Number(step.yards) || effMove(actor) } }).cancel) { log(st, `${actor.id} can't move`); return; }
      const before = dist(actor, target);
      const fromPos = structuredClone(actor.pos);
      const moved = wallStop(st, actor, fromPos, moveToward(actor, target, clampYards(step.yards, effMove(actor))));
      log(st, `${actor.id} moves ${moved} yd toward ${target.id} · ${before} → ${dist(actor, target)} yd`);
      if (source === 'player') fireApproach(st, actor);
      // triggers 'moved': it has moved (others read {DIST_BEFORE} / {DIST} / {REACH}: it came into reach)
      runTriggers(st, 'moved', { subject: actor, other: target, from: fromPos, vars: { YARDS: moved } });
      return;
    }
    case 'move_away': {
      { const h = heldInPlace(st, actor); if (h) { skip(`${actor.id} can't move: ${h.id} stands in the way (it holds the line)`); return; } }
      if (step.to !== undefined && step.to !== null) { moveToSpot(st, actor, step, source); return; }
      const from = target || nearestOpponent(st, actor);
      const threatened = threats(st, actor);
      const before = from ? dist(actor, from) : null;
      if (conditions(actor).some(x => x.stuck)) { skip(`${actor.id} can't move away (${conditions(actor).filter(x => x.stuck).map(x => x.name).join(', ')})`); return; }
      if (runTriggers(st, 'move', { subject: actor, other: from, vars: { YARDS: Number(step.yards) || effMove(actor) } }).cancel) { log(st, `${actor.id} can't move`); return; }
      const awayFrom = structuredClone(actor.pos);
      const moved = wallStop(st, actor, awayFrom, moveAway(actor, from, clampYards(step.yards, effMove(actor))));
      if (moved > 0) releaseHolds(st, actor);
      log(st, `${actor.id} moves ${moved} yd away${from ? ` from ${from.id} · ${before} → ${dist(actor, from)} yd` : ''}`);
      if (source === 'player') fireRetreat(st, actor, threatened);
      // triggers 'moved': others read {DIST_BEFORE} / {DIST}: it left their reach (an opportunity attack)
      if (moved > 0) runTriggers(st, 'moved', { subject: actor, other: from, from: awayFrom, vars: { YARDS: moved } });
      return;
    }
    case 'aim': {
      actor.aimed = true;
      actor.aimTurns = Math.min(Math.max(1, Number(st.rules.aiming?.maxTurns) || 1), (Number(actor.aimTurns) || 0) + 1);
      const w = step.weapon ? findWeapon(actor, step.weapon) : pickWeapon(actor);
      const b = aimBonusFor(st, actor, w);
      log(st, `${actor.id} aims${w && st.rules.aiming?.bonus ? ` ${w.name}` : ''}${b ? ` (${signed(b)} on next attack${actor.aimTurns > 1 ? `, ${actor.aimTurns} turns` : ''})` : ''}`);
      return;
    }
    case 'flee': {
      { const h = heldInPlace(st, actor); if (h) { skip(`${actor.id} can't get away: ${h.id} stands in the way (it holds the line)`); return; } }
      if (conditions(actor).some(x => x.stuck)) { skip(`${actor.id} can't get away (${conditions(actor).filter(x => x.stuck).map(x => x.name).join(', ')})`); return; }
      releaseHolds(st, actor);
      const from = nearestOpponent(st, actor);
      const fleeFrom = structuredClone(actor.pos);
      const fled = wallStop(st, actor, fleeFrom, moveAway(actor, from, effMove(actor)));
      // triggers 'moved' (an opportunity attack as it runs): struck down, it gets nowhere
      if (fled > 0) runTriggers(st, 'moved', { subject: actor, other: from, from: fleeFrom, vars: { YARDS: fled } });
      if (actor.status !== 'ok') return;
      const near = nearestOpponent(st, actor);
      if (!near || canFleeSpace(st, actor, st.rules.escapeDistance)) {
        actor.status = 'fled';
        actor.ranAway = true;
        log(st, `${actor.id} flees and escapes`);
        fireAllyDown(st, actor);
        runTriggers(st, 'fled', { subject: actor, other: from || null, vars: {} });
        // rules.fleeEndsFight: getting away ends the fight (flagged as ran away) once the user has nobody left in it, or
        // the one who fled was the last of its side; one of several getting away leaves the others fighting
        if (st.rules.fleeEndsFight) {
          st.ranAway = [...(st.ranAway || []), actor.id];
          const userGone = actor.controller === 'user' && !st.combatants.some(c => c.controller === 'user' && active(c));
          if (userGone || sideOut(st, actor.side)) endFight(st, `${st.ranAway.filter(id => byId(st, id)?.side === actor.side).join(', ')} ran away`);
        }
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
    case 'revert':
      // cancel a transformation (a condition with a race): back in its own body
      if (!cancelForm(st, actor)) skip(`${actor.id} is not transformed`);
      return;
    case 'break_free': {
      // break out of a hold (a condition with breakFree: a pin): its roll, when it has one, must be made
      const holds = conditions(actor).filter(x => x.breakFree);
      if (!holds.length) { skip(`${actor.id}: nothing to break free from`); return; }
      for (const x of holds) {
        // the hold's own roll, else the holder's holdFast (a peacekeeper's embrace: its variables T_ first)
        const holder = x.putBy ? st.combatants.find(o => o.id === x.putBy && ['ok', 'down'].includes(o.status)) : null;
        const R = x.breakFree.roll?.stat ? x.breakFree.roll : holder?.homebrew?.holdFast || null;
        if (R?.stat) {
          const mod = Math.round(evalFormula(R.mod, pairVars(actor, holder)) ?? 0) + condMod(actor, 'resist');
          const r = check(st, attrRoll(st, actor, R.stat) + mod, {});
          log(st, `${actor.id} tries to break free of ${x.name}: ${attrName(actor, R.stat, packOf(st))}${mod ? ` ${signed(mod)}` : ''} ${describeRoll(r)}`);
          if (!r.success) continue;
        }
        actor.conditions = conditions(actor).filter(y => y !== x);
        log(st, `${actor.id} breaks free of ${x.name}`);
      }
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
    const r = pay(st.rules, c, cost, { enforce: enforced(source) });
    if (!r.ok) { log(st, `${c.id} can't become ${p.name} now: it costs ${costWords(st.rules, cost)} and ${leftText(st.rules, c)} ${economyOf(st.rules).legacy ? 'action(s) are' : 'are'} left · step skipped`); return false; }
  }
  c.posture = postureEntry(p);
  log(st, `${c.id} ${from ? `goes from ${from} to` : 'takes'} ${postureText(c)} · ${costWords(st.rules, cost)}`);
  return true;
}

/** Can `c` take weapon `w` in hand? (not when every hand that holds things is crippled or gone, or it needs more hands) */
function canHoldMore(st, c, w = null) {
  // hands that can hold nothing (home-brew noHold)
  if (c.homebrew?.noHold) return false;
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

/** What to do first, for the log: the rules' action that readies (" (use Swap held first)") or reloads (" (Reload it first)") a weapon, when they have one. */
const FIRST = {
  ready: { has: (a) => ` (use ${a} first)`, none: ' (these rules have no action to ready it)' },
  reload: { has: (a) => ` (${a} it first)`, none: ' (these rules have no reload action)' },
};
function firstActionText(rules, effect) {
  const a = (rules?.actions || []).find(x => x.effect === effect);
  return a ? FIRST[effect].has(a.label || a.id) : FIRST[effect].none;
}

/** Is weapon `w` one its sheet has put away (c.stowed: item names, from the sheet's equipFlag)? */
export const isStowed = (c, w) => (c?.stowed || []).some(n => n === norm(heldName(w)) || n === norm(w?.name));

/**
 * Readying or reloading weapon `w` (kind 'ready' | 'reload'), in place of what `paid` paid for. What it costs: the
 * weapon's quick macro field (w.hb.ready / w.hb.reload: { cost, roll, onFailure }: fast-draw, fast-reload), else
 * rules.economy.costs.ready / .reload, else what was already paid. A quick roll that fails costs its onFailure
 * (default the whole turn) and nothing is readied. Returns { done, more }: more = the step's own action is still
 * there (it went on something else, or the quick one was free), so an attack can still follow.
 */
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
  const enforce = enforced(source);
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
    // Wild Wild West: reloading a crossbow while dual-wielding crossbows reloads BOTH!
    const isXbow = (x) => x && (norm(x.skillName) === 'crossbows' || /crossbow/i.test(String(x.name || '')));
    if (c.homebrew?.dualCrossbowReload && isXbow(w)) {
      for (const other of (c.weapons || [])) {
        if (other !== w && isXbow(other) && other.shots && isReady(st.rules, c, other) && Number(other.loaded) < Number(other.shots)) {
          other.loaded = other.shots;
          other.reloading = 0;
          log(st, `${c.id} also reloads ${other.name} (Wild Wild West)`);
        }
      }
    }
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
  // used on a corpse (onCorpse: the states it takes): the one named, else the nearest
  if (w.hb?.onCorpse?.length) {
    const ok = (c) => c && c.status === 'dead' && w.hb.onCorpse.includes(corpseOf(st, c)) && dist(c, actor) <= Math.max(1, Number(w.ranged ? w.range : w.reach) || 1);
    if (named) return ok(named) ? named : null;
    return st.combatants.filter(ok).sort((p, q) => dist(p, actor) - dist(q, actor))[0] || null;
  }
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
  const baseTarget = spellBaseTarget(st, w);
  const value = cappedSkill(st, a, t, w, baseTarget + bonus);
  let r = check(st, value, { extra: diceMod(a, ally ? 'skill' : 'attack', w, ally ? null : t), parts: mathParts(w.name, baseTarget, parts, value) });
  a.lastRoll = lastRollOf(r);
  log(st, `${a.id} ${w.name} → ${t.id === a.id ? 'self' : t.id}${bonus ? ` (${signed(bonus)})` : ''}: ${describeRoll(r)}`);
  r = rollStage(st, a, t, w, r);
  if (!r.success) { lastChance(st, a, t, w); return; }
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
export function hitConditions(st, a, t, w, margin = 0, step = null) {
  // first what it ends (macro attack field `ends`: First Aid stops bleeding), then what it puts on (a change: end one, put on another)
  if (w?.hb?.ends?.length && ['ok', 'down'].includes(t.status)) endConditions(st, t, w.hb.ends, { max: w.hb.endsMax || 0, why: `${a?.id || ''} ${w.name}`.trim() });
  hitExtras(st, a, t, w, margin, step);
  for (const name of w?.hb?.condition || []) {
    if (!['ok', 'down'].includes(t.status)) continue;
    const x = putCondition(st, a, t, name, { margin, skill: a ? levelOf(a, w) : 0, w });
    // an instant condition (conditions[].instant: slain outright) runs its course at once
    if (x?.instant) { t.conditions = conditions(t).filter(y => y !== x); if (x.onExpire) runExpire(st, { id: t.id, name: x.name, by: x.putBy || '', ...x.onExpire }); continue; }
    if (x && a && w?.hb?.sustain) x.sustainedBy = a.id;
    // an ability with upkeep (ability rules `maintain`): what it puts on lasts while its user pays for it
    if (x && a && w.ability && w.maintain && !x.maintain) x.maintain = { ...w.maintain, caster: a.id, duration: Number(x.turns) || 1 };
    // kept up by concentration: what the same ability did to it (extra actions, buffs) is kept up by it too, and ends with it
    if (x?.keptBy && a) for (const y of conditions(t)) if (y !== x && y.source === a.id && y.name === w.name && !y.keptBy) { y.keptBy = a.id; y.keptWith = x.name; }
  }
}

/**
 * A condition ran its course with an onExpire ({ id, name, by, die, rise, skills, level }): the one who had it dies
 * (leaving that corpse) and what `rise` names rises from it on the side of the one who put it on. `skills` (a formula,
 * {LEVEL}: the level of the ability that put it on) is the least what rises rolls at, like a summon's.
 */
export function runExpire(st, E) {
  const c = byId(st, E.id);
  if (!c || !['ok', 'down'].includes(c.status)) return;
  killNow(st, c, `${E.name} runs its course`, E.die);
  if (!E.rise) return;
  const by = byId(st, E.by) || null;
  if (String(E.rise).toLowerCase() === 'zombie') {
    raiseAsZombie(st, by, c, E.name);
    return;
  }
  const [r] = summon(st, { name: E.rise, count: 1, turns: 0, skills: E.skills || '' }, by, { LEVEL: Number(E.level) || 0 });
  if (!r) return;
  r.pos = structuredClone(c.pos);
  r.raisedFrom = c.id;
  c.risen = r.id;
  log(st, `${c.id} rises as ${r.id}${by ? ` (${by.id}'s)` : ''}`);
}

/**
 * The other attack fields of an effect, on the one it hits or is used on: heal, restore (resources), revive (wake up),
 * disarm (drops its primary weapon), knockdown; and blink (the user moves away from its nearest enemy).
 */
function hitExtras(st, a, t, w, margin, step = null) {
  if (['ok', 'down'].includes(t.status)) hydraStumpEffect(st, t, w, null);
  const H = w?.hb;
  if (!H) return;
  if (H.animate) animateCorpse(st, a, t, w);
  if (H.resurrect) resurrect(st, a, t, w);
  if (H.regrow && ['ok', 'down'].includes(t.status)) regrow(st, t, w);
  if (H.selfSeverHead && ['ok', 'down'].includes(t.status)) hydraSelfSever(st, t, w);
  if (H.commanderOrder && a) {
    const allies = [t, ...st.combatants.filter(c => active(c) && c.side === a.side && c !== a && c !== t).sort((x, y) => dist(a, x) - dist(a, y))].filter((c, i, arr) => c && active(c) && arr.indexOf(c) === i).slice(0, 2);
    for (const ally of allies) putCondition(st, a, ally, "Commander's Order", { w });
    if (allies.length) log(st, `${a.id}'s Commander's Order grants +1 primary action to ${allies.map(x => x.id).join(' and ')}`);
  }
  if (H.reattach && ['ok', 'down'].includes(t.status)) reattach(st, t, w);
  // Shapeshifter Clone Form: copies target's weapons, stats, and traits while retaining own racial traits
  if (H.cloneTarget && a && t && t !== a) {
    if (conditions(a).some(c => c.name === 'Transformation Halted')) {
      log(st, `${a.id}'s transformation (${w.name}) is blocked by Transformation Halted!`);
    } else {
      a.attrs = structuredClone(t.attrs || a.attrs);
      a.weapons = [...(a.weapons || []).filter(x => x.name === w.name), ...structuredClone(t.weapons || [])];
      a.skills = structuredClone(t.skills || a.skills);
      a.defense = t.defense;
      const ownList = a.homebrew?.list || [];
      const merged = [...ownList, ...(t.homebrew?.list || []).filter(e => !ownList.some(o => o.name === e.name))];
      a.homebrew = { ...(t.homebrew || {}), ...(a.homebrew || {}), list: merged };
      log(st, `${a.id} clones ${t.id}'s form (weapons, stats, and traits copied)`);
    }
  }
  // extraTurn: one more turn for the user right after this one (turns.js endTurn)
  if (H.extraTurn && a && a.status === 'ok') { a.extraTurns = (Number(a.extraTurns) || 0) + 1; log(st, `${a.id} gets another turn after this one`); }
  // gorge (home-brew: The Last Supper): a corpse it eats gives it the corpse's max health, on top of its own (uncapped)
  if (H.corpse === 'eaten' && t.status === 'dead' && a && a !== t && a.homebrew?.gorge && ['ok', 'down'].includes(a.status)) {
    const gain = Math.max(0, Math.floor(Number(t.maxHp) || 0));
    if (gain) { const was = a.hp; a.hp += gain; log(st, `${a.id} devours ${t.id}: +${gain} health (${t.id}'s max) → HP ${a.hp}/${a.maxHp}`); afterHpChange(st, a, was); }
  }
  if (H.corpse && t.status === 'dead') setCorpse(st, t, H.corpse, w);
  // a push or pull on a hit that does no damage (a tongue that drags its prey in): damage's own path never runs, so it
  // moves the one hit here
  if (H.push?.length && (H.noDamage || !hasDamage(w)) && a && ['ok', 'down'].includes(t.status)) pushes(st, a, t, w, { margin });
  // sever: [location names / groups]: the first of them it still has is removed (a limb given up)
  if (H.sever?.length && ['ok', 'down'].includes(t.status)) severOne(st, t, H.sever, w);
  if (H.selfCondition?.length && a && ['ok', 'down'].includes(a.status)) for (const name of H.selfCondition) putCondition(st, a, a, name, { margin, w });
  const vars = { ...formulaVars(a || t), MARGIN: Number(margin) || 0, N: Number(w.power) || 0, LEVEL: a ? levelOf(a, w) : 0 };
  const alive = ['ok', 'down'].includes(t.status);
  if (H.heal && alive) {
    // mods.damage_dice: more dice of the heal's own size too
    const more = a ? Math.max(0, Math.round(condMod(a, 'damage_dice', w))) : 0;
    const sz = /\d*d(\d+)/i.exec(String(H.heal));
    const { n: hn0, rolls: r0 } = diceFormula(H.heal, vars);
    const extra = more && sz ? rollDice(more, Number(sz[1])) : [];
    const rolls = [...r0, ...extra];
    // healTaken (keywords): × mult; below 0 it hurts (holy healing on the undead)
    const ht = healTakenMult(t, w);
    const n = Math.round((hn0 + sum(extra)) * ht.mult);
    if (n < 0) { log(st, `${w.name} hurts ${t.id} instead of healing it (${ht.why})`); applyDamage(st, a, t, { ...w, hb: { ...w.hb, heal: '', deals: [] }, damage: { n: 0, sides: 6, add: -n, type: '' }, hits: 'auto' }, { noPush: true }); }
    if (n > 0 && healBlocked(t)) log(st, `${w.name}: no healing reaches ${t.id}`);
    else if (n > 0) { const was = t.hp; t.hp = Math.min(t.maxHp, t.hp + n); log(st, `${t.id} heals ${t.hp - was}${rolls.length ? ` (${rolls.join(' + ')})` : ''} → HP ${t.hp}/${t.maxHp}`); afterHpChange(st, t, was); revive(st, t); }
  }
  for (const [name, f] of Object.entries(H.restore || {})) {
    if (!alive) break;
    const p = pool(t, name);
    const d = Math.round(diceFormula(f, vars).n);
    if (!p || !d) continue;
    const was = p.cur;
    p.set(p.max > 0 ? Math.min(p.max, p.cur + d) : p.cur + d);
    log(st, `${t.id} ${p.name}: ${poolText(st.rules, p.name, was, p.max, t).slice(p.name.length + 1)} → ${poolText(st.rules, p.name, p.cur, p.max, t).slice(p.name.length + 1)}`);
    fatigueCheck(st, t); // Fatigue taken off (rest): its bands follow
  }
  if (H.revive && t.status === 'down') {
    if (t.exhausted) wakeUp(st, t, `${t.id} is brought round by ${a?.id || 'it'}`);
    else if (t.hp > downThreshold(st.rules, t)) revive(st, t);
    else log(st, `${t.id} is too badly hurt to get up (HP ${t.hp})`);
  }
  if (H.disarm && t.status === 'ok' && t !== a && !keepsHold(st, t, H.disarm, vars)) {
    // with hands: what is in its primary hand; without: its best weapon (and the parry that goes with it)
    const n = handsMode(st.rules) ? dropFromHand(t, 'primary') : disarm(t)?.name || '';
    log(st, n ? `${t.id} drops ${n}${handsMode(st.rules) ? '' : ' (use "ready" to pick it up)'}` : `${t.id} has nothing in hand to drop`);
  }
  if (H.knockdown && t.status === 'ok') knockedDown(st, t);
  if (H.blink && a && a.status === 'ok') {
    const yd = Math.max(0, Math.floor(evalFormula(H.blink, vars) ?? 0));
    if (yd && step?.to !== undefined && step?.to !== null) {
      const moved = teleportTo(a, step.to, yd);
      if (moved !== null) log(st, `${a.id} teleports ${moved} yd → ${posText(a.pos)}`);
      else log(st, `${a.id} cannot teleport to ${posText(step.to)} (max ${yd} yd)`);
    } else {
      const from = nearestOpponent(st, a);
      if (from && yd) { moveAway(a, from, yd); log(st, `${a.id} blinks ${yd} yd away from ${from.id} (now ${dist(a, from)} yd)`); }
    }
  }
}

/**
 * A disarm with a roll (attack field disarm: { stat, fallback, mod, immune }): does `t` keep its weapon? Immune to the
 * condition `immune` names (no-condition Disarmed), it always does; else it rolls `stat` ("weapon": the weapon in its
 * primary hand, else its best one) and keeps it when the roll is made. disarm: true never rolls.
 */
function keepsHold(st, t, D, vars) {
  if (!D || typeof D !== 'object') return false;
  if (D.immune && nameMatches(t.homebrew?.immuneConditions, D.immune)) { log(st, `${t.id} can't be disarmed`); return true; }
  if (!D.stat) return false;
  const inHand = handsMode(st.rules) ? norm(t.inHand?.primary || '') : '';
  const own = (t.weapons || []).filter(w => !w.ability && !w.natural);
  const w = norm(D.stat) === 'weapon' ? (own.find(x => inHand && norm(heldName(x)) === inHand) || (inHand ? null : own.sort((x, y) => y.skill - x.skill)[0])) : null;
  if (norm(D.stat) === 'weapon' && !w && !D.fallback) return false;
  const stat = norm(D.stat) === 'weapon' ? D.fallback : D.stat;
  const value = w ? Number(w.skill) || 0 : attrRoll(st, t, stat);
  const mod = Math.round(evalFormula(D.mod, vars) ?? 0) + condMod(t, 'resist');
  const r = check(st, value + mod, { extra: diceMod(t, 'resist') });
  log(st, `${t.id} keeps hold? ${w ? w.name : attrName(t, stat, packOf(st))}${mod ? ` ${signed(mod)}` : ''} ${describeRoll(r)}${r.success ? ' · keeps it' : ''}`);
  return r.success;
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
export function fpDropped(st, c, before, cost) {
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
  const exempt = st.rules.fatigue?.exempt || [];
  c.fatigue = { mods, bands: now.map(e => e.text || e.below), ...(exempt.length ? { exempt: [...exempt] } : {}) };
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

/**
 * Something solid in the way (an effect with `solid`: an ice wall, a rooted tree): a move on the line that would go
 * through or onto one stops a yard before it; one that passes through solid things (passesSolid: the immaterial) goes on.
 * Returns the yards actually moved. Other spaces (a grid) decide their own obstacles.
 */
function wallStop(st, c, from, moved) {
  if (passesSolid(c)) return moved;
  const a = Number(from), b = Number(c.pos);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return moved;
  const dir = Math.sign(b - a);
  // a standing wall (holdsLine) of the other side, while it is up and able (and solid), is a wall to its enemies too
  const holds = (w) => w.homebrew?.holdsLine && !isImmaterial(w) && w.side !== c.side && active(w) && !conditions(w).some(x => x.noActions);
  const wall = st.combatants.filter(w => w !== c && ((w.homebrew?.solid && ['ok', 'down'].includes(w.status)) || holds(w)) && Number.isFinite(Number(w.pos)))
    .filter(w => { const e = (Number(w.pos) - a) * dir; return e > 0 && e <= Math.abs(b - a); })
    .sort((p, q) => Math.abs(p.pos - a) - Math.abs(q.pos - a))[0];
  if (!wall) return moved;
  c.pos = Math.abs(wall.pos - a) <= 1 ? a : Math.round((wall.pos - dir) * 10) / 10;
  const went = Math.round(Math.abs(c.pos - a) * 10) / 10;
  log(st, holds(wall) ? `${c.id} is stopped by ${wall.id} (it can't get past)` : `${c.id} is stopped by ${wall.id} (it can't pass through)`);
  return went;
}

/**
 * In a space other than the line, an enemy standing wall (holdsLine) next to `c` (within 1 yard), while it is up and
 * able, stops `c` from moving away from it (if `dest` is given and stays within 1 yd of the blocker, circling is allowed).
 * On the line it only stops passing (wallStop).
 */
function heldInPlace(st, c, dest = null) {
  if (space().id === 'line' || passesSolid(c)) return null;
  return st.combatants.find(w => w !== c && w.homebrew?.holdsLine && !isImmaterial(w) && w.side !== c.side && active(w) && !conditions(w).some(x => x.noActions) && dist(w, c) <= 1 && (dest === null || distTo(w, dest) > 1)) || null;
}

/** Opponents that could hit `c` in melee right now (used for retreat reactions). */
/** A move to a position the step names (step.to, the active space's value: a grid square…), at most the mover's Move. */
function moveToSpot(st, actor, step, source) {
  if (conditions(actor).some(x => x.stuck)) { log(st, `${actor.id} can't move (${conditions(actor).filter(x => x.stuck).map(x => x.name).join(', ')})`); return; }
  { const h = heldInPlace(st, actor, step.to); if (h) { log(st, `${actor.id} can't move: ${h.id} stands in the way (it holds the line)`); return; } }
  if (runTriggers(st, 'move', { subject: actor, other: null, vars: { YARDS: Number(step.yards) || effMove(actor) } }).cancel) { log(st, `${actor.id} can't move`); return; }
  const threatened = threats(st, actor);
  const before = posText(actor.pos);
  const spotFrom = structuredClone(actor.pos);
  const went = moveTo(actor, step.to, clampYards(step.yards, effMove(actor)));
  if (went === null) { log(st, `${actor.id} can't move to ${JSON.stringify(step.to)}: this space has no moveTo`); return; }
  const moved = wallStop(st, actor, spotFrom, went);
  if (moved > 0) releaseHolds(st, actor);
  log(st, `${actor.id} moves ${moved} yd · ${before} → ${posText(actor.pos)}`);
  if (moved > 0) runTriggers(st, 'moved', { subject: actor, other: null, from: spotFrom, vars: { YARDS: moved } });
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
  // the target doesn't see its attacker (rules conditions[].unseen: hidden and not spotted, invisible): no defense and
  // no reactions to this attack; {UNSEEN} is 1 for the attacker's triggers (an assassin's sure hit)
  const unseen = unseenBy(st, a, t);
  if (unseen) w = { ...w, unseen };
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
    // Killing Monsters... vs Awesome Beast: half aim penalty on targeted limb
    ...(loc && loc.mod < 0 && (a.conditions || []).some(c => c.name === "Monster Hunter's Mark") && (t?.homebrew?.list || []).some(e => e.name === 'awesome-beast')
      ? [{ label: 'Killing Monsters', n: Math.floor(-loc.mod / 2) }] : []),
    { label: 'range', n: rangeMod(st, w, dist(a, t)) }, { label: 'rapid fire', n: rofBonus },
    ...collect('attackMods', st, a, t, w),
  ].filter(x => x.n);
  const bonus = sumParts(parts);
  a.aimed = false; a.aimTurns = 0;
  const baseTarget = spellBaseTarget(st, w);
  const value = cappedSkill(st, a, t, w, baseTarget + bonus);
  const math = mathParts(w.name, baseTarget, parts, value);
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
    else if (unseen) log(st, `${t.id} doesn't see ${a.id} (${unseen}): it can't defend or react`);
    const hm = direct ? r.margin : hitStage(st, a, t, w, r);
    if (hm === null) return;
    if (r.crit === 'success') log(st, `Critical hit on ${t.id}`);
    if (!unseen) passiveReaction(st, t, a);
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
  if (!defendable(w) || unseen) {
    // hits direct, or the target doesn't see the attacker: rolled, but no defense roll and no reactions
    if (!r.success) return;
    log(st, unseen && defendable(w) ? `${t.id} doesn't see ${a.id} (${unseen}): it can't defend or react` : `${w.name} hits direct: ${t.id} can't defend`);
    const hm = unseen ? hitStage(st, a, t, w, r) : r.margin;
    if (hm === null) return;
    if (!unseen) passiveReaction(st, t, a);
    hitTimes(st, a, t, w, hm, r.crit, hitsOf(hm));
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
 * Triggers 'roll': an attack roll is made ({ROLL}, {MARGIN}, {SUCCESS}, {CRIT}, {RANGED}, {AIMED}, where it lands {LOC_<name>},
 * the pack's {S_…} symbols). mod: added to the roll (a spent luck point, a bless); cancel: it fails; crit / critDice: see
 * below. A critical otherwise stays what it was. The roll as it now stands.
 */
function rollStage(st, a, t, w, r) {
  // critRange (the attacker's effects): a critical success on that many more totals next to the pack's own
  const widen = Math.max(0, Math.floor(Number(a?.homebrew?.critRange) || 0));
  if (widen && !r.crit && critSuccessFaces(st, r.value, widen)?.has(critFace(st, r))) {
    log(st, `${a.id} ${w.name}: critical success (its critical range is ${widen} wider)`);
    r = { ...r, success: true, crit: 'success' };
  }
  const x = runTriggers(st, 'roll', { subject: a, other: t, w, vars: { ROLL: Number(r.total) || 0, NATURAL: Number(r.natural ?? r.total) || 0, MARGIN: Number(r.margin) || 0, SUCCESS: r.success ? 1 : 0, CRIT: r.crit === 'success' ? 1 : 0, RANGED: attackKeywords(w).includes(' ranged ') ? 1 : 0, AIMED: w.hitLoc ? 1 : 0, UNSEEN: w.unseen ? 1 : 0, ...landingVars(st, t, w) } });
  if (x.cancel) { log(st, `${a.id} ${w.name}: the roll fails`); return { ...r, success: false, crit: r.crit === 'success' ? null : r.crit }; }
  // effect crit 'failure': it becomes a critical failure (Jinxed) · sure: it succeeds whatever was rolled (Assassin)
  if (x.crit === 'failure' && r.crit !== 'failure') { log(st, `${a.id} ${w.name}: critical failure (${x.critBy || 'jinxed'})`); return { ...r, success: false, crit: 'failure' }; }
  if (x.sure && !r.success) { log(st, `${a.id} ${w.name}: hits anyway (${x.sureBy || 'sure hit'})`); r = { ...r, success: true, crit: null, margin: Math.max(0, Number(r.margin) || 0) }; }
  // effect crit 'success': a success becomes a critical success
  if (x.crit === 'success' && r.success && !r.crit) { log(st, `${a.id} ${w.name}: critical success (${x.critBy})`); r = { ...r, crit: 'success' }; }
  // critDice: a success that isn't critical rolls the pack's dice that many more times; any of them a critical success
  // (the attacker's own critical range, critRange too) and the roll is one
  if (x.critDice > 0 && r.success && !r.crit) {
    const faces = critSuccessFaces(st, r.value, widen);
    if (faces?.size) {
      const rolls = Array.from({ length: x.critDice }, () => critFace(st, plainRoll(st, r.value)));
      const hit = rolls.some(f => faces.has(f));
      log(st, `${a.id} ${w.name}: a chance at a critical, ${rolls.length} more ${rolls.length === 1 ? 'roll' : 'rolls'}: ${rolls.join(', ')} → ${hit ? 'critical success' : 'no critical'}`);
      if (hit) r = { ...r, crit: 'success' };
    }
  }
  // noCrit (an effect of the attacker): a critical success counts as a plain success
  if (r.crit === 'success' && a?.homebrew?.noCrit) { log(st, `${a.id} can't score a critical: a plain success`); r = { ...r, crit: null }; }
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
  const x = runTriggers(st, 'hit', { subject: t, other: a, w, unseen: !!w.unseen, vars: { ROLL: Number(r.total) || 0, MARGIN: Number(r.margin) || 0, CRIT: r.crit === 'success' ? 1 : 0, UNSEEN: w.unseen ? 1 : 0 } });
  if (x.cancel) {
    log(st, `${a.id} ${w.name} misses ${t.id}`);
    // wrecks (Lenny, NO!): the held item that blocked this attack is destroyed
    if (x.blockedWith && a.homebrew?.wrecks?.length && onlyMatches(a.homebrew.wrecks, w)) wreckItem(st, x.blockedWith.by, x.blockedWith.item, `${a.id}'s ${w.name}`);
    return null;
  }
  const margin = (Number(r.margin) || 0) - (x.mod || 0);
  if (x.mod && margin < 0 && !opposed && r.crit !== 'success') { log(st, `${a.id} ${w.name} misses ${t.id} now (${signed(-x.mod)})`); return null; }
  return margin;
}

/**
 * Item `name` of `c` is destroyed (wrecks): out of its hands, its attacks and defenses and its reactions gone for the
 * rest of the fight, and the sheet loses it after the fight (spentBack: c.wrecked).
 */
export function wreckItem(st, c, name, why) {
  const n = norm(name);
  if (!n || (c.wrecked || []).includes(n)) return;
  (c.wrecked ||= []).push(n);
  (c.wreckedNames ||= []).push(name);
  if (c.inHand) { if (norm(c.inHand.primary) === n) c.inHand.primary = ''; if (norm(c.inHand.off) === n) c.inHand.off = ''; }
  c.held = (c.held || []).filter(h => norm(h) !== n);
  if (c.itemNames) delete c.itemNames[n];
  c.weapons = (c.weapons || []).filter(w => norm(w.item) !== n);
  c.defenses = (c.defenses || []).filter(d => norm(d.item) !== n);
  log(st, `${c.id}'s ${name} is destroyed (${why})`);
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
  if (!by || !t || (by === t && spec?.roll !== false) || t.status !== 'ok' && t.status !== 'down') return;
  const S = spec && typeof spec === 'object' ? spec : {};
  const named = S.weapon ? findWeapon(by, String(S.weapon)) : null;
  // strike.only: keywords the weapon must have (melee: an opportunity attack; ranged: a shot), its best ready one of them
  // (a weapon before a natural or unarmed attack)
  const only = (Array.isArray(S.only) ? S.only : S.only ? [S.only] : []).map(k => String(k).trim().toLowerCase()).filter(Boolean);
  const fit = only.length ? by.weapons.filter(v => !v.ability && fxOf(v) === 'damage' && isReady(st.rules, by, v) && onlyMatches(only, v)).sort((p, q) => (!!p.natural || !!p.unarmed) - (!!q.natural || !!q.unarmed) || (Number(q.skill) || 0) - (Number(p.skill) || 0))[0] : null;
  if (only.length && !named && !fit) { log(st, `${by.id} has no ${only.join(' or ')} weapon ready to strike ${t.id} with`); return; }
  const bw = named || fit || pickWeapon(by) || by.weapons.find(v => !v.ability && fxOf(v) === 'damage' && isReady(st.rules, by, v));
  if (!bw) { log(st, `${by.id} has nothing to strike ${t.id} with`); return; }
  // what it may never use (its blocks: a pacifist's damage) it can't strike with either
  { const b = blockedBy(st, bw, by); if (b) { log(st, `${by.id} won't strike ${t.id} (${b})`); return; } }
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
  // damage that kills leaves the hit's corpse state (burned to a crisp) before anything reacts to the death: nothing
  // revives from it (rise-again: Deathless)
  if (!w.hb?.corpse || t.killedBy) return damageOf(st, a, t, w, opts);
  t.killedBy = { state: w.hb.corpse, w };
  try { return damageOf(st, a, t, w, opts); } finally { delete t.killedBy; }
}

function damageOf(st, a, t, w, opts) {
  const parts = damageParts(w);
  if (!parts.length) return applyDamageOnce(st, a, t, w, opts);
  // damage effects (deals): each part is its own damage roll with its own type, so an immunity, resistance or weakness
  // counts for that part only (a cold-immune enemy hit by a sword of cold takes the slash, not the cold)
  // one hit, one 'damage' trigger round: the first part runs the triggers; the rest share what they did to the armor
  // (pierce, armor) and a cancel, so an impaling spike of 1d6 cold + 2d6 pierce impales once, not once a part
  let injury = 0, loc = null, first = true;
  const hit = { dz: null };
  if (w.damage) { const r = applyDamageOnce(st, a, t, primaryOf(w), { ...opts, hit }); injury += r.injury; loc = r.loc; first = false; }
  for (const [i, p] of parts.entries()) {
    if (t.status === 'dead') break;
    // more of the attack's own dice (mods.damage_dice) go on its main damage: the sheet's, else its first damage effect
    // (a spell's own element: Glacial Spike's cold, not its pierce)
    const wp = partOf(st, a, w, p, !w.damage && i === 0);
    const r = applyDamageOnce(st, a, t, wp, { ...opts, hit, noPush: opts.noPush || !first });
    injury += r.injury; loc = loc || r.loc; first = false;
  }
  // the hit's 'damaged' stage, once, with all of its parts added up
  if (hit.landed) damagedStage(st, a, t, w, hit.damage, hit.injury);
  return { injury, loc };
}

/** The attack's own damage (the sheet's) without its damage effects. */
const primaryOf = (w) => ({ ...w, hb: { ...w.hb, deals: [] } });
/** One damage effect of the attack as an attack of its own: that damage, that type. */
const partOf = (st, a, w, p, main = false) => ({ ...w, noOwnDice: !main || !!w.noOwnDice, damage: { n: p.n, sides: p.sides, add: p.add, type: p.type, mult: woundMultOf(st, a, p.type, w) }, keywords: [...(Array.isArray(w.keywords) ? w.keywords : []), ...(p.type ? [p.type] : [])], hb: { ...w.hb, deals: [] } });
/** The damage parts of an attack's damage effects (homebrew deals, read: { n, sides, add, type }). */
export const damageParts = (w) => (Array.isArray(w?.hb?.deals) ? w.hb.deals.filter(p => p && (Number(p.n) > 0 || Number(p.add) !== 0)) : []);
/** Does it do damage: a damage roll on the sheet, or a damage effect. */
export const hasDamage = (w) => !!w?.damage || damageParts(w).length > 0;

function applyDamageOnce(st, a, t, w, { crit = null, half = false, factor = 1, from = null, noPush = false, margin = null, hit = null } = {}) {
  if (immune(st, a, t, w)) return { injury: 0, loc: null }; // home-brew immunity / phases (also checked earlier on the normal hit path)
  // what the attacker can't deal (cantDeal: an immaterial one does no physical damage)
  { const k = a && w.damage ? cantDealTo(a, w) : ''; if (k) { log(st, `${a.id} can't deal ${k} damage: ${w.name}${w.damage.type ? ` (${w.damage.type})` : ''} does nothing to ${t.id}`); return { injury: 0, loc: null }; } }
  if (w.hb?.noDamage) return { injury: 0, loc: null }; // a hit that does no damage by rule (a hook, a disarm)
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
  // mods.damage_dice: that many more dice of the attack's own size (a trait's +1 die on a spell school)
  // (the attack's own damage only: not its other damage parts, nor each strike of a volley); a summon brought in by a
  // spell with them has that many more on its own attacks (a.ownDice)
  const moreOwn = a && n > 0 && !w.noOwnDice ? Math.max(0, Math.round(condMod(a, 'damage_dice', w))) + (Number(a.ownDice) || 0) : 0;
  const count = (critEffect === 'double' ? (n + moreOwn) * 2 : n + moreOwn);
  // from the off-hand (counting hands): the rules' held.offHandDamage ({DAMAGE}-free formula: 0.5 = half)
  // Wild Wild West waives the off-hand damage penalty for crossbows
  const waiveOffHand = !!(a?.homebrew?.oneHandCrossbow && /crossbow/i.test(String(w?.skillName || w?.item || w?.name || '')));
  if (w.offHand && !waiveOffHand && st.rules.held?.offHandDamage) { const f = evalFormula(st.rules.held.offHandDamage, a ? formulaVars(a) : {}); if (Number.isFinite(f) && f >= 0) factor *= f; }
  // dice of other sizes (1d8 + 2d6): doubled / maxed on a critical like the rest
  const extra = [...(Array.isArray(a?.homebrew?.damageDice) ? a.homebrew.damageDice : []), ...scopedDice(a, w)]; // dice from home-brew macros (mods.damage "1d6")
  const more = [...(Array.isArray(w.damage.more) ? w.damage.more : []), ...extra].map(m => ({ n: critEffect === 'double' ? m.n * 2 : m.n, sides: m.sides }));
  const dice = critEffect === 'max' ? [...Array(n + moreOwn).fill(sides), ...more.flatMap(m => Array(m.n).fill(m.sides))]
    : [...rollDice(count, sides), ...more.flatMap(m => rollDice(m.n, m.sides))];
  const moreTxt = more.map(m => `+${m.n}d${m.sides}`).join('');
  const full = Math.max(st.rules.minDamage, sum(dice) + add);
  const halved = half ? Math.floor(full / 2) : full;
  let total = factor !== 1 ? Math.max(0, Math.floor(halved * factor)) : halved;
  // triggers 'damage': the damage is rolled, before armor ({DAMAGE}). damage: it becomes this; mod: + to it;
  // armor: the armor against it; cancel: none of it lands
  // (a hit of several damage parts runs them once, on its first part: the later parts share its armor, pierce and cancel)
  const later = !!hit?.dz;
  const dz = later ? { cancel: hit.dz.cancel, armor: hit.dz.armor, pierce: hit.dz.pierce } : runTriggers(st, 'damage', { subject: t, other: a, w, vars: { DAMAGE: total }, damage: null, armor: null });
  if (hit && !later) hit.dz = dz;
  if (dz.cancel) { log(st, `${t.id} takes no damage from ${w.name}`); return { injury: 0, loc: null }; }
  if (!later && dz.damage !== null && dz.damage !== undefined) total = dz.damage;
  if (!later && dz.mod) total = Math.max(0, total + dz.mod);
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
  // a critical hit of a type the location's critMult names: that much more (a pierce through the torso's organs)
  const cm = crit === 'success' ? locationCritMult(loc, type) : 1;
  if (cm !== 1) log(st, `critical ${tKey} at the ${loc.name}: ×${cm}`);
  // Killing Monsters... vs Awesome Beast: 3x damage to a targeted limb
  const hunterAwesome = !!a && !!loc && !!w?.hitLoc && (a.conditions || []).some(c => c.name === "Monster Hunter's Mark") && (t?.homebrew?.list || []).some(e => e.name === 'awesome-beast');
  const hunterMult = hunterAwesome ? 3 : 1;
  if (hunterAwesome) log(st, `${a.id}'s Killing Monsters deals ×3 limb damage to ${t.id}'s ${loc.name}!`);
  const useMult = (own !== null && (tf.woundMultAt === 'all' || lm === null) ? own : lm !== null ? lm : mult) * cm * hunterMult;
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
  // a damage trigger's pierce (an impaling spike): that much more of the armor doesn't count
  if (dz.pierce && dr > 0) dr = Math.max(0, dr - dz.pierce);
  const pen = Math.max(0, total - dr);
  const caps = [locationCap(loc, t), ...tf.injuryCaps.map(f => { const v = evalFormula(f, { ...formulaVars(t), INJURY: pen }); return v === null ? null : Math.max(0, Math.floor(v)); })].filter(x => x !== null);
  const cap = caps.length ? Math.min(...caps) : null;
  // home-brew damageTaken (resistance / vulnerability by keyword): 0 stops the injury; friendly fire too
  const hb = t ? damageTakenMult(t, w) : { mult: 1, why: '' };
  // a damage it takes as healing (damageTaken below 0: necrotic blood)
  if (hb.mult < 0 && pen > 0 && healBlocked(t)) { log(st, `${w.name} would heal ${t.id}, but no healing reaches it`); return { injury: 0, loc: null }; }
  if (hb.mult < 0 && pen > 0) {
    const n = Math.max(1, Math.floor(pen * Math.abs(hb.mult))), was = t.hp;
    t.hp = Math.min(t.maxHp, t.hp + n);
    log(st, `${t.id} is healed by ${w.name} (${hb.why}): +${t.hp - was} → HP ${t.hp}/${t.maxHp}`);
    afterHpChange(st, t, was);
    return { injury: 0, loc: null };
  }
  const raw = pen > 0 && hb.mult > 0 && useMult > 0 ? Math.max(1, Math.floor(pen * useMult * hb.mult)) : 0;
  const injury = cap !== null ? Math.min(raw, cap) : raw;
  // a second damage track: the damage comes off that resource, not HP
  if (track) { trackDamage(st, a, t, w, track, { injury, count, sides, moreTxt, add, type, dice, full, half, halved, factor, total, dr, soak, critEffect }); stageOrDefer(st, a, t, w, total, injury, hit); return { injury: 0, loc: null }; }
  const before = t.hp;
  // temporary health (a condition's absorb: a magic shield): the damage comes off it first
  let injuryLeft = injury;
  for (const x of conditions(t)) {
    if (!(Number(x.absorb) > 0) || injuryLeft <= 0) continue;
    const took = Math.min(Number(x.absorb), injuryLeft);
    x.absorb -= took; injuryLeft -= took;
    log(st, `${t.id}'s ${x.name} absorbs ${took}${x.absorb > 0 ? ` (${x.absorb} left)` : ` and is gone`}`);
    if (!(x.absorb > 0)) { t.conditions = conditions(t).filter(y => y !== x); syncFormAttacks(t); }
  }
  t.hp -= injuryLeft;
  t.lastHitBy = a && a !== t ? a.id : '';
  const math = (dice.length ? `${dice.join(' + ')}${add ? ` ${add > 0 ? '+' : '-'} ${Math.abs(add)}` : ''} = ${full}` : `${full}`) + (half ? ` (saved: half) = ${halved}` : '') + (factor !== 1 ? ` × ${Math.round(factor * 100) / 100} = ${total}` : '');
  const critTxt = (critEffect === 'double' ? ' (critical: dice doubled)' : critEffect === 'max' ? ' (critical: maximum damage)' : '') + (cm !== 1 ? ` (critical ${String(type || '').toLowerCase()} at the ${loc.name}: ×${cm})` : '');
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
  stageOrDefer(st, a, t, w, total, injuryLeft, hit);
  // drain (Siphon life-force): the user gains a resource from the injury it did
  if (a && injuryLeft > 0 && w.hb?.drain) for (const [name, f] of Object.entries(w.hb.drain)) {
    const P = pool(a, name);
    // drained health is healing: none for one that no healing reaches
    if (healBlocked(a) && P?.hp) continue;
    const d = Math.round(evalFormula(f, { ...formulaVars(a), INJURY: injuryLeft }) ?? 0);
    if (!P || !d) continue;
    const was = P.cur;
    P.set(P.max > 0 ? Math.min(P.max, P.cur + d) : P.cur + d);
    if (P.cur !== was) { log(st, `${a.id} drains ${Math.abs(P.cur - was)} ${P.name} from ${t === a ? 'itself' : t.id}`); fatigueCheck(st, a); }
  }
  return { injury: injuryLeft, loc };
}

/** One part of a hit of several: what it did adds up, and 'damaged' runs once for the hit (applyDamage); else now. */
function stageOrDefer(st, a, t, w, damage, injury, hit) {
  if (!hit) { damagedStage(st, a, t, w, damage, injury); return; }
  hit.damage = (hit.damage || 0) + (Number(damage) || 0);
  hit.injury = (hit.injury || 0) + (Number(injury) || 0);
  hit.landed = true;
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
  // latched immunities (gainWhen / while) see the Health it had, then the one it has
  updateLatches(t, { ...formulaVars(t), HP: Number(before) });
  updateLatches(t, formulaVars(t));
  // it lost Health in this fight ({HARMED}: Mail order bride! wants a getaway without a scratch)
  if (Number(t.hp) < Number(before)) t.harmed = true;
  if (t.status !== 'ok') releaseHolds(st, t);
  for (const r of st.reactions) {
    if (r.actor === t.id && r.trigger === 'if_hp_below' && !r.fired && before >= r.value && t.hp < r.value) {
      enqueueNow(st, [{ t: 'reaction', reaction: r }]);
    }
  }
  hitHpRolls(st, t, before); // low-HP rolls made when hurt (and failures from being hit while down)
  if (t.status === 'dead') { releaseHolds(st, t); return; }
  // lifeLocations (a hydra's heads): HP can't take it down while one is left; with none left it dies
  const life = lifeLeft(st, t);
  if (life !== null && ['ok', 'down'].includes(t.status)) {
    if (life > 0) { const floor = downThreshold(st.rules, t) + 1; if (t.hp < floor) t.hp = floor; return; }
    const was = t.status;
    t.status = 'dead';
    log(st, `${t.id} is dead (no ${t.homebrew.lifeLocations} left)`);
    if (was === 'ok') fireAllyDown(st, t);
    killCorpse(st, t);
    runTriggers(st, 'down', { subject: t, other: downedBy(st, t), vars: { HP: t.hp, DEAD: 1 } });
    return;
  }
  const dies = deathThreshold(st.rules, t);
  if (dies !== null && t.hp <= dies && ['ok', 'down', 'bound', 'surrendered'].includes(t.status)) {
    const was = t.status;
    t.status = 'dead';
    log(st, `${t.id} is dead (HP ${t.hp}, dies at ${dies} or less)`);
    if (was === 'ok') fireAllyDown(st, t);
    killCorpse(st, t);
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
  // a standing order is no free action: it is the step itself, paid from what the actor has left of its own turn
  execStep(st, { actor: r.actor, action: r.action, target: task.target || r.target || null, weapon: r.arg || null }, 'planned');
}

/** Clear fired flags at the start of a turn. */
export function rearmReactions(st) {
  for (const r of st.reactions) r.fired = false;
}


/** What a combatant's blocks come from, for the log ("War god's curse"). */
const blockSource = (c) => (c.homebrew?.list || []).find(x => /block|curse|bound|pacif/i.test(x.name))?.from || 'effects';

/** The best ready melee weapon `c` has in hand (not an ability, not a natural attack), or null. */
function meleeWeaponInHand(st, c) {
  return (c.weapons || []).filter(x => !x.ability && !x.ranged && !x.natural && isReady(st.rules, c, x)).sort((a, b) => b.skill - a.skill)[0] || null;
}

/**
 * Ability `w` used as a strike with weapon `mw` (withWeapon): the weapon's skill, damage, reach and effects, with the
 * ability's name, cost and its own effects (lists add up). A melee attack the target can defend against.
 */
export function weaponAbility(w, mw) {
  const hb = { ...(mw.hb || {}) };
  for (const [k, v] of Object.entries(w.hb || {})) {
    if (k === 'withWeapon') continue;
    hb[k] = ['push', 'condition', 'ends', 'deals'].includes(k) && Array.isArray(hb[k]) ? [...hb[k], ...v] : v;
  }
  return {
    ...mw, name: `${w.name} (${mw.name})`, cost: w.cost, resource: w.resource, uses: [...(mw.uses || [])], hb,
    keywords: [...new Set([...(mw.keywords || []), ...(w.keywords || [])])], ability: undefined, viaAbility: w.name,
    perTurn: w.perTurn, perFight: w.perFight, skillName: mw.skillName,
  };
}

const useKeyOf = (w) => norm(w.viaAbility || w.name);
/** Why `w` can't be used again now (its perTurn / perFight uses are spent), or ''. */
function limitHit(c, w, st = {}) {
  const k = useKeyOf(w);
  const T = Number(w.hb?.perTurn ?? w.perTurn) || 0, F = Number(w.hb?.perFight ?? w.perFight) || 0;
  if (T && (Number(c.usesTurn?.[k]) || 0) >= T) return `already used ${T === 1 ? 'once' : `${T} times`} this turn`;
  if (F && (Number(c.usesFight?.[k]) || 0) >= F) return `already used ${F === 1 ? 'once' : `${F} times`} this fight`;
  const R = Number(w.hb?.perRound) || 0;
  if (R && c.usesRound?.round === st.round && (Number(c.usesRound[k]) || 0) >= R) return `already used ${R === 1 ? 'once' : `${R} times`} this round`;
  return '';
}
function countUse(c, w, st = {}) {
  const k = useKeyOf(w);
  c.usesTurn = { ...(c.usesTurn || {}), [k]: (Number(c.usesTurn?.[k]) || 0) + 1 };
  c.usesFight = { ...(c.usesFight || {}), [k]: (Number(c.usesFight?.[k]) || 0) + 1 };
  // uses a round (attack field perRound): counted again from the next round
  if (w.hb?.perRound) { const R = c.usesRound?.round === st.round ? c.usesRound : { round: st.round }; c.usesRound = { ...R, [k]: (Number(R[k]) || 0) + 1 }; }
}

/** Conditions on `c` with `uses` whose `only` matches `w`: one use counted; used up, they end. */
function useConditions(st, c, w) {
  const keep = [];
  for (const x of conditions(c)) {
    const counts = x.countOnly?.length ? onlyMatches(x.countOnly, w) : onlyMatches(x.only, w) && notExcepted(x, w);
    if (!(Number(x.usesLeft) > 0) || !counts) { keep.push(x); continue; }
    x.usesLeft -= 1;
    if (x.usesLeft > 0) keep.push(x); else log(st, `${c.id}'s ${x.name} is used up`);
  }
  c.conditions = keep;
}

/** A backfire roll for `c` using `w` (macro backfire: percent): the effect's name when it backfires, else ''. */
function backfires(c, w) {
  for (const x of c.homebrew?.backfires || []) {
    if (!scopeMatches(x, w) || !(x.chance > 0)) continue;
    if (rollDie(100) <= x.chance) return x.from;
  }
  return '';
}

/** Does `a`'s `w` spare `t` (macro spareAllies, `t` on its side or itself, `w` harmful)?
 *  Harmful: aimed at an enemy, or it deals damage (a blast centred on the user is aimed 'self' yet still hurts). */
export function spareOwn(a, t, w) {
  const list = a?.homebrew?.spareAllies || [];
  if (!list.length || !t || t.side !== a.side || w?.hb?.unsparing || (helpfulOf(w) && fxOf(w) !== 'damage')) return false;
  return list.some(k => k === '*' || attackKeywords(w).includes(` ${k} `));
}

/**
 * Does `t` agree to `a` using `w` (consent) on it? Its reaction table first (if_asked_consent: agree / refuse), then
 * other extensions (hook "consent": true / false, e.g. NPC Book Relationships' disposition), then the one who controls
 * it is asked (the player, or the LLM for its characters). Nobody to ask: it refuses.
 */
function consents(st, a, t, w) {
  const row = (st.reactions || []).find(r => r.actor === t.id && r.trigger === 'if_asked_consent' && !r.off);
  if (row) { const yes = row.action === 'agree'; log(st, `${t.id} ${yes ? 'agrees' : 'refuses'} (its reaction table)`); return yes; }
  const said = collect('consent', st, a, t, w).find(x => typeof x === 'boolean' || (x && typeof x === 'object' && typeof x.yes === 'boolean'));
  if (said !== undefined) { const yes = typeof said === 'boolean' ? said : said.yes; log(st, `${t.id} ${yes ? 'agrees' : 'refuses'}${said?.why ? ` (${said.why})` : ''}`); return yes; }
  if (!st._choice) { log(st, `${t.id} isn't asked (no one to answer for it): it refuses`); return false; }
  const yes = askConsent(st, a, t, w);
  log(st, `${t.id} ${yes ? 'agrees' : 'refuses'}`);
  return yes;
}

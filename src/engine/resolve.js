/**
 * The rules engine. Everything mutates the combat state and writes lines to st.turnLog.
 * Work is a queue of tasks so an attack on a user-controlled combatant can pause for the
 * user's defense choice (st.pending) and resume afterwards.
 */
import { DEFENSES } from '../core/constants.js';
import { signed } from '../core/text.js';
import { rollDice, sum } from './dice.js';
import { check, describeRoll, packOf, statMod } from './system.js';
import { byId, log, active, helpless, sideOut, deathThreshold, downThreshold } from './state.js';
import { dist, opponents, nearestOpponent, moveToward, moveAway, inReach, clampYards } from './geometry.js';
import { effectOf, findWeapon, findSkill, pickWeapon, pickAbility, findDefense, bestDefense, reachText, fpCost, canAfford } from './lookup.js';
import { fxOf, aimOf, defendable, isStunned, condMod, effDr, effMove, resists, applyEffect, rearm, attrValue } from './effects.js';

// ── queue ──────────────────────────────────────────────────────────────

export function enqueue(st, task) { st.queue.push(task); }
function enqueueNow(st, tasks) { st.queue.unshift(...tasks); }

/** Run queued tasks until the queue is empty, a defense is needed, or the fight is over. */
export function runQueue(st) {
    while (st.queue.length && !st.pending && st.phase !== 'over') {
        const task = st.queue.shift();
        if (task.t === 'step') execStep(st, task.step, task.source || 'plan');
        else if (task.t === 'reaction') execReaction(st, task);
        checkOver(st);
    }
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
    const eff = effectOf(st.rules, step.action);
    if (!eff) { log(st, `${actor.id}: unknown action "${step.action}" · step skipped`); return; }
    const target = step.target ? byId(st, step.target) : nearestOpponent(st, actor);

    switch (eff.effect) {
        case 'attack': case 'ability': {
            let w;
            if (eff.skill) {
                const sk = findSkill(actor, eff.skill);
                if (!sk) { log(st, `${actor.id}: no "${eff.skill}" skill on sheet · step skipped`); return; }
                w = { name: step.action, skill: sk.value, ranged: false, reach: 1, range: null, damage: null };
            } else if (step.weapon) {
                w = findWeapon(actor, step.weapon);
            } else {
                w = eff.effect === 'ability' ? pickAbility(st, actor, target) : pickWeapon(actor, target);
            }
            if (!w) { log(st, `${actor.id}: no ${eff.effect === 'ability' ? 'ability' : 'weapon'} "${step.weapon || '?'}" on sheet · step skipped`); return; }
            const t = w.ability ? abilityTarget(st, actor, w, step.target) : target;
            const finishing = source === 'player' && t && !w.ability && helpless(t); // a blow on a helpless foe: no roll, no defense
            if (!t || (!w.ability && !active(t) && !finishing)) { log(st, `${actor.id} ${w.name}: no valid target${step.target ? ` (${step.target})` : ''} · step skipped`); return; }
            if (t !== actor && !inReach(actor, w, t)) { log(st, `${actor.id} ${w.name}: out of reach (${reachText(actor, w, t)}) · step skipped`); return; }
            if (!canAfford(actor, w)) { log(st, `${actor.id} ${w.name}: not enough FP (needs ${fpCost(w)}, has ${actor.fp}) · step skipped`); return; }
            spendFp(st, actor, w);
            if (finishing) {
                log(st, `${actor.id} ${w.name} → ${t.id} (${t.status}, helpless): no roll, no defense`);
                applyDamage(st, actor, t, w);
                return;
            }
            if (w.ability && (!defendable(w) || t.side === actor.side)) directAbility(st, actor, t, w, step.mod);
            else attack(st, actor, t, w, step.mod);
            return;
        }
        case 'ready': {
            const got = rearm(actor, step.weapon);
            log(st, got ? `${actor.id} picks up ${got}` : `${actor.id} readies${step.weapon ? ` ${step.weapon}` : ''}`);
            return;
        }
        case 'skill': {
            const sk = findSkill(actor, eff.skill || step.weapon);
            if (!sk) { log(st, `${actor.id}: no "${eff.skill || step.weapon}" skill on sheet · step skipped`); return; }
            const r = check(st, sk.value + condMod(actor, 'skill') + (Number(step.mod) || 0));
            log(st, `${actor.id} ${step.action} (${sk.name}): ${describeRoll(r)}`);
            return;
        }
        case 'move_toward': {
            if (!target) { log(st, `${actor.id} moves: nobody to move toward · step skipped`); return; }
            const before = dist(actor, target);
            const moved = moveToward(actor, target, clampYards(step.yards, effMove(actor)));
            log(st, `${actor.id} moves ${moved} yd toward ${target.id} · ${before} → ${dist(actor, target)} yd`);
            if (source === 'player') fireApproach(st, actor);
            return;
        }
        case 'move_away': {
            const from = target || nearestOpponent(st, actor);
            const threatened = threats(st, actor);
            const before = from ? dist(actor, from) : null;
            const moved = moveAway(actor, from, clampYards(step.yards, effMove(actor)));
            log(st, `${actor.id} moves ${moved} yd away${from ? ` from ${from.id} · ${before} → ${dist(actor, from)} yd` : ''}`);
            if (source === 'player') fireRetreat(st, actor, threatened);
            return;
        }
        case 'aim':
            actor.aimed = true;
            log(st, `${actor.id} aims${aimBonus(st) ? ` (+${aimBonus(st)} on next attack)` : ''}`);
            return;
        case 'flee': {
            const from = nearestOpponent(st, actor);
            moveAway(actor, from, effMove(actor));
            const near = nearestOpponent(st, actor);
            if (!near || dist(actor, near) >= st.rules.escapeDistance) {
                actor.status = 'fled';
                log(st, `${actor.id} flees and escapes`);
                fireAllyDown(st, actor);
            } else {
                log(st, `${actor.id} flees ${effMove(actor)} yd · ${dist(actor, near)} yd from ${near.id}`);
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
 * Who an ability lands on. enemy: the named opponent, else the nearest. self: the user.
 * ally: the named ally (a downed one only for healing), else the most hurt ally for heal / fp, else the user.
 * any: whoever is named, else as ally for helpful effects and as enemy for the rest.
 */
export function abilityTarget(st, actor, w, targetId) {
    const aim = aimOf(w);
    const fx = fxOf(w);
    const helpful = ['heal', 'fp', 'buff'].includes(fx);
    const named = targetId ? byId(st, targetId) : null;
    const usable = (c) => c && (active(c) || (fx === 'heal' && c.status === 'down'));
    if (aim === 'self') return actor;
    if (named) {
        if (!usable(named)) return null;
        if (aim === 'enemy' && named.side === actor.side) return null;
        if (aim === 'ally' && named.side !== actor.side) return null;
        return named;
    }
    if (aim === 'ally' || (aim === 'any' && helpful)) {
        if (fx === 'heal' || fx === 'fp') {
            const key = fx === 'heal' ? ['hp', 'maxHp'] : ['fp', 'maxFp'];
            const side = st.combatants.filter(c => c.side === actor.side && usable(c) && c[key[1]] > 0);
            const hurt = side.filter(c => c[key[0]] < c[key[1]]).sort((a, b) => a[key[0]] / a[key[1]] - b[key[0]] / b[key[1]]);
            return hurt[0] || actor;
        }
        return actor;
    }
    return nearestOpponent(st, actor);
}

/** An ability the target can't defend against (or used on an ally): skill roll, then resistance, then the effect. */
function directAbility(st, a, t, w, mod) {
    const bonus = condMod(a, t.side === a.side ? 'skill' : 'attack') + (Number(mod) || 0);
    const r = check(st, w.skill + bonus);
    log(st, `${a.id} ${w.name} → ${t.id === a.id ? 'self' : t.id}${bonus ? ` (${signed(bonus)})` : ''}: ${describeRoll(r)}`);
    if (!r.success) return;
    applyHit(st, a, t, w, r.margin, r.crit);
}

/** A hit landed (no defense or failed defense): resistance, then damage or the ability's effect. */
function applyHit(st, a, t, w, margin = 0, crit = null) {
    if (w.ability && resists(st, a, t, w, margin)) return;
    if (fxOf(w) === 'damage') { applyDamage(st, a, t, w, { crit }); return; }
    applyEffect(st, a, t, w, { revive: (c) => revive(st, c) });
}

/** Healed above the "down" threshold → back in the fight. */
function revive(st, c) {
    if (c.status === 'down' && c.hp > downThreshold(st.rules, c)) {
        c.status = 'ok';
        log(st, `${c.id} is back on their feet`);
    }
}

/** Pay an ability's FP cost (only for combatants whose FP is tracked). */
function spendFp(st, actor, w) {
    const cost = fpCost(w);
    if (!cost || !(Number(actor.maxFp) > 0)) return;
    actor.fp = (Number(actor.fp) || 0) - cost;
    log(st, `${actor.id} spends ${cost} FP on ${w.name} · FP ${actor.fp}/${actor.maxFp}`);
}

/** Opponents that could hit `c` in melee right now (used for retreat reactions). */
function threats(st, c) {
    return opponents(st, c).filter(o => o.weapons.some(w => !w.ranged && inReach(o, w, c))).map(o => o.id);
}

// ── attack, defense, damage ────────────────────────────────────────────

/** Bonus for aiming: the pack's, else the Combat rules'. */
export const aimBonus = (st) => (packOf(st).aim ?? st.rules.aimBonus) || 0;
/** Retreat bonus (only in packs where the defender rolls and may step back). */
export const retreatBonus = (st) => (packOf(st).defense.model === 'active' && packOf(st).defense.retreat ? Number(st.rules.retreatBonus) || 0 : 0);

/**
 * The fixed number an attack must reach in packs with a passive defense (armor class):
 * the sheet's own value, else the pack's base + the defense stat's modifier (+ armor, when armor adds to it).
 */
export function defenseNumber(st, t) {
    const p = packOf(st);
    let v;
    if (Number.isFinite(Number(t.ac)) && t.ac !== null && t.ac !== '') v = Number(t.ac);
    else {
        v = p.defense.passiveBase + (p.defense.passiveStat ? statMod(st, attrValue(t, p.defense.passiveStat)) : 0);
        if (p.armor === 'class') v += effDr(t);
    }
    return v + condMod(t, 'defense');
}

export function attack(st, a, t, w, mod) {
    const p = packOf(st);
    const bonus = (a.aimed ? aimBonus(st) : 0) + condMod(a, 'attack') + (Number(mod) || 0);
    a.aimed = false;
    if (p.defense.model === 'passive') {
        // no defense roll: the attack must reach the target's armor class
        const r = check(st, w.skill + bonus, { dc: defenseNumber(st, t), vs: p.defense.passiveName });
        log(st, `${a.id} ${w.name} → ${t.id}${bonus ? ` (${signed(bonus)})` : ''}: ${describeRoll(r)}`);
        if (!r.success) return;
        if (r.crit === 'success') log(st, `Critical hit on ${t.id}`);
        passiveReaction(st, t, a);
        applyHit(st, a, t, w, r.margin, r.crit);
        return;
    }
    const r = check(st, w.skill + bonus);
    log(st, `${a.id} ${w.name} → ${t.id}${bonus ? ` (${signed(bonus)})` : ''}: ${describeRoll(r)}`);
    if (!r.success) return;
    if (r.crit === 'success' && p.crit.effect === 'nodefense') {
        log(st, `Critical hit: ${t.id} can't defend`);
        passiveReaction(st, t, a);
        applyHit(st, a, t, w, r.margin, r.crit);
        return;
    }
    st.pending = { type: 'defend', attacker: a.id, target: t.id, weapon: { ...w }, margin: r.margin, crit: r.crit };
    if (t.controller === 'user') return; // the UI asks the user, then calls finishDefense

    const plan = plannedDefense(st, t, a);
    finishDefense(st, plan.defense, { note: plan.note });
}

/** No defense roll is possible: a planned non-defense reaction to being attacked (counterattack…) still happens. */
function passiveReaction(st, t, a) {
    const r = st.reactions.find(x => x.actor === t.id && x.trigger === 'if_attacked' && !x.fired && (!x.target || x.target === a.id));
    if (!r || DEFENSES.includes(r.action)) return;
    enqueueNow(st, [{ t: 'reaction', reaction: r, target: a.id }]);
}

/** Defense chosen by the defender's pre-planned reaction, or a fallback. */
function plannedDefense(st, t, a) {
    const r = st.reactions.find(x => x.actor === t.id && x.trigger === 'if_attacked' && !x.fired && (!x.target || x.target === a.id));
    if (r) {
        if (DEFENSES.includes(r.action)) r.fired = true; // other reactions are marked when they run
        if (r.action === 'none') return { defense: null, note: 'pre-planned: no defense' };
        if (DEFENSES.includes(r.action)) {
            const d = findDefense(t, r.action, r.arg);
            if (d) return { defense: d.name, note: 'pre-planned' };
        } else {
            // a non-defense reaction (e.g. counterattack) happens after this attack resolves
            enqueueNow(st, [{ t: 'reaction', reaction: r, target: a.id }]);
        }
    }
    const d = bestDefense(t);
    return { defense: d ? d.name : null, note: d ? 'fallback: no planned defense' : 'no defense on sheet' };
}

/**
 * Resolve the pending attack with the given defense (by name) or none.
 * opts: { mod, retreat, note }
 */
export function finishDefense(st, defenseName, opts = {}) {
    const p = st.pending;
    if (!p) return;
    st.pending = null;
    const a = byId(st, p.attacker);
    const t = byId(st, p.target);
    const note = opts.note ? ` [${opts.note}]` : '';
    const d = defenseName ? t.defenses.find(x => x.name === defenseName) : null;
    if (d) {
        const value = d.value + condMod(t, 'defense') + (opts.retreat ? retreatBonus(st) : 0) + (Number(opts.mod) || 0);
        const r = check(st, value);
        log(st, `${t.id} ${d.name}${opts.retreat ? ' + retreat' : ''}${note}: ${describeRoll(r)}`);
        if (r.success) return;
    } else {
        log(st, `${t.id}: no defense${note}`);
    }
    applyHit(st, a, t, p.weapon, p.margin || 0, p.crit || null);
}

/**
 * Roll damage for a hit. The pack decides whether armor soaks damage, whether wound multipliers apply,
 * which stat adds its modifier, and what a critical hit does (double dice / max dice).
 */
export function applyDamage(st, a, t, w, { crit = null } = {}) {
    if (!w.damage) { log(st, `${a.id} ${w.name} hits ${t.id} · no damage linked on the sheet, adjust HP by hand if needed`); return; }
    const p = packOf(st);
    const { n, type } = w.damage;
    const sides = Number(w.damage.sides) || 6;
    const mult = p.damage.multipliers ? (Number(w.damage.mult) || 1) : 1;
    const role = w.ability || w.improvised ? '' : (w.ranged ? p.damage.bonus.ranged : p.damage.bonus.melee);
    const statBonus = role ? statMod(st, attrValue(a, role)) : 0;
    const add = (Number(w.damage.add) || 0) + statBonus;
    const critEffect = crit === 'success' ? p.crit.effect : 'none';
    const count = critEffect === 'double' ? n * 2 : n;
    const dice = critEffect === 'max' ? Array(n).fill(sides) : rollDice(count, sides);
    const total = Math.max(st.rules.minDamage, sum(dice) + add);
    const soak = p.armor === 'reduce';
    const dr = soak ? effDr(t) : 0;
    const pen = Math.max(0, total - dr);
    const injury = pen > 0 ? Math.max(1, Math.floor(pen * mult)) : 0;
    const before = t.hp;
    t.hp -= injury;
    const math = `${dice.join(' + ')}${add ? ` ${add > 0 ? '+' : '-'} ${Math.abs(add)}` : ''} = ${total}`;
    const critTxt = critEffect === 'double' ? ' (critical: dice doubled)' : critEffect === 'max' ? ' (critical: maximum damage)' : '';
    const after = soak ? ` − DR ${dr} = ${pen}${mult !== 1 && pen > 0 ? ` × ${mult}` : ''} → ${injury} injury` : `${mult !== 1 && pen > 0 ? ` × ${mult}` : ''} → ${injury} damage`;
    log(st, `Damage ${count}d${sides}${signed(add)}${type ? ` ${type}` : ''}${critTxt}: ${math}${after} · ${t.id} HP ${t.hp}/${t.maxHp}`);
    afterHpChange(st, t, before);
}

/** HP threshold reactions and going down. Also used when the user edits HP by hand. */
export function afterHpChange(st, t, before) {
    for (const r of st.reactions) {
        if (r.actor === t.id && r.trigger === 'if_hp_below' && !r.fired && before >= r.value && t.hp < r.value) {
            enqueueNow(st, [{ t: 'reaction', reaction: r }]);
        }
    }
    const dies = deathThreshold(st.rules, t);
    if (dies !== null && t.hp <= dies && ['ok', 'down', 'bound', 'surrendered'].includes(t.status)) {
        const was = t.status;
        t.status = 'dead';
        log(st, `${t.id} is dead (HP ${t.hp}, dies at ${dies} or less)`);
        if (was === 'ok') fireAllyDown(st, t);
    } else if (t.status === 'ok' && t.hp <= downThreshold(st.rules, t)) {
        t.status = 'down';
        log(st, `${t.id} is down (unconscious${dies !== null ? `; dies at ${dies} HP` : ''})`);
        fireAllyDown(st, t);
    }
}

// ── reactions ──────────────────────────────────────────────────────────

function fireAllyDown(st, fallen) {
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
    if (DEFENSES.includes(r.action)) return; // defenses are used inside attack()
    log(st, `${r.actor} reacts (pre-planned, ${r.trigger.replace('if_', 'if ')}): ${r.action}${r.arg ? ` ${r.arg}` : ''}`);
    execStep(st, { actor: r.actor, action: r.action, target: task.target || r.target || null, weapon: r.arg || null }, 'reaction');
}

/** Clear fired flags at the start of a turn. */
export function rearmReactions(st) {
    for (const r of st.reactions) r.fired = false;
}


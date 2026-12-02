/**
 * Check a parsed LLM reply against the sheets before anything runs.
 * Adds `flags` to each step: [{ level: 'error'|'warn', msg, fix?: { field, value, label } }].
 * Errors block "Run plan"; warnings don't. Movement is simulated so reach checks see earlier moves.
 */
import { dist, nearestOpponent, moveToward, moveAway, inReach, clampYards, spotOf, spotInReach } from './geometry.js';
import { effectOf, findWeapon, pickWeapon, pickAbility, canAfford, costsOf, shortOf, pool } from './lookup.js';
import { stepCost, readCost, pay, leftText, noneLeftText, resetUse } from './economy.js';
import { isStunned, effMove } from './effects.js';
import { findPosture, postureCost, postureChoices, costText } from './posture.js';
import { abilityTarget } from './resolve.js';
import { phaseBlock } from './homebrew.js';
import { fxOf } from './effects.js';
import { chargesOf } from './multi.js';

export function validateReview(st, review) {
  const sim = st.combatants.map(c => ({ ...c, usedBy: { ...(c.usedBy || {}) }, pools: (c.pools || []).map(p => ({ ...p })) }));
  // the plan runs at the start of the LLM side's turn: its combatants start with nothing used (what runPlan does)
  for (const c of sim) if (c.controller === 'llm') resetUse(st.rules, c, Number(c.owed) || 0);
  const get = (id) => sim.find(c => c.id === id);
  const isLlm = (c) => c && c.controller === 'llm';
  const spend = (a, w) => { for (const x of costsOf(w)) { const p = pool(a, x.resource); if (p.max > 0) p.set(p.cur - x.cost); } };
  const short = (a, w) => { const sh = shortOf(a, w); return `${a.id} has ${sh.pool.cur} ${sh.pool.name}, ${w.name} needs ${sh.need}, so it will be skipped`; };

  for (const s of review.steps) {
    s.flags = [];
    if (s.off) continue;
    if (review.next !== 'enemy') { s.flags.push({ level: 'warn', msg: "It's the player's turn next, so this step won't run" }); continue; }
    const a = get(s.actor);
    if (!a) { s.flags.push({ level: 'error', msg: s.actor ? `No combatant "${s.actor}"` : 'Which combatant?' }); continue; }
    if (!isLlm(a)) { s.flags.push({ level: 'error', msg: `${a.id} isn't controlled by the LLM` }); continue; }
    if (a.status !== 'ok') { s.flags.push({ level: 'error', msg: `${a.id} is ${a.status}` }); continue; }
    if (Array.isArray(st.turnIds) && !st.turnIds.includes(a.id)) { s.flags.push({ level: 'error', msg: `It isn't ${a.id}'s turn (acting now: ${st.turnIds.join(', ') || 'nobody'})` }); continue; }
    const eff = effectOf(st.rules, s.action);
    if (!eff) { s.flags.push({ level: 'error', msg: `Unknown action "${s.action}"` }); continue; }

    let t = s.target ? get(s.target) : null;
    if (s.target && !t) { s.flags.push({ level: 'error', msg: `No combatant "${s.target}"` }); continue; }

    const isUse = ['attack', 'ability'].includes(eff.effect) && !eff.skill;
    const named = isUse && s.weapon ? findWeapon(a, s.weapon) : null;
    const ab = named?.ability ? named : (isUse && !s.weapon && eff.effect === 'ability' ? pickAbility({ combatants: sim }, a, t) : null);
    const wForCost = named || ab || (isUse && !s.weapon && eff.effect === 'attack' ? pickWeapon(a, t) : null);

    // what it costs (rules.economy), paid on the copy so later steps see what is left
    if (eff.effect !== 'posture') {
      const cost = stepCost(st.rules, eff, a, wForCost);
      if (!readCost(st.rules, cost).free && !pay(st.rules, a, cost, { enforce: true }).ok) s.flags.push({ level: 'warn', msg: `${a.id} has ${noneLeftText(st.rules, a, cost)}, so this step will be skipped` });
    }

    if (isStunned(a)) s.flags.push({ level: 'warn', msg: `${a.id} is stunned, so this step will be skipped` });
    // changing posture (rules.postures): the cost from the posture it will be in by then
    if (eff.effect === 'posture') {
      const p = findPosture(st.rules, s.posture || eff.posture || s.weapon);
      if (!p) { s.flags.push({ level: 'error', msg: `Which posture? (${postureChoices(st.rules, a).map(x => x.name).join(', ') || 'none'})` }); continue; }
      if (!s.posture && !eff.posture) s.posture = p.name;
      const from = a.posture?.name || '';
      const cost = postureCost(st.rules, from, p.name);
      if (from === p.name) s.flags.push({ level: 'warn', msg: `${a.id} is already ${p.name}` });
      else if (cost === 'never') s.flags.push({ level: 'warn', msg: `The rules don't allow going from ${from || '?'} to ${p.name}, so it will be skipped` });
      else if (!pay(st.rules, a, cost, { enforce: true }).ok) s.flags.push({ level: 'warn', msg: `Going ${p.name} costs ${costText(cost, st.rules)} and ${a.id} has ${leftText(st.rules, a)} left, so it will be skipped` });
      else a.posture = { ...p };
      continue;
    }

    // abilities (named, or picked for "cast") choose their own target: allies for heal / buff, self…
    if (ab?.ability) {
      const tt = abilityTarget({ combatants: sim, rules: st.rules }, a, ab, s.target);
      if (!tt) { s.flags.push({ level: 'error', msg: `${ab.name} can't be used on ${s.target || 'anyone here'}` }); continue; }
      if (!s.weapon) { s.weapon = ab.name; s.flags.push({ level: 'warn', msg: `Ability assumed: ${ab.name}` }); }
      if (!s.target && tt !== a) { s.target = tt.id; s.flags.push({ level: 'warn', msg: `Target assumed: ${tt.id}` }); }
      const spot = spotOf(ab, s);
      if (spot !== null && !spotInReach(ab, spot)) s.flags.push({ level: 'warn', msg: `The spot is ${spot} yd away, out of range: it will fail, and the action is still spent` });
      if (spot === null && tt !== a && !inReach(a, ab, tt)) s.flags.push({ level: 'warn', msg: `Out of range when this runs (${dist(a, tt)} yd): it will fail, and the action is still spent` });
      // charges (multi.js): each named target must be someone it can be used on; more names than charges are dropped
      if (Array.isArray(s.targets) && s.targets.length) {
        const n = chargesOf(a, ab);
        const bad = s.targets.filter(id => !abilityTarget({ combatants: sim, rules: st.rules }, a, ab, id));
        if (bad.length) s.flags.push({ level: 'error', msg: `${ab.name} can't be used on ${bad.join(', ')}` });
        if (s.targets.length > n) s.flags.push({ level: 'warn', msg: `${ab.name} has ${n} charge${n === 1 ? '' : 's'}: only the first ${n === 1 ? 'target' : `${n} targets`} are used` });
      }
      if (tt !== a && phaseBlock(a, tt, ab) && (fxOf(ab) === 'damage' || tt.side !== a.side)) s.flags.push({ level: 'warn', msg: `${phaseBlock(a, tt, ab)}: ${ab.name} can't reach it, so this step will be skipped` });
      if (!canAfford(a, ab)) s.flags.push({ level: 'warn', msg: short(a, ab) });
      else spend(a, ab);
      continue;
    }

    if (!t && ['attack', 'ability', 'move_toward'].includes(eff.effect)) {
      t = nearestOpponent({ combatants: sim }, a);
      if (t) { s.target = t.id; s.flags.push({ level: 'warn', msg: `Target assumed: ${t.id} (nearest)` }); }
    }

    if (isUse && t && t.side === a.side && t.id !== a.id) {
      const foe = nearestOpponent({ combatants: sim }, a);
      s.flags.push({ level: 'error', msg: `${t.id} is on ${a.id}'s own side`, fix: foe ? { field: 'target', value: foe.id, label: `Target ${foe.id}` } : null });
      continue;
    }
    if (isUse && t) {
      const named = s.weapon ? findWeapon(a, s.weapon) : null;
      if (s.weapon && !named) {
        const alt = pickWeapon(a, t);
        s.flags.push({ level: 'error', msg: `${a.id} has no "${s.weapon}" on its sheet`, fix: alt ? { field: 'weapon', value: alt.name, label: `Use ${alt.name}` } : null });
        continue;
      }
      const w = named || pickWeapon(a, t);
      if (!w) { s.flags.push({ level: 'error', msg: `${a.id} has no weapons on its sheet` }); continue; }
      if (!s.weapon) { s.weapon = w.name; s.flags.push({ level: 'warn', msg: `Weapon assumed: ${w.name}` }); }
      if (!inReach(a, w, t)) s.flags.push({ level: 'warn', msg: `Out of range when this runs (${dist(a, t)} yd): it will fail, and the action is still spent` });
      const ph = phaseBlock(a, t, w);
      if (ph) s.flags.push({ level: 'warn', msg: `${ph}: ${w.name} can't reach it, so this step will be skipped` });
      if (!canAfford(a, w)) s.flags.push({ level: 'warn', msg: short(a, w) });
      else spend(a, w);
    }
    if (eff.effect === 'move_toward' && t) moveToward(a, t, clampYards(s.yards, effMove(a)));
    if (eff.effect === 'move_away' || eff.effect === 'flee') moveAway(a, t || nearestOpponent({ combatants: sim }, a), eff.effect === 'flee' ? effMove(a) : clampYards(s.yards, effMove(a)));
  }

  review.blocking = review.steps.some(x => !x.off && x.flags.some(f => f.level === 'error'));
  return review;
}

/**
 * Check a parsed LLM reply against the sheets before anything runs.
 * Adds `flags` to each step / reaction: [{ level: 'error'|'warn', msg, fix?: { field, value, label } }].
 * Errors block "Run plan"; warnings don't. Movement is simulated so reach checks see earlier moves.
 */
import { DEFENSES, TRIGGER_IDS } from '../core/constants.js';
import { packOf } from './system.js';
import { dist, nearestOpponent, moveToward, moveAway, inReach, clampYards } from './geometry.js';
import { effectOf, findWeapon, pickWeapon, pickAbility, findDefense, canAfford, costsOf, shortOf, pool } from './lookup.js';
import { stepCost, readCost, pay, leftText, noneLeftText, resetUse } from './economy.js';
import { isStunned, effMove } from './effects.js';
import { findPosture, postureCost, postureChoices, costText } from './posture.js';
import { abilityTarget } from './resolve.js';
import { phaseBlock } from './homebrew.js';
import { fxOf } from './effects.js';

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
        // what it costs (rules.economy), paid on the copy so later steps see what is left
        if (eff.effect !== 'posture') {
            const cost = stepCost(st.rules, eff);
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
        let t = s.target ? get(s.target) : null;
        if (s.target && !t) { s.flags.push({ level: 'error', msg: `No combatant "${s.target}"` }); continue; }

        // abilities (named, or picked for "cast") choose their own target: allies for heal / buff, self…
        const isUse = ['attack', 'ability'].includes(eff.effect) && !eff.skill;
        const named = isUse && s.weapon ? findWeapon(a, s.weapon) : null;
        const ab = named?.ability ? named : (isUse && !s.weapon && eff.effect === 'ability' ? pickAbility({ combatants: sim }, a, t) : null);
        if (ab?.ability) {
            const tt = abilityTarget({ combatants: sim, rules: st.rules }, a, ab, s.target);
            if (!tt) { s.flags.push({ level: 'error', msg: `${ab.name} can't be used on ${s.target || 'anyone here'}` }); continue; }
            if (!s.weapon) { s.weapon = ab.name; s.flags.push({ level: 'warn', msg: `Ability assumed: ${ab.name}` }); }
            if (!s.target && tt !== a) { s.target = tt.id; s.flags.push({ level: 'warn', msg: `Target assumed: ${tt.id}` }); }
            if (tt !== a && !inReach(a, ab, tt)) s.flags.push({ level: 'warn', msg: `Out of reach when this runs (${dist(a, tt)} yd), so it will be skipped` });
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
            if (!inReach(a, w, t)) s.flags.push({ level: 'warn', msg: `Out of reach when this runs (${dist(a, t)} yd), so it will be skipped` });
            const ph = phaseBlock(a, t, w);
            if (ph) s.flags.push({ level: 'warn', msg: `${ph}: ${w.name} can't reach it, so this step will be skipped` });
            if (!canAfford(a, w)) s.flags.push({ level: 'warn', msg: short(a, w) });
            else spend(a, w);
        }
        if (eff.effect === 'move_toward' && t) moveToward(a, t, clampYards(s.yards, effMove(a)));
        if (eff.effect === 'move_away' || eff.effect === 'flee') moveAway(a, t || nearestOpponent({ combatants: sim }, a), eff.effect === 'flee' ? effMove(a) : clampYards(s.yards, effMove(a)));
    }

    for (const r of review.reactions) {
        r.flags = [];
        const a = get(r.actor);
        // a reaction for a combatant the player controls: the player picks that defense, so it is set aside
        if (a && !isLlm(a)) {
            r.ownSide = true;
            r.off = true;
            r.flags.push({ level: 'warn', msg: `${a.name} is yours: you choose their defense when they're attacked, so this reaction is ignored. Pick one of the LLM's combatants to use it.` });
            continue;
        }
        if (r.ownSide) { r.ownSide = false; r.off = false; } // actor changed to an LLM combatant
        if (r.off) continue;
        if (!a) { r.flags.push({ level: 'error', msg: r.actor ? `No combatant "${r.actor}"` : 'Which combatant?' }); continue; }
        if (!isLlm(a)) { r.flags.push({ level: 'error', msg: `${a.id} isn't controlled by the LLM` }); continue; }
        if (!TRIGGER_IDS.includes(r.trigger)) { r.flags.push({ level: 'error', msg: `Unknown trigger "${r.trigger}"` }); continue; }
        if (r.trigger === 'if_hp_below' && !Number.isFinite(Number(r.value))) { r.flags.push({ level: 'error', msg: 'HP threshold missing' }); continue; }
        if (r.target && !get(r.target)) { r.flags.push({ level: 'error', msg: `No combatant "${r.target}"` }); continue; }
        if (DEFENSES.includes(r.action) && r.action !== 'none' && packOf(st).defense.model === 'passive') {
            r.flags.push({ level: 'warn', msg: `This game system has no defense rolls (attacks must reach ${packOf(st).defense.passiveName}), so "${r.action}" does nothing` });
        } else if (DEFENSES.includes(r.action)) {
            if (r.trigger !== 'if_attacked') r.flags.push({ level: 'warn', msg: 'Defenses only apply to "if attacked"' });
            else if (r.action !== 'none' && !findDefense(a, r.action, r.arg)) r.flags.push({ level: 'warn', msg: `${a.id} has no ${r.action} on its sheet, so its best defense is used` });
        } else if (!effectOf(st.rules, r.action)) {
            r.flags.push({ level: 'error', msg: `Unknown action "${r.action}"` });
        } else if (['attack', 'ability'].includes(effectOf(st.rules, r.action).effect) && r.arg && !findWeapon(a, r.arg)) {
            const alt = pickWeapon(a, null);
            r.flags.push({ level: 'error', msg: `${a.id} has no "${r.arg}" on its sheet`, fix: alt ? { field: 'arg', value: alt.name, label: `Use ${alt.name}` } : null });
        }
    }

    review.blocking = [...review.steps, ...review.reactions].some(x => !x.off && x.flags.some(f => f.level === 'error'));
    return review;
}

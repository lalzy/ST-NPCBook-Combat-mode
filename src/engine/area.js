/**
 * Area attacks, all from rule data (a macro's attack fields `area` and `frag` on the weapon or ability):
 *   area { radius, falloff, center: target|self, hits: all|enemies|others, defenses, defended: none|half, scatter }
 *   frag { damage, radius, skill, hits, defenses }   fragments: an attack on everyone in reach, each hit at its own random location
 * Positions are one line in yards (cinematic): everyone `d` yards from the center is hit as being `d` yards away,
 * with no front or back.
 */
import { evalFormula, formulaVars } from '../core/formula.js';
import { check, describeRoll, packOf, lastRollOf } from './system.js';
import { log, byId } from './state.js';
import { condMod, diceMod, resists, applyEffect, fxOf, helpfulOf } from './effects.js';
import { usableDefenses, bestDefense } from './lookup.js';
import { applyDamage, immune, rangeMod, aimBonusFor, defenseMod, hasDc, saveAbility, hitConditions, opposedRoll } from './resolve.js';
import { rollDie } from './dice.js';
import { levelOf } from './homebrew.js';
import { spotPos, spotOf } from './geometry.js';
import { signed } from '../core/text.js';


export const hasArea = (w) => !!(w?.hb?.area || w?.hb?.frag);

const num = (f, vars, d) => { const v = evalFormula(f, vars); return v === null ? d : v; };
const round1 = (n) => Math.round(n * 10) / 10;

/** Who is within `radius` yards of the center position, by the area's `hits` rule. */
function caught(st, a, pos, radius, hits) {
    return st.combatants.filter(c => ['ok', 'down'].includes(c.status) && Math.abs(c.pos - pos) <= radius)
        .filter(c => (hits === 'enemies' ? c.side !== a.side : hits === 'others' ? c !== a : true));
}

/** A victim may defend with one of the listed defenses (the best it can use): true when it made it. */
function areaDefense(st, c, names, w, att = null) {
    if (!names.length) return false;
    const ok = usableDefenses(st, c, w).filter(d => names.some(n => d.name.toLowerCase().includes(n)));
    const d = bestDefense(c, ok);
    if (!d) return false;
    // opposed packs: against the placement roll, when there was one
    const value = d.value + defenseMod(st, c, d, w);
    const dd = diceMod(c, 'defense', w);
    const r = att && packOf(st).defense.model === 'opposed' ? opposedRoll(st, value, att, { extra: dd }) : check(st, value, { extra: dd });
    log(st, `${c.id} ${d.name} against ${w.name}: ${describeRoll(r)}`);
    return r.success;
}

/** Use an area attack / ability `w` of `a`, aimed at `t` (or centred on `a`). */
export function areaAttack(st, a, t, w, step = {}) {
    const A = w.hb.area || null;
    const F = w.hb.frag || null;
    const vars = { ...formulaVars(a), N: Number(w.power) || 0, LEVEL: levelOf(a, w) };
    const selfCentred = A?.center === 'self';
    // aimed at a spot (an ability that can target anywhere): `spot` yards from the user, toward the target
    const spot = selfCentred ? null : spotOf(w, step);
    let center = spot !== null ? spotPos(st, a, step.target ? t : null, spot) : selfCentred || !t ? a.pos : t.pos;
    const atText = spot !== null ? `a spot ${spot} yd away` : selfCentred || !t ? 'around itself' : `${t.id}'s spot`;
    // the roll: at the spot (no defense), or the ability's own roll when it is centred on the user
    // an ability with a DC isn't rolled by its user (like a one-target one): everyone caught saves against the DC instead
    const dc = !!(w.ability && hasDc(w));
    let placed = null; // the margin of the placement roll ({MARGIN} for damage), when there is one
    let placedRoll = null;
    if (!(w.ability && (w.hits === 'auto' || dc))) {
        const bonus = (a.aimed ? aimBonusFor(st, a, w) : 0) + condMod(a, w.ability ? 'skill' : 'attack', w) + (Number(step.mod) || 0) + (spot !== null ? rangeMod(st, w, spot) : selfCentred || !t ? 0 : rangeMod(st, w, Math.abs(a.pos - t.pos)));
        a.aimed = false; a.aimTurns = 0;
        const r = check(st, w.skill + bonus, { extra: diceMod(a, w.ability ? 'skill' : 'attack', w, selfCentred ? null : t) });
        placed = r.margin;
        placedRoll = { total: r.total, margin: r.margin, success: r.success };
        a.lastRoll = lastRollOf(r);
        log(st, `${a.id} ${w.name} → ${atText}${bonus ? ` (${signed(bonus)})` : ''}: ${describeRoll(r)}`);
        if (!r.success) {
            const sc = A?.scatter || '';
            if (!sc) return;
            const yards = Math.max(0, Math.round(num(sc, { ...vars, MARGIN: -r.margin }, 0)));
            const dir = rollDie(2) === 1 ? -1 : 1;
            center = round1(center + dir * yards);
            log(st, `${w.name} goes wide: lands ${yards} yd ${dir < 0 ? 'short of' : 'past'} the spot`);
        }
    } else log(st, `${a.id} ${w.name}${selfCentred ? ' around itself' : spot !== null || t ? ` at ${atText}` : ''}`);
    const from = { pos: center, id: 'the blast' };
    if (A) {
        const radius = Math.max(0, num(A.radius, vars, 0));
        const list = caught(st, a, center, radius, A.hits);
        log(st, `${w.name}: ${radius} yd around ${round1(center)} · ${list.length ? list.map(c => `${c.id} (${round1(Math.abs(c.pos - center))} yd)`).join(', ') : 'nobody there'}`);
        for (const c of list) {
            if (!['ok', 'down'].includes(c.status)) continue;
            const yards = round1(Math.abs(c.pos - center));
            let factor = Math.max(0, num(A.falloff, { ...vars, YARDS: yards, RADIUS: radius }, 1));
            if (!(factor > 0)) { log(st, `${c.id} is too far from the center to be hurt`); continue; }
            if (A.defenses.length && c.status === 'ok' && areaDefense(st, c, A.defenses, w, placedRoll)) {
                if (A.defended !== 'half') continue;
                factor /= 2;
            }
            if (immune(st, a, c, w)) continue;
            if (dc && c !== a && !helpfulOf(w)) { saveAbility(st, a, c, { ...w, hitLoc: null }, { factor, from }); continue; }
            if (fxOf(w) === 'damage') { applyDamage(st, a, c, { ...w, hitLoc: null }, { factor, from, margin: placed }); hitConditions(st, a, c, w, placed || 0); }
            else if (!(w.ability && resists(st, a, c, w, 0))) { applyEffect(st, a, c, w); hitConditions(st, a, c, w, placed || 0); }
        }
    }
    if (F) fragments(st, a, w, F, center, vars, from);
}

/** Fragments: everyone within the fragment radius is attacked; each hit does the fragment damage at its own location. */
function fragments(st, a, w, F, center, vars, from) {
    const radius = Math.max(0, num(F.radius, vars, 0));
    const fw = { name: `${w.name} fragments`, skill: 0, ranged: true, damage: { n: F.damage.n, sides: F.damage.sides, add: F.damage.add, type: F.damage.type, mult: fragMult(a, w, F.damage.type) }, tags: `${w.tags || ''} fragments` };
    for (const c of caught(st, a, center, radius, 'all')) {
        if (!['ok', 'down'].includes(c.status)) continue;
        const yards = round1(Math.abs(c.pos - center));
        const skill = Math.round(num(F.skill, { ...vars, YARDS: yards, RADIUS: radius }, 0));
        const r = check(st, skill);
        log(st, `Fragments → ${c.id} (${yards} yd): ${describeRoll(r)}`);
        if (!r.success) continue;
        let hits = Math.max(1, Math.floor(num(F.hits, { ...vars, MARGIN: r.margin, YARDS: yards }, 1)));
        if (F.defenses.length && c.status === 'ok' && areaDefense(st, c, F.defenses, fw)) continue;
        if (hits > 1) log(st, `${hits} fragments hit ${c.id}`);
        for (; hits > 0 && ['ok', 'down'].includes(c.status); hits--) applyDamage(st, a, c, fw, { from, noPush: true });
    }
}

/** The usual multiplier for the fragments' damage type: from any of the user's weapons of that type, else 1. */
function fragMult(a, w, type) {
    const t = String(type || '').toLowerCase();
    if (w.damage && String(w.damage.type).toLowerCase() === t) return Number(w.damage.mult) || 1;
    const o = (a?.weapons || []).find(x => x.damage && String(x.damage.type).toLowerCase() === t);
    return o ? Number(o.damage.mult) || 1 : 1;
}

export { byId };

/**
 * Area attacks, all from rule data (a macro's attack fields `area` and `frag` on the weapon or ability):
 *   area { radius, falloff, center: target|self, hits: all|enemies|others|allies, defenses, defended: none|half, scatter,
 *          corpses: [corpse states]: the dead whose corpse is in one of them are caught too (only resurrect works on them) }
 *   frag { damage, radius, skill, hits, defenses }   fragments: an attack on everyone in reach, each hit at its own random location
 * When it has gone through everyone, the user's triggers of stage 'resolved' answer it ("in one go"): {KILLS} = how many
 * it killed, {KILLS_LIVING} = how many of them were living (not carrying an effect of rules.nonLiving), {CAUGHT}.
 * Positions are one line in yards (cinematic): everyone `d` yards from the center is hit as being `d` yards away,
 * with no front or back.
 */
import { evalFormula, formulaVars } from '../core/formula.js';
import { check, describeRoll, packOf, lastRollOf } from './system.js';
import { log, byId } from './state.js';
import { condMod, diceMod, resists, applyEffect, fxOf, helpfulOf, isFlying, passesSolid } from './effects.js';
import { usableDefenses, bestDefense } from './lookup.js';
import { applyDamage, stopsHit, rangeMod, aimBonusFor, defenseMod, hasDc, saveAbility, hitConditions, opposedRoll, damageParts, spareOwn, corpseOf, spellBaseTarget } from './resolve.js';
import { parseDamageText } from './homebrew.js';
import { levelOf } from './homebrew.js';
import { spotPos, spotOf, spotDistance, dist, distTo, posText, scatter, inWall, inCone } from './geometry.js';
import { signed } from '../core/text.js';
import { endSustained } from './sustain.js';
import { runTriggers } from './triggers.js';


export const hasArea = (w) => !!(w?.hb?.area || w?.hb?.frag);

const num = (f, vars, d) => { const v = evalFormula(f, vars); return v === null ? d : v; };
const round1 = (n) => Math.round(n * 10) / 10;

/** Who is within `radius` yards of the center position (or inside a wall / cone), by the area's `hits` rule. */
function caught(st, a, pos, radius, hits, w = null, inner = -1, wall = null, corpses = [], cone = null) {
    // inner: a hole in the middle (ground zero: the user's own spot) that isn't caught; a wall (wallLine) or cone: its shape instead
    // corpses: the dead whose corpse is in one of these states are caught too
    const there = (c) => ['ok', 'down'].includes(c.status) || (corpses.length && corpses.includes(corpseOf(st, c)));
    const isGround = !!(w?.hb?.ground || (w?.keywords || []).includes('ground'));
    const inShape = (c) => (wall ? inWall(c, pos, wall) : cone ? inCone(a, pos, cone, c) : distTo(c, pos) <= radius && distTo(c, pos) > inner);
    return st.combatants.filter(c => there(c) && inShape(c))
        .filter(c => !(isGround && passesSolid(c)))
        .filter(c => !(w && !w.ranged && c !== a && isFlying(c)))
        .filter(c => (hits === 'enemies' ? c.side !== a.side : hits === 'others' ? c !== a : hits === 'allies' ? c.side === a.side : true))
        // spareAllies (an effect of the user: Controlled chaos, a dragon's own breath): its own side isn't caught
        .filter(c => !w || !spareOwn(a, c, w));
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
    // aimed at a spot (an ability that can target anywhere): scalar yards toward target, or raw 2D position object
    const spot = selfCentred ? null : spotOf(w, step);
    const spotDist = spot !== null ? spotDistance(a, spot) : null;
    let center = spot !== null ? (typeof spot === 'object' ? structuredClone(spot) : spotPos(st, a, step.target ? t : null, spot)) : selfCentred || !t ? a.pos : t.pos;
    const atText = spot !== null ? (typeof spot === 'object' ? `spot ${posText(spot)}` : `a spot ${spot} yd away`) : selfCentred || !t ? 'around itself' : `${t.id}'s spot`;
    // the roll: at the spot (no defense), or the ability's own roll when it is centred on the user
    // an ability with a DC isn't rolled by its user (like a one-target one): everyone caught saves against the DC instead
    const dc = !!(w.ability && hasDc(w));
    let placed = null; // the margin of the placement roll ({MARGIN} for damage), when there is one
    let placedRoll = null;
    if (!(w.ability && (w.hits === 'auto' || dc))) {
        const bonus = (a.aimed ? aimBonusFor(st, a, w) : 0) + condMod(a, w.ability ? 'skill' : 'attack', w) + (Number(step.mod) || 0) + (spotDist !== null ? rangeMod(st, w, spotDist) : selfCentred || !t ? 0 : rangeMod(st, w, dist(a, t)));
        a.aimed = false; a.aimTurns = 0;
        const r = check(st, spellBaseTarget(st, w) + bonus, { extra: diceMod(a, w.ability ? 'skill' : 'attack', w, selfCentred ? null : t) });
        placed = r.margin;
        placedRoll = { total: r.total, margin: r.margin, success: r.success };
        a.lastRoll = lastRollOf(r);
        log(st, `${a.id} ${w.name} → ${atText}${bonus ? ` (${signed(bonus)})` : ''}: ${describeRoll(r)}`);
        if (!r.success) {
            const sc = A?.scatter || '';
            if (!sc) return;
            const yards = Math.max(0, Math.round(num(sc, { ...vars, MARGIN: -r.margin }, 0)));
            const wide = scatter(center, yards);
            center = wide.pos;
            log(st, `${w.name} goes wide: lands ${yards} yd ${wide.text} the spot`);
        }
    } else log(st, `${a.id} ${w.name}${selfCentred ? ' around itself' : spot !== null || t ? ` at ${atText}` : ''}`);
    const from = { pos: center, id: 'the blast' };
    const wall = wallOf(a, w, vars, step);
    // who is alive before it (its kills, for the stage 'resolved')
    const alive = st.combatants.filter(c => c !== a && ['ok', 'down'].includes(c.status));
    // who raised each (a kill that rose again in place, a zombie for its killer, still counts as a kill)
    const raisedBefore = new Map(alive.map(c => [c, c.raisedBy]));
    // living or not as it was hit (one risen in place as a zombie is undead now)
    const nonLiving = st.rules?.nonLiving || [];
    const livingBefore = new Set(alive.filter(c => !(c.homebrew?.list || []).some(x => nonLiving.includes(String(x.name).toLowerCase()))));
    let caughtN = 0;
    if (A) {
        const radius = Math.max(0, num(A.radius, vars, 0));
        const cone = A.shape === 'cone' ? { radius, angle: Math.max(1, num(A.angle, vars, 60)) } : null;
        const list = caught(st, a, center, radius, A.hits, w, A.inner ? num(A.inner, vars, -1) : -1, wall, A.corpses || [], cone);
        log(st, `${w.name}: ${wall ? wallText(wall, center) : cone ? `${radius} yd cone (${cone.angle}°) toward ${posText(center)}` : `${radius} yd around ${posText(center)}`} · ${list.length ? list.map(c => `${c.id} (${round1(cone ? dist(a, c) : distTo(c, center))} yd)`).join(', ') : 'nobody there'}`);
        caughtN = list.length;
        // the living in a resurrecting area get the rest of it (not "is not dead")
        const living = w.hb.resurrect ? { ...w, hb: { ...w.hb, resurrect: '' } } : w;
        const W = w;
        for (const c of list) {
            // a corpse it takes (area corpses): only what raises the dead works on it
            if (c.status === 'dead') { if (W.hb.resurrect) hitConditions(st, a, c, W, 0); continue; }
            if (!['ok', 'down'].includes(c.status)) continue;
            w = living;
            // allyHeal (attack field): its own side is healed instead of hit
            if (w.hb.allyHeal && c.side === a.side) { hitConditions(st, a, c, { ...w, hb: { heal: w.hb.allyHeal } }, 0); continue; }
            const yards = round1(cone ? dist(a, c) : distTo(c, center));
            let factor = Math.max(0, num(A.falloff, { ...vars, YARDS: yards, RADIUS: radius }, 1));
            if (!(factor > 0)) { log(st, `${c.id} is too far from the center to be hurt`); continue; }
            if (A.defenses.length && c.status === 'ok' && areaDefense(st, c, A.defenses, w, placedRoll)) {
                if (A.defended !== 'half') continue;
                factor /= 2;
            }
            if (stopsHit(st, a, c, w)) continue;
            if (dc && c !== a && !helpfulOf(w)) { saveAbility(st, a, c, { ...w, hitLoc: null }, { factor, from }); continue; }
            if (fxOf(w) === 'damage') { applyDamage(st, a, c, { ...w, hitLoc: null }, { factor, from, margin: placed }); hitConditions(st, a, c, w, placed || 0); }
            else if (!(w.ability && resists(st, a, c, w, placed || 0))) { applyEffect(st, a, c, w); hitConditions(st, a, c, w, placed || 0); }
        }
    }
    if (F) fragments(st, a, w, F, center, vars, from);
    if (w.hb.zone) startZone(st, a, w, center, vars, wall);
    // the stage 'resolved': the user's triggers see what it did in one go
    const killed = alive.filter(c => c.status === 'dead' || c.raisedBy !== raisedBefore.get(c));
    runTriggers(st, 'resolved', { subject: a, w, vars: { ...formulaVars(a), KILLS: killed.length, KILLS_LIVING: killed.filter(c => livingBefore.has(c)).length, CAUGHT: caughtN } });
}

/** The wall an attack makes (attack field wallLine): { thick, span, from, dir?, end? } (from: where its user stands), or null. */
export function wallOf(a, w, vars = {}, step = {}) {
    const WL = w?.hb?.wallLine;
    if (!WL) return null;
    return {
        thick: Math.max(0, num(WL.thick, vars, 1)),
        span: Math.max(0, num(WL.span, vars, 0)),
        from: structuredClone(a.pos),
        ...(step?.wallDir !== undefined ? { dir: structuredClone(step.wallDir) } : {}),
        ...(step?.wallEnd !== undefined ? { end: structuredClone(step.wallEnd) } : {}),
    };
}
const wallText = (wall, center) => `a wall ${wall.thick} yd thick${wall.span ? ` (${wall.span} yd long off the line)` : ''} at ${posText(center)}`;

/**
 * A zone (attack field `zone`): the ground where an area attack landed stays a hazard for `turns` rounds. Its damage is
 * `dice` of the attack's own damage type; its conditions are the attack's. Everyone inside at the end of a round (friend
 * or foe) gets them again (tickZones).
 */
function startZone(st, a, w, center, vars, wall = null) {
    const Z = w.hb.zone;
    const radius = Math.max(0, num(Z.radius, vars, 0));
    const left = Math.max(0, Math.floor(num(Z.turns, vars, 0)));
    if (!(radius > 0) || !(left > 0)) return;
    const type = damageParts(w)[0]?.type || String(w.damage?.type || '').toLowerCase();
    const d = Z.dice ? parseDamageText(Z.dice) : null;
    const ground = !!(w.hb.ground || (w.keywords || []).includes('ground'));
    const zone = { name: w.name, by: a.id, center: structuredClone(center), radius, left, ...(wall ? { wall } : {}), ...(ground ? { ground: true } : {}), damage: d ? { n: d.n, sides: d.sides, add: d.add, type: type || d.type } : null, conditions: [...(w.hb.condition || [])] };
    // inner: the middle of it (ground zero) is no part of it; stepping out of it is stepping in
    const inner = Z.inner ? num(Z.inner, vars, 0) : 0;
    if (inner > 0) zone.inner = inner;
    // spareAllies (Controlled chaos): a zone of its user's that spares its own side keeps sparing it
    if (spareOwn(a, a, w)) zone.spares = a.side;
    // sustained (attack field sustain): it lasts only while its user keeps it up (sustain.js)
    if (w.hb.sustain) zone.sustainedBy = a.id;
    st.zones = [...(st.zones || []), zone];
    log(st, `${w.name} leaves a zone: ${wall ? wallText(wall, center) : `${radius} yd around ${posText(center)}`} for ${left} round${left === 1 ? '' : 's'}${zoneWhat(zone)}`);
}

const zoneWhat = (z) => { const bits = [z.damage ? `${z.damage.n ? `${z.damage.n}d${z.damage.sides}` : ''}${z.damage.add ? signed(z.damage.add) : ''}${z.damage.type ? ` ${z.damage.type}` : ''}` : '', ...z.conditions].filter(Boolean); return bits.length ? ` (inside at the end of a round: ${bits.join(', ')})` : ''; };

/**
 * A patch of hazardous ground (no damage of its own, only conditions): where a volley's miss fell (attack field volley
 * `ground`: meteors leave burning ground). Whoever is on it at the end of a round gets its conditions.
 */
export function groundHazard(st, a, w, center, G, vars = {}) {
    const radius = Math.max(0, num(G.radius, vars, 1));
    const left = Math.max(0, Math.floor(num(G.turns, vars, 1)));
    if (!(radius > 0) || !(left > 0) || !center && center !== 0) return;
    const zone = { name: `${w.name} (ground)`, by: a.id, center: structuredClone(center), radius, left, ground: true, damage: null, conditions: [...(G.condition || [])] };
    st.zones = [...(st.zones || []), zone];
    log(st, `${zone.name}: ${radius} yd around ${posText(center)} for ${left} round${left === 1 ? '' : 's'}${zoneWhat(zone)}`);
}

/** The end of a round: everyone inside a zone takes its damage and conditions; then it goes down by one round. */
export function tickZones(st) {
    endSustained(st);
    const list = st.zones || [];
    if (!list.length) return;
    for (const z of list) {
        if (st.phase === 'over') break;
        const a = byId(st, z.by) || null;
        const w = { name: z.name, skill: 0, ability: true, damage: z.damage ? { ...z.damage, mult: 1 } : null, keywords: [...(z.damage?.type ? [z.damage.type] : []), ...(z.ground ? ['ground'] : [])], hb: { condition: [...z.conditions], ...(z.ground ? { ground: true } : {}) }, hitLoc: null };
        const inside = st.combatants.filter(c => ['ok', 'down'].includes(c.status) && !(z.ground && passesSolid(c)) && (z.wall ? inWall(c, z.center, z.wall) : distTo(c, z.center) <= z.radius) && !(z.inner && distTo(c, z.center) <= z.inner) && !(z.spares && c.side === z.spares));
        log(st, `${z.name} (zone, ${z.left} round${z.left === 1 ? '' : 's'} left): ${inside.length ? inside.map(c => c.id).join(', ') : 'nobody inside'}`);
        for (const c of inside) {
            if (!['ok', 'down'].includes(c.status) || (a && stopsHit(st, a, c, w))) continue;
            if (w.damage) applyDamage(st, a || c, c, w, { noPush: true });
            hitConditions(st, a, c, w, 0);
        }
        z.left -= 1;
        if (z.left <= 0) log(st, `${z.name}: the zone is gone`);
    }
    st.zones = list.filter(z => z.left > 0);
}

/** Zones as text, for the LLM and the screen: "Blizzard: 4 yd around 12 yd, 2 rounds left (1d6 cold, Slowed)". */
export const zoneTexts = (st) => (st.zones || []).map(z => `${z.name}: ${z.wall ? wallText(z.wall, z.center) : `${z.radius} yd around ${posText(z.center)}`}, ${z.left} round${z.left === 1 ? '' : 's'} left${zoneWhat(z)}`);

/** Fragments: everyone within the fragment radius is attacked; each hit does the fragment damage at its own location. */
function fragments(st, a, w, F, center, vars, from) {
    const radius = Math.max(0, num(F.radius, vars, 0));
    const fw = { name: `${w.name} fragments`, skill: 0, ranged: true, damage: { n: F.damage.n, sides: F.damage.sides, add: F.damage.add, type: F.damage.type, mult: fragMult(a, w, F.damage.type) }, tags: `${w.tags || ''} fragments` };
    for (const c of caught(st, a, center, radius, 'all', w)) {
        if (!['ok', 'down'].includes(c.status)) continue;
        const yards = round1(distTo(c, center));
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

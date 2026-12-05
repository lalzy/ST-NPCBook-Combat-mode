/**
 * Formula variables the engine adds to every combatant's (core/formula.js formulaVars), so rules and effects can read
 * what a combatant wears, holds and is right now. Nothing here knows a rule: tags are the effect names (and their
 * arguments) written on the items, conditions and effects are matched by name.
 *
 *   {WORN}            worn armor pieces
 *   {WORN_<tag>}      worn armor pieces with that tag (an effect on the item: "armor-weight heavy" gives the tags
 *                     ARMOR_WEIGHT and HEAVY, "metal" gives METAL)
 *   {HELD_<tag>}      items in hand with that tag ({HELD_BLOCK}: a shield, its block effect)
 *   {HELD_ARMED}      items in hand that are not tagged unarmed (empty hands, or knuckles: 0)
 *   {HELD_MELEE}      melee weapons in hand (not a natural or unarmed attack, not a ranged one): an opportunity attack's
 *   {FX_<effect>}     how many of that effect it has (traits, items, race)
 *   {LATCH_<effect>}  1 while that effect's latched immunity is on (gainWhen / while: an old maw as an awesome beast)
 *   {COND_<name>}     1 while it has that condition ("Shield hooked" → {COND_SHIELD_HOOKED})
 *   {LOCS}            its hit locations that are not severed; {LOCS_<name or group>}: those of that name or group
 *   {TERRAIN_<name>}  1 while the fight is on that terrain (rules.terrains: {TERRAIN_INSIDE})
 *   {SKILL_<name>}    its skill's value by name ({SKILL_BLADES}, {SKILL_SHOCK_MAGIC}); 0 when it has none
 *   {ALLIES}          others on its side still fighting (summons not counted) · {ENEMIES} the other side's
 *   {HOLDING_<cond>}  the most turns one it put that condition on (a hold: Pinned) has ended still in it, among those
 *                     not dead; {HOLDING_<cond>_<race>}: only those of that race ({HOLDING_PINNED_GOLEM}). 0: none
 *   {LOST_<cond>}     how many turns its last hold of that condition lasted, once it holds none any more (broken free,
 *                     dead, ended); {LOST_<cond>_<race>} the same for that race ({LOST_PINNED_GOLEM}). 0 while it holds one
 * Each also comes as the other one's, T_ first ({T_WORN_MEDIUM}). A tag or name that isn't there is 0.
 */
import { addVarSource, varKey } from '../core/formula.js';
import { norm } from '../core/text.js';
import { weaponKey } from './lookup.js';

/** The fight formulas are worked out in (set by the turn flow; fight-wide variables need it). */
let fight = null;
export const bindFight = (st) => { if (st && Array.isArray(st.combatants)) fight = st; return st; };
// a copy of a combatant (the plan check's simulation, a cost tried out) belongs to the fight its original is in
const fightOf = (c) => (fight && (fight.combatants.includes(c) || (c?.id && fight.combatants.some(o => o.id === c.id))) ? fight : null);

/** The tags of an item of `c` by name: the effects (names and arguments) written on it (c.itemTags, combatants.js). */
export const tagsOf = (c, name) => c?.itemTags?.[norm(name)] || [];

const bump = (v, k, n = 1) => { v[k] = (v[k] || 0) + n; };
const strip = (s) => String(s || '').replace(/ \(.*\)$/, '').trim();

addVarSource((c) => {
  const v = { WORN: 0, HELD_ARMED: 0, LOCS: 0, ALLIES: 0, ENEMIES: 0 };
  for (const a of Array.isArray(c.armor) ? c.armor : []) {
    v.WORN += 1;
    for (const t of new Set([...(a.tags || []), ...tagsOf(c, a.name)])) bump(v, `WORN_${varKey(t)}`);
  }
  for (const h of Array.isArray(c.held) ? c.held : []) {
    const tags = tagsOf(c, h);
    for (const t of new Set(tags)) bump(v, `HELD_${varKey(t)}`);
    if (!tags.includes('unarmed')) v.HELD_ARMED += 1;
  }
  const inHand = (w) => (c.held || []).some(h => (!!w.item && norm(h) === norm(w.item)) || weaponKey(h) === weaponKey(w.name));
  v.HELD_MELEE = new Set((Array.isArray(c.weapons) ? c.weapons : []).filter(w => !w.ability && !w.ranged && !w.natural && !w.unarmed && inHand(w)).map(w => norm(w.item || w.name))).size;
  for (const x of c.homebrew?.list || []) bump(v, `FX_${varKey(x.name)}`);
  for (const x of c.homebrew?.liveImmune || []) if (x.gain && c.latches?.[`${x.from}|${x.name}`]) v[`LATCH_${varKey(x.fx)}`] = 1;
  for (const s of Array.isArray(c.skills) ? c.skills : []) if (Number.isFinite(Number(s?.value))) v[`SKILL_${varKey(s.name)}`] = Number(s.value);
  for (const x of Array.isArray(c.conditions) ? c.conditions : []) if (x?.name) v[`COND_${varKey(strip(x.name))}`] = 1;
  const st = fightOf(c);
  if (!st) return v;
  if (st.terrain) v[`TERRAIN_${varKey(st.terrain)}`] = 1;
  for (const o of st.combatants) {
    if (o === c) continue;
    // what it holds: conditions it put on another (putBy) that it has stayed in for {HOLDING_…} of its turns
    if (['ok', 'down'].includes(o.status)) for (const x of Array.isArray(o.conditions) ? o.conditions : []) {
      if (x?.putBy !== c.id || !x.name) continue;
      const n = Number(x.held) || 0, k = `HOLDING_${varKey(strip(x.name))}`;
      for (const key of [k, ...(o.race ? [`${k}_${varKey(o.race)}`] : [])]) v[key] = Math.max(v[key] || 0, n);
    }
    if (o.status !== 'ok') continue;
    if (o.side === c.side) { if (!o.summonedBy) v.ALLIES += 1; } else v.ENEMIES += 1;
  }
  // holds it had that are gone (none of that name and race held now): how long the last one lasted
  for (const seen of Object.values(c.holdsSeen || {})) {
    const k = varKey(strip(seen.name)), n = Number(seen.held) || 0;
    if (seen.race && !holdsNow(st, c, seen)) v[`LOST_${k}_${varKey(seen.race)}`] = Math.max(v[`LOST_${k}_${varKey(seen.race)}`] || 0, n);
    if (!holdsNow(st, c, { name: seen.name })) v[`LOST_${k}`] = Math.max(v[`LOST_${k}`] || 0, n);
  }
  const body = (st.rules?.bodies?.[c.homebrew?.body] || st.rules?.hitLocations || {}).list;
  for (const l of locationsOf(c, body)) {
    if (c.wounds?.[l.name]?.state === 'severed') continue;
    v.LOCS += 1;
    for (const g of new Set([l.name, ...(l.groups || [])])) bump(v, `LOCS_${varKey(g)}`);
  }
  return v;
});

/** Does `c` hold one now (a condition it put on, of that name, on one not dead; of that race when given)? */
const holdsNow = (st, c, { name, race }) => st.combatants.some(o => o !== c && ['ok', 'down'].includes(o.status) && (race === undefined || (o.race || '') === race)
  && (Array.isArray(o.conditions) ? o.conditions : []).some(x => x?.putBy === c.id && x.name === name));

/**
 * The hit locations of `c` from a body list, with copies made (a location's `copies`, or an effect's
 * `locationCopies` { name: n }: a hydra's heads "head 1"…"head 5", each also in the location's own name as a group).
 */
export function locationsOf(c, list) {
  const out = [];
  const copies = c?.homebrew?.locationCopies || {};
  for (const l of Array.isArray(list) ? list : []) {
    const n = Math.floor(Number(copies[String(l.name).toLowerCase()] ?? l.copies) || 0);
    if (n > 0) for (let i = 1; i <= n; i++) out.push({ ...l, name: `${l.name} ${i}`, groups: [...new Set([l.name, ...(l.groups || [])])] });
    else out.push(l);
  }
  return out;
}

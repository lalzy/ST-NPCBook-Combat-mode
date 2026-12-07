/**
 * Home-brew macros: keywords written in a sheet's trait or item text, e.g. "{{haste}}" or "{{immunity cold}}",
 * whose meaning comes from rule data, never from the code.
 *
 * Definitions come from the effects library (the rules' `macros`, filled from it).
 *
 * A definition:
 * { name, aliases: [], params: ["keyword"], defaults: { keyword: "" }, text: "what it does",
 *   actions: formula, extra actions a turn
 *   actionsTimes: formula, actions a turn are multiplied by this (haste: "2")
 *   immune: ["{keyword}"], hits from the other side whose keywords match do nothing
 *   damageTaken: [{ match: "{keyword}", mult: formula }] injury from matching hits × mult (0.5 resist, 2 vulnerable)
 *   mods: { attack, defense, damage, skill, resist, move, dr, all: formula, always-on modifiers; damage may hold
 *     dice ("1d6", "{N}d6+2"), rolled with every damage roll; any other key is one defense by its name
 *     ("block": "2" adds 2 to Block only, the defense names come from the game system pack) } }
 * Formulas use the combat formula language; the params are variables in braces ({TIMES}), as are {HPMAX} {HP} {FPMAX} {FP}.
 * In `immune` / `damageTaken[].match`, {param} is replaced by the text written in the macro.
 */
import { evalFormula, formulaError, formulaVars } from '../core/formula.js';
import { normalizeTrigger, useCount } from './triggers.js';
import { norm } from '../core/text.js';

export const MACRO_NAME_RX = /^[a-z][a-z0-9-]*$/;
/** Effect kinds (an effect's `kind`). */
export const EFFECT_KINDS = ['damage-type'];
/** How the sheet edits one param of an effect (ui.fields): dice ("2d6", "1d8+2" or a static "3"), a damage type (an
 * effect of kind damage-type), a number, a word / text, a condition name, an attribute, a skill, a resource. */
export const UI_WIDGETS = ['dice', 'damageType', 'number', 'text', 'condition', 'attribute', 'skill', 'resource'];
/** Ability / attack fields an effect uses (ui.uses): shown on the sheet as soon as the effect is picked. */
export const UI_USES = ['successRoll', 'vsRoll', 'resist', 'dc', 'save', 'hitType', 'target', 'delivery', 'cost'];

/** An effect's ui, cleaned: { fields: { param: widget }, uses: [field] } (params not in fields are text). */
export function uiOf(u, params = []) {
  const o = u && typeof u === 'object' && !Array.isArray(u) ? u : {};
  const F = o.fields && typeof o.fields === 'object' && !Array.isArray(o.fields) ? o.fields : {};
  const fields = {};
  for (const p of params) {
    const w = Object.entries(F).find(([k]) => k.toLowerCase() === p.toLowerCase())?.[1];
    if (UI_WIDGETS.includes(str(w))) fields[p] = str(w);
  }
  const aim = ['enemy', 'ally', 'self', 'any'].includes(str(o.aim)) ? str(o.aim) : '';
  return { fields, uses: arr(o.uses).map(str).filter(x => UI_USES.includes(x)), ...(aim ? { aim } : {}) };
}
const PARAM_RX = /^[A-Za-z_]+$/;
export const MACRO_MODS = ['attack', 'defense', 'damage', 'skill', 'resist', 'move', 'dr', 'dice', 'all'];
/** A mods key that names one defense (block, parry, dodge…). */
const DEFENSE_KEY_RX = /^[a-z][a-z0-9_-]*$/;

const str = (v) => String(v ?? '').trim();
const arr = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);

/** A formula that reads; '' when empty or broken (`bad` collects the problems). */
function formulaOf(v, params, where, bad) {
  if (v === undefined || v === null) return '';
  const s = str(v);
  if (!s) return '';
  const e = formulaError(s, params);
  if (e) { bad?.push(`${where} "${s}": ${e}`); return ''; }
  return s;
}

/** One definition, cleaned; null when it has no usable name. `bad` (optional) collects formula problems. */
/** Built-in formula variables a macro param may not be named after, by the field that has them (case ignored). */
export const RESERVED_VARS = {
  scale: ['N', 'LEVEL', 'COST', 'CAST'],
  area: ['YARDS', 'RADIUS', 'MARGIN'], frag: ['YARDS', 'MARGIN'], push: ['MARGIN', 'DAMAGE', 'INJURY'], damageMargin: ['MARGIN', 'N', 'LEVEL'],
  on: ['MARGIN', 'DAMAGE', 'INJURY', 'ROLL', 'SUCCESS', 'YARDS', 'DEAD', 'DEFENSE', 'LEVEL', 'COST'],
};

export function normalizeMacroDef(d, bad = null) {
  if (!d || typeof d !== 'object') return null;
  const name = str(d.name).toLowerCase().replace(/^\{\{|\}\}$/g, '').trim();
  if (!MACRO_NAME_RX.test(name)) return null;
  const params = arr(d.params).map(str).filter(p => PARAM_RX.test(p));
  // a param named like a built-in variable ({N}, {LEVEL}, {DAMAGE}…) would silently read the built-in: refused
  const A = d.attack && typeof d.attack === 'object' ? d.attack : {};
  const has = (k) => d[k] !== undefined || A[k] !== undefined;
  const reserved = Object.entries(RESERVED_VARS).filter(([k]) => has(k)).flatMap(([, v]) => v);
  const clash = params.filter(p => reserved.includes(p.toUpperCase()));
  if (clash.length) { if (bad) bad.push(`macros "${name}": param${clash.length > 1 ? 's' : ''} ${clash.map(p => `"${p}"`).join(', ')} ${clash.length > 1 ? 'are' : 'is'} the name of a built-in variable ({${clash[0].toUpperCase()}}); rename ${clash.length > 1 ? 'them' : 'it'} (e.g. "${clash[0]}_value") · this macro is off`); return null; }
  const defaults = {};
  const D = d.defaults && typeof d.defaults === 'object' ? d.defaults : {};
  for (const p of params) {
    const v = Object.entries(D).find(([k]) => k.toLowerCase() === p.toLowerCase())?.[1];
    defaults[p] = v === undefined || v === null ? '' : str(v);
  }
  const at = `macros "${name}"`;
  const mods = {};
  const M = d.mods && typeof d.mods === 'object' ? d.mods : {};
  // already split (a definition normalized before): keep its dice
  let damageDice = arr(d.damageDice).filter(x => x && Number(x.sides) >= 2 && !formulaError(str(x.count) || '1', params)).map(x => ({ count: str(x.count) || '1', sides: Number(x.sides) }));
  for (const k of MACRO_MODS) {
    let src = M[k];
    if (k === 'damage' && src !== undefined && src !== null) { const sp = splitDice(str(src), params, `${at} mods.damage`, bad); damageDice = [...damageDice, ...sp.dice]; src = sp.rest; }
    const f = formulaOf(src, params, `${at} mods.${k}`, bad); if (f) mods[k] = f;
  }
  // any other key names a defense (dodge, parry, block… as the game system pack names them): a modifier to that one only
  for (const [k, v] of Object.entries(M)) {
    const key = str(k).toLowerCase();
    if (MACRO_MODS.includes(key) || !DEFENSE_KEY_RX.test(key)) continue;
    const f = formulaOf(v, params, `${at} mods.${key}`, bad); if (f) mods[key] = f;
  }
  const words = (v) => arr(v).map(str).filter(Boolean);
  const WM = d.woundMult && typeof d.woundMult === 'object' ? d.woundMult : {};
  const woundMult = {};
  for (const [k, v] of Object.entries(WM)) { const f = formulaOf(v, params, `${at} woundMult.${k}`, bad); if (f && str(k)) woundMult[str(k).toLowerCase()] = f; }
  const P = d.pools && typeof d.pools === 'object' ? d.pools : {};
  const pools = {};
  for (const [k, v] of Object.entries(P)) { const f = formulaOf(v, params, `${at} pools.${k}`, bad); if (f && str(k)) pools[str(k)] = f; }
  return {
    name,
    // what kind of effect it is: 'damage-type' (a damage type: cold, slash… what immune / resist / weak name), or ''
    kind: EFFECT_KINDS.includes(str(d.kind).toLowerCase()) ? str(d.kind).toLowerCase() : '',
    // a damage-type effect's type word (default: its name without "damage-": damage-cold → cold)
    damageType: str(d.kind).toLowerCase() === 'damage-type' ? (str(d.damageType).toLowerCase() || name.replace(/^damage-/, '')) : '',
    // a damage-type effect's keywords: every hit of that type has them too (cut, pierce, blunt: "physical")
    keywords: str(d.kind).toLowerCase() === 'damage-type' ? arr(d.keywords).map(k => str(k).toLowerCase()).filter(Boolean) : [],
    // what the character sheet shows when the effect is picked (Effects API 2): a field per param, and the ability /
    // attack fields it uses (see uiOf)
    ui: uiOf(d.ui, params),
    aliases: arr(d.aliases).map(a => str(a).toLowerCase()).filter(a => MACRO_NAME_RX.test(a) && a !== name),
    // mods (and damage dice) only count for attacks / abilities whose keywords match one of these ([] = always)
    only: words(d.only),
    // …and never for those whose keywords match one of these (insanity: spells, except holy ones)
    except: words(d.except),
    // …and only for attacks / abilities rolled with one of these sheet skills (an elf's aimed bonus with Bows)
    skills: words(d.skills),
    // its attacks and abilities that match (keywords, "*" = all) never harm its own side, itself included (an area
    // spell passes over its allies; a harmful one aimed at an ally does nothing): a dragon's fire, controlled chaos
    spareAllies: words(d.spareAllies),
    // attacks / abilities (keywords) and actions (their effect: flee, surrender…) it can't use
    blocks: words(d.blocks).map(x => x.toLowerCase()),
    // true: its blocks pass down to all it brings in (summoned, raised, placed), and on to what those bring in: a
    // pacifist's wolf never bites either
    passDown: d.passDown === true,
    // reactions it can't use, by name or "*" (a berserker's no defense at all)
    noReactions: words(d.noReactions).map(x => x.toLowerCase()),
    // its rolls are never critical successes (a success instead)
    noCrit: d.noCrit === true,
    // its own attack and ability rolls are critical successes on this many more totals next to the pack's own
    // critical-success range (a d100's 01 becomes 01-02): a formula, added up over its effects
    critRange: formulaOf(d.critRange, params, `${at} critRange`, bad),
    // written on an attack or ability (an item's): only one that has one of these effects (a trait's) can use it
    // (a scroll needs a reader). Effect names, lower case
    needs: words(d.needs).map(x => x.toLowerCase()),
    // an ambush (fight setup) never lets it act first
    noAmbush: d.noAmbush === true,
    // no healing reaches it: heals, regeneration, drain, damage it takes as healing… (endless hunger)
    noHeal: d.noHeal === true,
    // temporary health (a condition's absorb: a shield, a meal) does nothing for it
    noTempHp: d.noTempHp === true,
    // its health may stay above its max (health it ate: the sheet stores it, the next fight starts from it)
    overfill: d.overfill === true,
    // a corpse it eats (an attack with corpse: eaten) gives it the corpse's max health, on top of its own, uncapped
    gorge: d.gorge === true,
    // nothing brings it back to life (attack field resurrect does nothing to it: a soul beyond return)
    noResurrect: d.noResurrect === true,
    // its wounds never heal back (attack field regrow does nothing to it: a war god's scars)
    noRegrow: d.noRegrow === true,
    // wrecks (attack keywords: melee): an attack of its that a held item blocks (a shield's block) destroys that item
    wrecks: words(d.wrecks).map(x => x.toLowerCase()),
    // hit locations (names or groups) whose severing doesn't kill or down it (an onSever dead / down): a skeleton's head
    surviveSever: words(d.surviveSever).map(x => x.toLowerCase()),
    // hit locations (names or groups) whose severing is final: nothing ever brings it back (t.noReturn), and
    // finalTrait (a sheet trait name) goes on its sheet after the fight: a war god incarnate's head
    finalSever: words(d.finalSever).map(x => x.toLowerCase()),
    finalTrait: str(d.finalTrait),
    // it can hold nothing (hands like clubs): no weapon, shield or item in hand; unarmed attacks still work
    noHold: d.noHold === true,
    // it must close in: every move goes toward its nearest enemy, never away or past it (the text: logged when a move is
    // turned or refused: the war god's curse)
    mustClose: str(d.mustClose),
    // what it holds (a condition with breakFree it put on: a pin) is harder to break: the one held must make this roll
    // to break free ({ stat, mod }: the mod a formula, the holder's variables T_ first), when the hold has no roll of its own
    holdFast: d.holdFast && typeof d.holdFast === 'object' && str(d.holdFast.stat) ? { stat: str(d.holdFast.stat), mod: str(d.holdFast.mod) } : null,
    // it dies only when every hit location of this name or group is severed (a hydra's heads); HP never takes it
    // below 1 while one is left
    lifeLocations: str(d.lifeLocations).toLowerCase(),
    // hit locations it was born / fights without (a missing arm, leg or eye): gone from the start, no bleeding
    missing: words(d.missing).map(x => x.toLowerCase()),
    // hit locations that come several times: { name: formula } ("head": 5 → head 1 … head 5)
    locationCopies: Object.fromEntries(Object.entries(d.locationCopies && typeof d.locationCopies === 'object' ? d.locationCopies : {})
      .map(([k, v]) => [str(k).toLowerCase(), formulaOf(v, params, `${at} locationCopies.${k}`, bad)]).filter(([k, v]) => k && v)),
    // healing that lands on it ×mult when its keywords match ("spell" 0: no healing by magic; "*" -1: healing hurts)
    healTaken: arr(d.healTaken).filter(x => x && typeof x === 'object' && str(x.match))
      .map((x, i) => ({ match: str(x.match).toLowerCase(), mult: formulaOf(x.mult, params, `${at} healTaken[${i}].mult`, bad) || '1' })),
    // matching abilities (only) are paid from this resource instead of their own ("HP": blood magic)
    costResource: str(d.costResource),
    // matching abilities (only) backfire this often (percent, formula): a harmful one hits the user, a heal hurts
    backfire: formulaOf(d.backfire, params, `${at} backfire`, bad),
    // what the combatants it summons get: { turns, hp } (formulas) more, `condition` (names put on them), only for the
    // creatures `only` names (none: all it brings in; a caretaker's zombies and skeletons)
    summonBonus: (() => { const B = d.summonBonus && typeof d.summonBonus === 'object' ? d.summonBonus : {}; const o = {}; for (const k of ['turns', 'hp']) { const f = formulaOf(B[k], params, `${at} summonBonus.${k}`, bad); if (f) o[k] = f; } const c = words(B.condition); if (c.length) o.condition = c; const n = words(B.only); if (n.length) o.only = n; return o; })(),
    // keywords of attacks that get through this combatant's immunities anyway ("affects insubstantial")
    immuneExcept: words(d.immuneExcept),
    cantDeal: words(d.cantDeal),
    // a named state (insubstantial, ethereal…): attacks between combatants in different phases do nothing,
    // unless the attack or its user `affects` the other's phase ("normal" = no phase, "*" = any)
    phase: str(d.phase),
    affects: words(d.affects),
    body: str(d.body), // hit-location table: one of the rules' bodies
    woundMult, // damage type → multiplier, replacing the attack's own (injury tolerance)
    woundMultAt: d.woundMultAt === 'all' ? 'all' : 'base', // all: also replaces location multipliers
    injuryCap: formulaOf(d.injuryCap, params, `${at} injuryCap`, bad), // most injury one hit can do ({INJURY} too)
    noWounds: d.noWounds === true, // no crippling / severing at hit locations
    noSever: d.noSever === true, // its hit locations are never severed (crippling still happens): an awesome beast
    reloadDown: formulaOf(d.reloadDown, params, `${at} reloadDown`, bad), // reloading costs this many actions less (fast reload)
    // a guardian: enemies can't get past it at the allies behind it (single-target attacks and abilities go at it instead)
    guards: d.guards === true,
    bleedMult: Number(d.bleedMult) > 0 ? Number(d.bleedMult) : 0,
    noResist: words(d.noResist).map(x => x.toLowerCase()),
    oneHandCrossbow: d.oneHandCrossbow === true,
    dualCrossbowReload: d.dualCrossbowReload === true,
    maxChannels: Number(d.maxChannels) > 0 ? Math.floor(Number(d.maxChannels)) : 0,
    keikaku: d.keikaku === true,
    madScience: d.madScience === true,
    scrollUsesMult: Number(d.scrollUsesMult) > 1 ? Math.floor(Number(d.scrollUsesMult)) : 1,
    wandUsesMult: Number(d.wandUsesMult) > 1 ? Math.floor(Number(d.wandUsesMult)) : 1,
    // a wall: it takes no turns and doesn't keep its side in the fight (an obstacle, with solid)
    wall: d.wall === true,
    // solid: nobody moves through it (an ice wall, a rooted tree), except those that pass through solid things (passesSolid)
    solid: d.solid === true,
    passesSolid: d.passesSolid === true,
    // its mods only count while this formula is true (read live: {HANDS_USED} 1 = one hand full, the other empty)
    while: formulaOf(d.while, [...params, 'HANDS_USED'], `${at} while`, bad),
    // with while: it only starts once this formula is true, then holds while `while` is (an old maw becomes an awesome
    // beast at 60 Health and stays one down to 30)
    gainWhen: formulaOf(d.gainWhen, [...params, 'HANDS_USED'], `${at} gainWhen`, bad),
    // what its abilities cost: a formula on {COST} (and {LEVEL}), for those whose keywords match `only` and, with
    // costSkill, that are rolled with that skill (a school of magic)
    abilityCost: formulaOf(d.abilityCost, [...params, 'COST', 'LEVEL'], `${at} abilityCost`, bad),
    costSkill: str(d.costSkill),
    // what a weapon attack (not an ability) matching `only` costs, in the first resource ({COST}: its usual cost, 0)
    attackCost: formulaOf(d.attackCost, [...params, 'COST'], `${at} attackCost`, bad),
    // dismembering: with attacks rolled with `severSkill` (any when empty) whose damage type is one of `severTypes`
    // ([] = any), a location severs at its `sever` × `severMult`
    severMult: formulaOf(d.severMult, params, `${at} severMult`, bad),
    severSkill: str(d.severSkill),
    severTypes: words(d.severTypes),
    // a temporary combatant (a summon): it is gone after this many rounds; temporaryEnd 'vanish' (default) or 'die'
    temporary: formulaOf(d.temporary, params, `${at} temporary`, bad),
    temporaryEnd: str(d.temporaryEnd), // may name a param ({end})
    immuneConditions: arr(d.immuneConditions).map(str).filter(Boolean), // rules conditions it never gets ("Bleeding*": every name starting so)
    // conditions this effect brings (same shape as rules.conditions); the rules' own of the same name win
    conditions: arr(d.conditions).filter(x => x && typeof x === 'object' && !Array.isArray(x) && str(x.name)).map(x => structuredClone(x)),
    pools, // resource name → added to it (current and max) when the fight starts
    attack: attackFields(d.attack && typeof d.attack === 'object' ? { ...d.attack, ...d } : d, params, at, bad), // fields for the attack it is written on (area, push, scale…)
    params,
    defaults,
    text: str(d.text),
    actions: formulaOf(d.actions, params, `${at} actions`, bad),
    actionsTimes: formulaOf(d.actionsTimes, params, `${at} actionsTimes`, bad),
    actionCost: str(d.actionCost).toLowerCase(),
    // the actionCost only for the first this-many matching uses each turn (later ones cost as usual): a free bandage a turn
    actionCostPerTurn: Math.max(0, Math.floor(Number(d.actionCostPerTurn) || 0)),
    // its attacks matching these keywords needn't be in hand (thrown from the belt: a juggler)
    readyFree: words(d.readyFree),
    // enemies can't get past it on the line; in other spaces an enemy next to it can't move away (a standing wall)
    holdsLine: d.holdsLine === true,
    immune: arr(d.immune).map(str).filter(Boolean),
    damageTaken: arr(d.damageTaken).filter(x => x && typeof x === 'object' && str(x.match))
      .map((x, i) => ({ match: str(x.match), mult: formulaOf(x.mult, params, `${at} damageTaken[${i}].mult`, bad) || '1' })),
    mods,
    damageDice,
    // triggers the character gets (engine/triggers.js): home-brew callbacks and reactions
    on: arr(d.on).map(t => normalizeTrigger(t)).filter(Boolean),
    // true: a secret effect (a hidden trait's: The Ritual, Divinity): it works, but it is never shown or told the AI
    hidden: d.hidden === true,
  };
}

/** Variables formulas in attack fields may use besides the params (see RULES.md → macros → attack fields). */
export const ATTACK_VARS = ['YARDS', 'RADIUS', 'MARGIN', 'N', 'LEVEL', 'DAMAGE', 'INJURY', 'COST', 'ROF', 'RECOIL', 'SKILL', 'CAST'];

/** "2d6+1 cut", "3d", "5 burn" → { n, sides, add, type } (null when it doesn't read). Dice counts may be formulas in braces. */
export function parseDamageText(text) {
  if (text && typeof text === 'object') return Number.isFinite(Number(text.add)) || Number(text.n) > 0 ? { n: Number(text.n) || 0, sides: Number(text.sides) || 6, add: Number(text.add) || 0, type: String(text.type || '').toLowerCase() } : null;
  const m = /^\s*(?:(\d+)\s*d\s*(\d*))?\s*([+-]\s*\d+)?\s*([a-z][a-z+-]*)?\s*$/i.exec(String(text || ''));
  if (!m || (!m[1] && !m[3])) {
    const flat = /^\s*(\d+)\s*([a-z][a-z+-]*)?\s*$/i.exec(String(text || ''));
    return flat ? { n: 0, sides: 6, add: Number(flat[1]), type: (flat[2] || '').toLowerCase() } : null;
  }
  return { n: m[1] ? Number(m[1]) : 0, sides: m[2] ? Number(m[2]) : 6, add: m[3] ? Number(m[3].replace(/\s+/g, '')) : 0, type: (m[4] || '').toLowerCase() };
}

/** The attack fields of a macro definition, cleaned ({} when it has none). */
function attackFields(d, params, at, bad) {
  const P = [...params, ...ATTACK_VARS];
  const f = (v, where) => formulaOf(v, P, `${at} ${where}`, bad);
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
  const words = (v) => arr(v).map(x => str(x).toLowerCase()).filter(Boolean);
  const rollOf = (r) => (obj(r) && str(r.stat) ? { stat: str(r.stat), mod: f(r.mod, 'roll.mod') } : null);
  const out = {};
  const A = obj(d.area);
  if (A && f(A.radius, 'area.radius')) {
    out.area = {
      radius: f(A.radius, 'area.radius'), falloff: f(A.falloff, 'area.falloff') || '1',
      center: A.center === 'self' ? 'self' : 'target',
      ...(A.shape === 'cone' ? { shape: 'cone', angle: f(A.angle, 'area.angle') || '60' } : {}),
      hits: ['all', 'enemies', 'others', 'allies'].includes(A.hits) ? A.hits : 'all',
      // corpses: [corpse states]: the dead in it whose corpse is in one of these states are caught too (a mass resurrection)
      ...(words(A.corpses).length ? { corpses: words(A.corpses) } : {}),
      defenses: words(A.defenses), defended: A.defended === 'half' ? 'half' : 'none',
      scatter: f(A.scatter, 'area.scatter'),
      // a hole in the middle (yards): who is that close to the center isn't caught (ground zero, the user's own spot)
      inner: f(A.inner, 'area.inner'),
    };
  }
  if (d.ground === true) out.ground = true;
  // a lasting hazard where an area attack lands: { radius, turns, dice }. At the end of each round everyone inside takes
  // `dice` of the attack's damage type and its conditions again, for `turns` rounds
  const Z = obj(d.zone);
  if (Z && f(Z.radius, 'zone.radius') && f(Z.turns, 'zone.turns')) out.zone = { radius: f(Z.radius, 'zone.radius'), turns: f(Z.turns, 'zone.turns'), dice: str(Z.dice), inner: f(Z.inner, 'zone.inner') };
  // raise a corpse: the one it is used on must be dead, its corpse in one of these states (rules.corpseState: what a
  // fight leaves; the corpse effect changes it). [{ state, name }]: the Bestiary creature that rises from a corpse in
  // that state, on the user's side until it is killed. A destroyed corpse (no state listed) can't be raised
  const AN = arr(d.animate).map(obj).filter(x => x && str(x.state) && str(x.name)).map(x => ({ state: str(x.state).toLowerCase(), name: str(x.name) }));
  if (AN.length) out.animate = AN;
  // regrow: lost and crippled limbs come back (its wounds there heal, the conditions they brought end); one missing from
  // the start (a sheet's Missing Arm) too: that trait comes off the sheet when the fight is over
  if (d.regrow === true) out.regrow = true;
  if (d.selfSeverHead === true) out.selfSeverHead = true;
  if (d.commanderOrder === true) out.commanderOrder = true;
  // reattach { within, limbs: [{ group, trait, unless }] }: a fresh limb in place of one severed no more than `within`
  // rounds ago, of a group a limbs entry names (arm, leg); that entry's trait goes on the sheet after the fight, and it
  // is refused while the one it is used on has that entry's effect `unless` (or got its trait this fight)
  const RA = obj(d.reattach);
  const RL = arr(RA?.limbs).map(obj).filter(x => x && str(x.group)).map(x => ({ group: str(x.group).toLowerCase(), trait: str(x.trait), unless: str(x.unless).toLowerCase() }));
  if (RA && RL.length) out.reattach = { within: Math.max(0, Math.floor(Number(RA.within) || 0)), limbs: RL };
  // unsparing: it spares nobody (a spare-allies trait such as Controlled Chaos doesn't keep its side out), and its own
  // side resists it like anyone else
  if (d.unsparing === true) out.unsparing = true;
  // animateSkills (a formula, LEVEL = the level the ability is used at): the least what rises rolls at (as summon's skills)
  if (f(d.animateSkills, 'animateSkills')) out.animateSkills = f(d.animateSkills, 'animateSkills');
  // what the hit does to the corpse of the one it hits, once it is dead (burned to ash: "destroyed")
  if (str(d.corpse)) out.corpse = str(d.corpse).toLowerCase();
  // withWeapon: an ability used as a strike with the melee weapon in hand (its skill, damage, reach: a smash, a hook)
  if (d.withWeapon === true) out.withWeapon = true;
  // noDamage: its hit does no damage, only its other fields (a hook on a shield, a disarm)
  if (d.noDamage === true) out.noDamage = true;
  // at most this many uses a turn / a fight (0 = no limit)
  for (const k of ['perTurn', 'perFight', 'perRound']) if (Number(d[k]) > 0) out[k] = Math.floor(Number(d[k]));
  // extraTurn: the user takes one more turn right after this one (it can't be used again in the same round: perRound)
  if (d.extraTurn === true) out.extraTurn = true;
  // resurrect: the share of its max HP (a formula): used on a corpse (onCorpse states), it lives again with that much HP
  if (f(d.resurrect, 'resurrect')) out.resurrect = f(d.resurrect, 'resurrect');
  // lastChance (a trait name, or true): a failed roll of it on the dead (a resurrection gone wrong) and that one can never
  // be brought back: nothing resurrects it again, and the trait named goes on its sheet after the fight
  if (d.lastChance === true || str(d.lastChance)) out.lastChance = d.lastChance === true ? true : str(d.lastChance);
  // place: { name, turns }: aimed at an empty spot, it brings that Bestiary creature in there (a wall, a tree) on the
  // user's side for `turns` rounds (0: the whole fight); a spot someone stands on is taken: nothing happens
  const PL = obj(d.place);
  if (PL && str(PL.name)) out.place = { name: str(PL.name), turns: f(PL.turns, 'place.turns') || '0' };
  // sustain: its user keeps it up: the zone it leaves, the creatures it places or brings in and the conditions it puts on
  // end when its user is gone (rules.sustain.ends). Without it a lasting effect (a burning field, a blizzard) runs its time
  if (d.sustain === true) out.sustain = true;
  // wallLine: { thick, span }: its area, zone or placed creature is a wall. On the line `thick` yards wide; in a space
  // with inWall, a line `thick` yards thick and `span` yards long (space.inWall decides who is in it)
  const WL = obj(d.wallLine);
  if (WL && f(WL.thick, 'wallLine.thick')) out.wallLine = { thick: f(WL.thick, 'wallLine.thick'), span: f(WL.span, 'wallLine.span') || '0' };
  // consent: used on anyone but its user, that one must agree first (resolve.js consents)
  if (d.consent === true) out.consent = true;
  // sever: location names / groups: the first of them the one it is used on still has is removed for good
  if (words(d.sever).length) out.sever = words(d.sever).map(x => x.toLowerCase());
  // used on a corpse (eating one): the one it is used on must be dead, its corpse in one of these states
  if (words(d.onCorpse).length) out.onCorpse = words(d.onCorpse).map(x => x.toLowerCase());
  // rules.conditions put on the user when it is used (and lands): temporary health from a meal, a stance
  if (words(d.selfCondition).length) out.selfCondition = arr(d.selfCondition).map(x => str(x)).filter(Boolean);
  // drain: { <resource>: formula on {INJURY} }: the user gains that much of the resource from the injury it did
  const DR = obj(d.drain);
  if (DR) { const r = {}; for (const [k, v] of Object.entries(DR)) { const x = f(v, `drain.${k}`); if (x && str(k)) r[str(k)] = x; } if (Object.keys(r).length) out.drain = r; }
  // volley: { count, miss, ground: { radius, turns, condition } }: it strikes `count` times (a formula, dice rolled), each
  // with `miss` % to miss; a miss leaves the ground where it fell a hazard (meteors: burning ground for a round)
  const V = obj(d.volley);
  if (V && f(V.count, 'volley.count')) {
    const G = obj(V.ground);
    // random: each strike falls on someone on the field at random (any side, the user too; no range), from the first
    // `prefer` group anyone is in (formulas on each one's variables: "{WORN_METAL} > 0"), else from everyone
    const PR = arr(V.prefer).map(x => f(x, 'volley.prefer')).filter(Boolean);
    out.volley = { count: f(V.count, 'volley.count'), miss: f(V.miss, 'volley.miss') || '0', ...(V.random === true ? { random: true, prefer: PR } : {}),
      ...(G ? { ground: { radius: f(G.radius, 'volley.ground.radius') || '1', turns: f(G.turns, 'volley.ground.turns') || '1', condition: arr(G.condition).map(x => str(x)).filter(Boolean) } } : {}) };
  }
  // allyHeal: a formula: an area attack's own side caught in it (the user too) is healed that much instead of hit (consecrated ground)
  if (f(d.allyHeal, 'allyHeal')) out.allyHeal = f(d.allyHeal, 'allyHeal');
  // selfDestruct: a corpse state word: the user dies once it is used (an explosion), leaving that corpse ("mist": none)
  if (str(d.selfDestruct)) out.selfDestruct = str(d.selfDestruct).toLowerCase();
  // firstInPath: it travels from the user toward its target and hits the first one not on the user's side in the way
  if (d.firstInPath === true) out.firstInPath = true;
  if (d.fromAbove === true) out.fromAbove = true;
  if (d.passThrough === true) out.passThrough = true;
  if (d.cloneTarget === true) out.cloneTarget = true;
  if (str(d.tailLimb)) out.tailLimb = str(d.tailLimb).toLowerCase();
  const F = obj(d.frag);
  if (F && parseDamageText(F.damage) && f(F.radius, 'frag.radius')) {
    out.frag = { damage: parseDamageText(F.damage), radius: f(F.radius, 'frag.radius'), skill: f(F.skill, 'frag.skill') || '10',
      hits: f(F.hits, 'frag.hits') || '1', defenses: words(F.defenses) };
  }
  const pushes = arr(d.push).map(obj).filter(x => x && f(x.yards, 'push.yards')).map(x => pushOf(x, f, rollOf));
  if (pushes.length) out.push = pushes;
  if (f(d.armorDivisor, 'armorDivisor')) out.armorDivisor = f(d.armorDivisor, 'armorDivisor');
  if (f(d.rof, 'rof')) out.rof = f(d.rof, 'rof');
  if (f(d.recoil, 'recoil')) out.recoil = f(d.recoil, 'recoil');
  if (f(d.acc, 'acc')) out.acc = f(d.acc, 'acc');
  // damage from the margin the attack won by ({MARGIN}), instead of the rules' damageMargin
  if (f(d.damageMargin, 'damageMargin')) out.damageMargin = f(d.damageMargin, 'damageMargin');
  // the resource its damage goes to, instead of HP (a second damage track: the first resource / FP, or one by name)
  if (str(d.track)) out.track = str(d.track);
  // rules.conditions put on the target when it hits (and isn't resisted / saved against)
  if (words(d.condition).length) out.condition = arr(d.condition).map(x => str(x)).filter(Boolean);
  // rules.conditions it ends on what it hits (First Aid stops bleeding): names, "Bleeding*" = every name starting so;
  // endsMax: at most that many (0 = all of them)
  if (words(d.ends).length) out.ends = arr(d.ends).map(x => str(x)).filter(Boolean);
  if (Number(d.endsMax) > 0) out.endsMax = Math.floor(Number(d.endsMax));
  // armor it ignores: off the target's DR, or off its passive Defense number (packs with an armor class)
  if (f(d.armorPierce, 'armorPierce')) out.armorPierce = f(d.armorPierce, 'armorPierce');
  // what it does to the one it hits / is used on, besides damage: HP healed (dice allowed), resources restored
  // ({ <resource>: formula }), woken up when down, the weapon in hand dropped, knocked down (rules.postures.knockdown)
  // heal: dice text such as "2d6" or "1d6+2" (a param's text goes in as written: "heal 2d6")
  if (str(d.heal)) out.heal = str(d.heal);
  const RS = obj(d.restore);
  if (RS) { const r = {}; for (const [k, v] of Object.entries(RS)) { const x = f(v, `restore.${k}`); if (x && str(k)) r[str(k)] = x; } if (Object.keys(r).length) out.restore = r; }
  // damage it deals (the damage effect): [{ dice: "1d8+2" | "3", type: a damage-type effect's name or a type word }].
  // Several on one attack add up (a cold sword: slash damage and cold damage), each with its own type: immunities,
  // resistances and weaknesses count for each part on its own
  const deals = arr(d.deals).map(obj).filter(x => x && str(x.dice)).map(x => ({ dice: str(x.dice), type: str(x.type) }));
  if (deals.length) out.deals = deals;
  if (d.revive === true) out.revive = true;
  // disarm: true (it just drops) or { stat, fallback, mod, immune }: the one hit rolls `stat` ("weapon" = the weapon in its
  // hand; `fallback` without it) to keep hold, and an effect that makes it immune to the condition `immune` names
  // (no-condition Disarmed: Iron Grip) never drops it
  if (d.disarm === true) out.disarm = true;
  else if (obj(d.disarm)) {
    const D = obj(d.disarm);
    out.disarm = { stat: str(D.stat), fallback: str(D.fallback), mod: f(D.mod, 'disarm.mod') || '', immune: str(D.immune) };
  }
  if (d.knockdown === true) out.knockdown = true;
  // the user moves this many yards away from its nearest enemy after using it (a blink, a teleport)
  if (f(d.blink, 'blink')) out.blink = f(d.blink, 'blink');
  // yards added to a melee attack's reach (a long weapon, a whip)
  if (f(d.reachBonus, 'reachBonus')) out.reachBonus = f(d.reachBonus, 'reachBonus');
  const DL = obj(d.deliver);
  if (DL && str(DL.skill)) out.deliver = { skill: str(DL.skill), use: DL.use === 'melee' ? 'melee' : 'ranged', turns: Math.max(0, Math.floor(Number(DL.turns) || 0)), defenses: words(DL.defenses) };
  const SC = obj(d.scale);
  if (SC && f(SC.max, 'scale.max')) out.scale = { max: f(SC.max, 'scale.max'), cost: f(SC.cost, 'scale.cost'), dice: f(SC.dice, 'scale.dice'), add: f(SC.add, 'scale.add'), turns: f(SC.turns, 'scale.turns') };
  const MT = obj(d.maintain);
  if (MT && f(MT.cost, 'maintain.cost')) out.maintain = { cost: f(MT.cost, 'maintain.cost'), every: Math.max(1, Math.floor(Number(MT.every) || 1)), resource: str(MT.resource) };
  const AD = obj(d.asDefense) || (d.asDefense === true ? {} : null);
  if (AD) out.asDefense = { against: words(AD.against).filter(x => ['melee', 'ranged'].includes(x)), perTurn: Math.max(0, Math.floor(Number(AD.perTurn ?? 1) || 0)), action: AD.action === true };
  if (words(d.reaches).length) out.reaches = words(d.reaches);
  // quick readying / reloading (fast-draw, fast-reload): what readying or reloading this weapon costs instead, after a
  // roll when there is one; failing it costs onFailure (default the whole turn) and it isn't readied / reloaded
  for (const k of ['ready', 'reload']) {
    const Q = obj(d[k]);
    if (Q) out[k] = { cost: str(Q.cost) || 'free', roll: rollOf(Q.roll), onFailure: str(Q.onFailure) || 'turn' };
  }
  // shots before it has to be reloaded (a bow, a crossbow: 1), for a ranged weapon whose text says none ("shots 1(2)")
  if (Number(d.shots) > 0) out.shots = String(Math.floor(Number(d.shots)));
  const RC = f(d.resistCap, 'resistCap');
  if (RC) out.resistCap = RC;
  return out;
}

/** One push (knockback, pull, teleport): { yards, dir, who, roll, onFailure, match }. */
export function pushOf(x, f, rollOf) {
  return {
    yards: f(x.yards, 'push.yards'),
    dir: ['away', 'toward', 'teleport'].includes(x.dir) ? x.dir : 'away',
    who: x.who === 'self' ? 'self' : 'target',
    roll: rollOf(x.roll),
    onFailure: ['knockdown', 'stun', 'none'].includes(x.onFailure) ? x.onFailure : 'none',
    match: arr(x.match).map(y => str(y).toLowerCase()).filter(Boolean),
    when: x.when === 'injury' ? 'injury' : 'hit',
  };
}

const DICE_RX = /([+-]?)\s*(\{\s*[A-Za-z_]+\s*\}|\d+)?\s*(?<![A-Za-z_])d\s*(\d+)(?![A-Za-z0-9_])/gi;

/**
 * Dice in a damage modifier ("1d6", "2d6+1", "{N}d6 + 2"): the dice ([{ count: formula, sides }]) and the rest as
 * a flat formula. Dice can only be added (a "-1d6" is dropped and reported).
 */
function splitDice(src, params, where, bad) {
  const dice = [];
  const rest = src.replace(DICE_RX, (all, sign, count, sides) => {
    if (sign === '-') { bad?.push(`${where} "${src}": dice can only be added`); return ' + 0'; }
    const c = count || '1';
    if (formulaError(c, params)) { bad?.push(`${where} "${src}": ${formulaError(c, params)}`); return ' + 0'; }
    if (Number(sides) >= 2) dice.push({ count: c, sides: Number(sides) });
    return ' + 0';
  });
  return { dice, rest: dice.length && /^[\s+0]*$/.test(rest) ? '' : rest };
}

/** A list of definitions, cleaned (bad entries dropped). */
export function normalizeMacroDefs(list, bad = null) {
  return arr(list).map(d => normalizeMacroDef(d, bad)).filter(Boolean);
}

/** name / alias → definition. Later lists win. */
export function macroTable(...lists) {
  const out = new Map();
  for (const list of lists) {
    for (const d of normalizeMacroDefs(list)) {
      for (const a of d.aliases) out.set(a, d);
      out.set(d.name, d);
    }
  }
  return out;
}

/** The arguments written in a macro: its `args`, else its `arg` text split on commas (or spaces when there are none). */
export function macroArgs(m) {
  if (Array.isArray(m?.args)) return m.args.map(str).filter(Boolean);
  const s = str(m?.arg);
  if (!s) return [];
  return (s.includes(',') ? s.split(',') : s.split(/\s+/)).map(str).filter(Boolean);
}

/** "{keyword}" → the text written for that param (case ignored). Unknown {names} are left as they are. */
function fill(template, values) {
  return str(template).replace(/\{\s*([A-Za-z_]+)\s*\}/g, (all, k) => {
    const hit = Object.keys(values).find(p => p.toLowerCase() === k.toLowerCase());
    return hit === undefined ? all : values[hit];
  }).replace(/\s+/g, ' ').trim();
}

/** A formula with the macro's params put in as numbers ({YARDS} → (3)); other variables are kept for later. */
function subst(f, values, def) {
  if (!f) return f;
  return String(f).replace(/\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g, (all, k) => {
    const p = Object.keys(values).find(x => x.toLowerCase() === k.toLowerCase());
    if (p === undefined) return all;
    const v = values[p];
    // dice ("1d6", "2d4+1": a meteor count) go in as dice, rolled when the formula is worked out
    const dice = (x) => /^\s*\d*d\d+\s*([+-]\s*\d+)?\s*$/i.test(String(x ?? '')) ? String(x).replace(/\s+/g, '') : '';
    if (dice(v)) return `(${dice(v)})`;
    const n = Number.isFinite(Number(v)) && v !== '' ? Number(v) : dice(def.defaults?.[p]) ? null : (Number(def.defaults?.[p]) || 0);
    return n === null ? `(${dice(def.defaults[p])})` : `(${n})`;
  });
}
/** Attack fields that hold names or words, not formulas: params are put in as the text written in the macro. */
const TEXT_FIELDS = new Set(['state', 'corpse', 'selfDestruct', 'costSkill', 'severSkill', 'track', 'condition', 'skill', 'use', 'defenses', 'match', 'center', 'hits', 'defended', 'dir', 'who', 'onFailure', 'when', 'against', 'resource', 'stat', 'cost', 'at', 'only', 'endCondition', 'endConditionOn', 'ends', 'immuneConditions', 'fixate', 'conditionOn', 'name', 'text', 'endFight', 'knockdown', 'target', 'behavior', 'fixedOn', 'heal', 'temporaryEnd', 'dice', 'type']);
/** Formula fields with those same names, by their parent field ("frag.skill", "frag.hits" are formulas). */
const FORMULA_IN = { frag: new Set(['skill', 'hits']), scale: new Set(['cost']), maintain: new Set(['cost']) };
/** Every formula in an attack-fields object, params put in (as numbers); text fields get the params' text. */
function substFields(o, values, def, key = '', parent = '') {
  const text = TEXT_FIELDS.has(key) && !FORMULA_IN[parent]?.has(key);
  if (typeof o === 'string') return text ? fill(o, values) : subst(o, values, def);
  if (Array.isArray(o)) return o.map(x => substFields(x, values, def, key, parent));
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, substFields(v, values, def, k, key)]));
  return o;
}

/**
 * The damage parts of an attack's fields (deals), read: { n, sides, add, type, more }. A type that names an effect of
 * kind damage-type ("damage-cold") becomes its type word ("cold"); any other type is kept as written (lower case).
 */
function dealTypes(fields, table) {
  if (!Array.isArray(fields?.deals)) return fields;
  const deals = fields.deals.map(x => {
    const p = parseDamageText(x.dice);
    if (!p) return null;
    const t = str(x.type).toLowerCase();
    const d = t ? table.get(t) : null;
    return { n: p.n, sides: p.sides, add: p.add, type: d?.kind === 'damage-type' ? d.damageType : (t || p.type) };
  }).filter(Boolean);
  return { ...fields, deals };
}

/** Rows whose macros only work on themselves (the sheet's `row`): an ability, one attack. */
const ROW_ONLY = ['ability', 'attack'];

const emptyEffects = () => ({ missing: [], missingFrom: {}, spareAllies: [], blocks: [], passDown: [], noReactions: [], noCrit: false, noAmbush: false, noHeal: false, noTempHp: false, overfill: false, gorge: false, noResurrect: false, noRegrow: false, wrecks: [], surviveSever: [], finalSever: [], finalTrait: '', noHold: false, mustClose: '', holdFast: null, lifeLocations: '', locationCopies: {}, healTaken: [], costRules2: [], backfires: [], summonBonus: [], guards: false, bleedMult: 1, noResist: [], oneHandCrossbow: false, dualCrossbowReload: false, maxChannels: 1, keikaku: false, madScience: false, scrollUsesMult: 1, wandUsesMult: 1, wall: false, solid: false, passesSolid: false, holdsLine: false, readyFree: [], live: [], costRules: [], severRules: [], triggers: [], actions: 0, actionsTimes: 1, actionCosts: [], immune: [], damageTaken: [], mods: {}, damageDice: [], list: [], scoped: [], attackFx: [], immuneExcept: [], cantDeal: [], phase: '', affects: [], body: '', woundMult: {}, woundMultAt: 'base', injuryCaps: [], noWounds: false, noSever: false, critRange: 0, needs: [], locked: [], pools: {}, immuneConditions: [], liveImmune: [], temporary: 0, temporaryEnd: '', dealEffects: [], reloadDown: 0 });

/**
 * What a character's macros do, from its macros ([{ name, arg | args, from }]) and the definitions.
 * `vars`: formula variables of the combatant ({HPMAX}…). Macros with no definition are listed in `unknown`.
 * More arguments than params: the definition applies once per group ({{immunity cold fire}} = immune to both).
 */
export function macroEffects(macros, table, vars = {}) {
  const fx = emptyEffects();
  fx.unknown = [];
  // the effects it has as a whole (a trait's, not a row's): what rows' `needs` look for
  const own = new Set();
  for (const m of Array.isArray(macros) ? macros : []) {
    const name = str(m?.name).toLowerCase();
    const def = table.get(name);
    if (!def) { if (name && !fx.unknown.includes(name)) fx.unknown.push(name); continue; }
    const args = macroArgs(m);
    const size = Math.max(1, def.params.length);
    const groups = [];
    if (!args.length) groups.push([]);
    for (let i = 0; i < args.length; i += size) groups.push(args.slice(i, i + size));
    for (const g of groups) {
      const values = {};
      def.params.forEach((p, i) => { values[p] = g[i] !== undefined ? g[i] : def.defaults[p] ?? ''; });
      // a damage-type param that names a damage-type effect ("damage-cold") is its type word ("cold"): what an attack's
      // damage part is matched on (immune cold, resist cold…)
      for (const p of def.params) {
        if (def.ui?.fields?.[p] !== 'damageType') continue;
        const d = table.get(str(values[p]).toLowerCase());
        if (d?.kind === 'damage-type') values[p] = d.damageType;
      }
      const fv = { ...vars };
      for (const [p, v] of Object.entries(values)) fv[p.toUpperCase()] = Number.isFinite(Number(v)) && v !== '' ? Number(v) : (Number(def.defaults[p]) || 0);
      const ev = (f, d) => { const v = evalFormula(f, fv); return v === null ? d : v; };
      const only = (def.only || []).map(k => fill(k, values).toLowerCase()).filter(Boolean);
      const except = (def.except || []).map(k => fill(k, values).toLowerCase()).filter(Boolean);
      const skills = (def.skills || []).map(k => fill(k, values).toLowerCase()).filter(Boolean);
      const scope = { ...(except.length ? { except } : {}), ...(skills.length ? { skills } : {}) };
      if (def.actions) fx.actions += Math.floor(ev(def.actions, 0));
      if (def.actionsTimes) fx.actionsTimes *= Math.max(0, ev(def.actionsTimes, 1));
      if (def.actionCost) {
        const ac = fill(def.actionCost, values).toLowerCase();
        if (ac) fx.actionCosts.push({ from: str(m?.from) || def.name, only, cost: ac, ...(def.actionCostPerTurn ? { perTurn: def.actionCostPerTurn } : {}), ...(ROW_ONLY.includes(m?.row) && str(m?.from) ? { self: str(m.from) } : {}) });
      }
      for (const t of def.immune) { const k = fill(t, values).toLowerCase(); if (k && !fx.immune.includes(k)) fx.immune.push(k); }
      // below 0: that damage heals it instead (necrotic blood)
      for (const x of def.damageTaken) { const k = fill(x.match, values).toLowerCase(); if (k) fx.damageTaken.push({ match: k, mult: ev(x.mult, 1), from: def.name }); }
      const mods = {}, dice = [];
      for (const [k, f] of Object.entries(def.mods)) mods[k] = ev(f, 0);
      for (const dd of def.damageDice || []) { const n = Math.floor(ev(dd.count, 0)); if (n > 0) dice.push({ n, sides: dd.sides, from: def.name }); }
      // written on an ability or one attack (the sheet's `row`): it is that attack's, never the whole character's
      // (a {{phase}} in a spell's notes doesn't make its caster insubstantial; a condition the spell puts on does)
      // triggers: the character's, wherever the macro is written (a reaction spell on an ability is still its own)
      for (const t of def.on || []) {
        const x = substFields(t, values, def);
        // a use count from a param (block {uses}): a number now
        for (const k of ['perTurn', 'perFight']) if (typeof x[k] === 'string') x[k] = useCount(x[k]);
        // the same effect from several rows of the character (parry from two weapon skills): one trigger, not two.
        // Held ones (a shield's block) and row ones (a spell's own) stay apart: where they are written matters
        const once = !x.held && !ROW_ONLY.includes(m?.row) ? `${def.name}|${g.join(',')}|${x.name}|${x.at}` : '';
        if (once && fx.triggers.some(y => y.once === once)) continue;
        fx.triggers.push({ ...(once ? { once } : {}), ...x, src: str(m?.from) || def.name, ...(ROW_ONLY.includes(m?.row) && str(m?.from) ? { row: str(m.from) } : {}) });
      }
      if (ROW_ONLY.includes(m?.row)) {
        // needs: the row can only be used by one with one of those effects (checked once all its effects are read)
        if (def.needs.length && !fx.needs.some(x => x.name === def.name)) fx.needs.push({ name: def.name, needs: def.needs.map(k => fill(k, values).toLowerCase()).filter(Boolean) });
        if (Object.keys(mods).length || dice.length) fx.scoped.push({ only, ...scope, mods, damageDice: dice, from: def.name, self: str(m.from) });
        if (def.attack && Object.keys(def.attack).length) fx.attackFx.push({ from: str(m?.from), only, name: def.name, fields: dealTypes(substFields(def.attack, values, def), table), self: true });
        if (def.attack?.deals && !fx.dealEffects.includes(def.name)) fx.dealEffects.push(def.name);
        fx.list.push({ name: def.name, args: g, from: str(m?.from), text: def.text ? fill(def.text, values) : '', ...(def.hidden || m?.hidden ? { hidden: true } : {}) });
        continue;
      }
      own.add(def.name);
      for (const x of def.aliases) own.add(x);
      if (def.guards) fx.guards = true;
      if (def.bleedMult > 0) fx.bleedMult *= def.bleedMult;
      for (const k of def.noResist || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.noResist.includes(x)) fx.noResist.push(x); }
      if (def.oneHandCrossbow) fx.oneHandCrossbow = true;
      if (def.dualCrossbowReload) fx.dualCrossbowReload = true;
      if (def.maxChannels > fx.maxChannels) fx.maxChannels = def.maxChannels;
      if (def.keikaku) fx.keikaku = true;
      if (def.madScience) fx.madScience = true;
      if (def.scrollUsesMult > fx.scrollUsesMult) fx.scrollUsesMult = def.scrollUsesMult;
      if (def.wandUsesMult > fx.wandUsesMult) fx.wandUsesMult = def.wandUsesMult;
      if (def.wall) fx.wall = true;
      if (def.solid) fx.solid = true;
      if (def.passesSolid) fx.passesSolid = true;
      if (def.holdsLine) fx.holdsLine = true;
      for (const k of def.readyFree || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.readyFree.includes(x)) fx.readyFree.push(x); }
      for (const k of def.spareAllies || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.spareAllies.includes(x)) fx.spareAllies.push(x); }
      for (const k of def.blocks || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.blocks.includes(x)) fx.blocks.push(x); if (x && def.passDown && !fx.passDown.includes(x)) fx.passDown.push(x); }
      for (const k of def.noReactions || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.noReactions.includes(x)) fx.noReactions.push(x); }
      if (def.noCrit) fx.noCrit = true;
      if (def.critRange) fx.critRange += Math.max(0, Math.floor(ev(def.critRange, 0)));
      if (def.noAmbush) fx.noAmbush = true;
      if (def.noHeal) fx.noHeal = true;
      if (def.noTempHp) fx.noTempHp = true;
      if (def.overfill) fx.overfill = true;
      if (def.gorge) fx.gorge = true;
      if (def.noResurrect) fx.noResurrect = true;
      if (def.noRegrow) fx.noRegrow = true;
      for (const k of def.wrecks || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.wrecks.includes(x)) fx.wrecks.push(x); }
      for (const k of def.surviveSever || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.surviveSever.includes(x)) fx.surviveSever.push(x); }
      for (const k of def.finalSever || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.finalSever.includes(x)) fx.finalSever.push(x); }
      if (def.finalTrait) fx.finalTrait = fill(def.finalTrait, values);
      if (def.noHold) fx.noHold = true;
      if (def.mustClose) fx.mustClose = def.mustClose;
      if (def.holdFast?.stat) fx.holdFast = { stat: fill(def.holdFast.stat, values), mod: fill(def.holdFast.mod || '', values) };
      if (def.lifeLocations) fx.lifeLocations = fill(def.lifeLocations, values).toLowerCase();
      for (const k of def.missing || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.missing.includes(x)) { fx.missing.push(x); if (str(m?.from)) fx.missingFrom[x] = str(m.from); } }
      for (const [k, f] of Object.entries(def.locationCopies || {})) fx.locationCopies[fill(k, values).toLowerCase()] = Math.max(0, Math.floor(ev(f, 0)));
      for (const x of def.healTaken || []) { const k = fill(x.match, values).toLowerCase(); if (k) fx.healTaken.push({ match: k, mult: ev(x.mult, 1), from: def.name }); }
      if (def.costResource) fx.costRules2.push({ only, ...scope, resource: fill(def.costResource, values), from: str(m?.from) || def.name });
      if (def.backfire) fx.backfires.push({ only, ...scope, chance: Math.max(0, ev(def.backfire, 0)), from: str(m?.from) || def.name });
      if (def.summonBonus && Object.keys(def.summonBonus).length) fx.summonBonus.push({ turns: Math.round(ev(def.summonBonus.turns || '0', 0)), hp: Math.round(ev(def.summonBonus.hp || '0', 0)), condition: (def.summonBonus.condition || []).map(x => fill(x, values)), only: (def.summonBonus.only || []).flatMap(x => fill(x, values).split(',')).map(x => x.trim().toLowerCase()).filter(Boolean), from: str(m?.from) || def.name });
      if (def.severMult) fx.severRules.push({ skill: fill(def.severSkill, values).toLowerCase(), types: def.severTypes.map(t => fill(t, values).toLowerCase()), mult: Math.max(0, ev(def.severMult, 1)), from: str(m?.from) || def.name });
      if (def.attackCost) fx.costRules.push({ only, attacks: true, cost: subst(def.attackCost, values, def), from: str(m?.from) || def.name });
      if (def.abilityCost) fx.costRules.push({ only, skill: fill(def.costSkill, values).toLowerCase(), cost: subst(def.abilityCost, values, def), from: str(m?.from) || def.name });
      // mods that count only while its `while` formula is true: read live (macroParts)
      if (def.while) { if (Object.keys(def.mods).length) fx.live.push({ while: subst(def.while, values, def), mods: Object.fromEntries(Object.entries(def.mods).map(([k, f]) => [k, subst(f, values, def)])), only, ...scope, from: str(m?.from) || def.name }); }
      else if (only.length || except.length || skills.length) { if (Object.keys(mods).length || dice.length) fx.scoped.push({ only, ...scope, mods, damageDice: dice, from: def.name }); }
      else {
        for (const [k, v] of Object.entries(mods)) fx.mods[k] = (fx.mods[k] || 0) + v;
        fx.damageDice.push(...dice);
      }
      for (const k of def.immuneExcept || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.immuneExcept.includes(x)) fx.immuneExcept.push(x); }
      for (const k of def.cantDeal || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.cantDeal.includes(x)) fx.cantDeal.push(x); }
      if (def.phase) fx.phase = fill(def.phase, values).toLowerCase();
      for (const k of def.affects || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.affects.includes(x)) fx.affects.push(x); }
      if (def.body) fx.body = fill(def.body, values).toLowerCase();
      for (const [k, f] of Object.entries(def.woundMult || {})) fx.woundMult[fill(k, values).toLowerCase()] = Math.max(0, ev(f, 1));
      if (def.woundMultAt === 'all') fx.woundMultAt = 'all';
      if (def.injuryCap) fx.injuryCaps.push(subst(def.injuryCap, values, def));
      if (def.noWounds) fx.noWounds = true;
      if (def.noSever) fx.noSever = true;
      // fast reload: reloading its weapons costs this many actions less (primary → minor → free)
      if (def.reloadDown) fx.reloadDown += Math.max(0, Math.floor(ev(def.reloadDown, 0)));
      if (def.temporary) { const n = Math.floor(ev(def.temporary, 0)); if (n > 0 && (!fx.temporary || n < fx.temporary)) { fx.temporary = n; fx.temporaryEnd = fill(def.temporaryEnd, values).toLowerCase() === 'die' ? 'die' : 'vanish'; } }
      // with a `while` formula, the immunity holds only while it is true (read live: an old maw's deathless hide)
      for (const k of def.immuneConditions || []) { const x = fill(k, values).toLowerCase(); if (!x) continue; if (def.while) fx.liveImmune.push({ while: subst(def.while, values, def), ...(def.gainWhen ? { gain: subst(def.gainWhen, values, def), fx: def.name } : {}), name: x, from: str(m?.from) || def.name }); else if (!fx.immuneConditions.includes(x)) fx.immuneConditions.push(x); }
      for (const [k, f] of Object.entries(def.pools || {})) fx.pools[k] = (fx.pools[k] || 0) + Math.round(ev(f, 0));
      if (def.attack && Object.keys(def.attack).length) fx.attackFx.push({ from: str(m?.from), only, name: def.name, fields: dealTypes(substFields(def.attack, values, def), table) });
      if (def.attack?.deals && !fx.dealEffects.includes(def.name)) fx.dealEffects.push(def.name);
      const shown = def.text ? fill(def.text, values).replace(/\{\s*([A-Za-z_]+)\s*\}/g, (a, k) => (k.toUpperCase() in fv ? String(fv[k.toUpperCase()]) : a)) : '';
      fx.list.push({ name: def.name, args: g, from: str(m?.from), text: shown, ...(def.hidden || m?.hidden ? { hidden: true } : {}) });
    }
  }
  // what its rows need and it hasn't got (none of the effects a row's `needs` names is its own): those rows are locked
  // (abilityRules.blockedBy refuses an attack or ability with that effect's keyword)
  for (const n of fx.needs) if (!n.needs.some(k => own.has(k))) fx.locked.push(n);
  return fx;
}

/** Home-brew effects of a Roll Dice source character in a fight with these Combat rules. */
export function combatantMacros(ch, rules, vars = {}) {
  const table = macroTable(rules?.macros);
  return macroEffects(ch?.macros, table, vars);
}

/** The words an attack or ability can be matched on: its name, the sheet's text for it, damage type, ability kind and effect. */
export function attackKeywords(w) {
  if (!w) return '';
  // how it reaches: "ranged" / "melee", so `only` lists can name them
  const reach = w.ability && w.use ? w.use : w.ranged === true ? 'ranged' : w.ranged === false ? 'melee' : '';
  // never its name or any notes text: only what it is by rule (damage type, delivery, ability kind and effect) and the
  // effects / {{macros}} written on it (w.keywords, see combatants.js)
  const types = [w.damage?.type, ...(w.damage?.extra || []).map(x => x.type)].map(t => str(t).toLowerCase()).filter(Boolean);
  // the sheet skill it rolls, as one word: "skill-holy-magic", "skill-polearms" (a prayer for the next holy spell)
  const sk = str(w.skillName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const parts = [...types, ...types.flatMap(t => w.typeWords?.[t] || []), w.ability, reach, w.offHand ? 'off-hand' : '', w.unarmed ? 'unarmed' : '', sk ? `skill-${sk}` : '', ...(Array.isArray(w.keywords) ? w.keywords : [])];
  return ` ${parts.map(str).join(' ').toLowerCase().replace(/[^a-z0-9+-]+/g, ' ')} `;
}

/** Damage type → its keywords, from the rules' damage-type effects (damage-cut keywords ["physical"]). */
export function typeKeywordMap(rules) {
  const out = {};
  for (const d of normalizeMacroDefs(rules?.macros)) if (d.kind === 'damage-type' && d.keywords.length) out[d.damageType] = d.keywords;
  return out;
}
/** What `a` can't deal (its cantDeal keywords) that matches attack `w` ('' when it can). */
export function cantDealTo(a, w) {
  const list = formOf(a).cantDeal || [];
  if (!list.length) return '';
  const words = attackKeywords(w);
  return list.find(k => k === '*' || has(words, k)) || '';
}

const has = (words, k) => {
  const phrase = k.replace(/[^a-z0-9+-]+/g, ' ').trim();
  return !!phrase && (phrase === '*' || words.includes(` ${phrase} `));
};

/**
 * What `c` is now: its own macros' form (phase, immunities, wound multipliers, body…), with the form fields of the
 * conditions it has over it (rules.conditions[].phase…: a spell that makes it ethereal for 10 turns). A condition's
 * phase / body / woundMultAt win; lists add up; wound multipliers by type are replaced.
 */
export function formOf(c) {
  const H = c?.homebrew || {};
  const out = {
    phase: H.phase || '', affects: [...(H.affects || [])], immune: [...(H.immune || [])], immuneExcept: [...(H.immuneExcept || [])], cantDeal: [...(H.cantDeal || [])],
    damageTaken: [...(H.damageTaken || [])], woundMult: { ...(H.woundMult || {}) }, woundMultAt: H.woundMultAt || 'base',
    body: H.body || '', noWounds: !!H.noWounds, noSever: !!H.noSever, injuryCaps: [...(H.injuryCaps || [])], reach: 0,
  };
  for (const x of Array.isArray(c?.conditions) ? c.conditions : []) {
    const f = x.form;
    if (!f) continue;
    if (f.phase) out.phase = f.phase;
    if (f.affects) out.affects.push(...f.affects);
    if (f.immune) out.immune.push(...f.immune);
    if (f.immuneExcept) out.immuneExcept.push(...f.immuneExcept);
    if (f.cantDeal) out.cantDeal.push(...f.cantDeal);
    if (f.damageTaken) out.damageTaken.push(...f.damageTaken);
    if (f.woundMult) Object.assign(out.woundMult, f.woundMult);
    if (f.woundMultAt) out.woundMultAt = f.woundMultAt;
    if (f.body) out.body = f.body;
    if (f.noWounds) out.noWounds = true;
    if (f.injuryCap) out.injuryCaps.push(f.injuryCap);
    if (f.reach) out.reach += f.reach;
  }
  return out;
}

/** The phase a combatant is in ('normal' when none). */
export const phaseOf = (c) => formOf(c).phase || 'normal';

/**
 * Do attacks / abilities from `a` (with `w`) reach `t`? Combatants in different phases (insubstantial…) can't touch each
 * other, unless the user's `affects` or the attack's `reaches` names the target's phase ("*" = any). '' when it reaches,
 * else why not.
 */
export function phaseBlock(a, t, w) {
  if (!a || !t || a === t) return '';
  const pa = phaseOf(a), pt = phaseOf(t);
  if (pa === pt) return '';
  const reach = [...formOf(a).affects, ...(w?.hb?.reaches || [])];
  if (reach.includes('*') || reach.includes(pt)) return '';
  return pt !== 'normal' ? `${t.id} is ${pt}` : `${a.id} is ${pa}`;
}

/** The immunity of `t` that matches attack `w` ('' when none). Attacks with one of `t`'s immuneExcept keywords get through. */
export function immunityTo(t, w) {
  const F = formOf(t);
  const list = F.immune;
  if (!list.length) return '';
  const words = attackKeywords(w);
  if (F.immuneExcept.some(k => has(words, k))) return '';
  return list.find(k => k === '*' || has(words, k)) || '';
}

/** Injury multiplier on `t` from its damageTaken entries that match `w`: { mult, why } (mult 1 when none). */
export function damageTakenMult(t, w) {
  const list = formOf(t).damageTaken;
  if (!list.length) return { mult: 1, why: '' };
  const words = attackKeywords(w);
  const hits = list.filter(x => x.match === '*' || has(words, x.match));
  return { mult: hits.reduce((m, x) => m * x.mult, 1), why: hits.map(x => `${x.from} ${x.match}`).join(', ') };
}

/**
 * Is `t` immune to condition `name` (home-brew immuneConditions; a `while` one only while its formula holds now)?
 * `vars`: its formula variables (formulaVars). nameMatches: the condition name matcher ("Bleeding*").
 */
export function immuneToCondition(t, name, vars, nameMatches) {
  if (nameMatches(t?.homebrew?.immuneConditions, name)) return true;
  return (t?.homebrew?.liveImmune || []).some(x => nameMatches([x.name], name) && liveOn(t, x, vars));
}

/**
 * Is a live immunity on now? Without `gain` while its `while` holds; with one it is a latch (t.latches): on once `gain`
 * holds, off once `while` doesn't, and in between as it was.
 */
function liveOn(t, x, vars) {
  const holds = (evalFormula(x.while, vars) || 0) !== 0;
  if (!x.gain) return holds;
  const k = `${x.from}|${x.name}`;
  const L = (t.latches ||= {});
  if (L[k] && !holds) L[k] = false;
  else if (!L[k] && holds && (evalFormula(x.gain, vars) || 0) !== 0) L[k] = true;
  return !!L[k];
}

/** Bring t's latches up to date with `vars` (its variables at one moment: the Health before a change, then after). */
export function updateLatches(t, vars) {
  for (const x of t?.homebrew?.liveImmune || []) if (x.gain) liveOn(t, x, vars);
}

/** Does no healing reach `t` (home-brew noHeal)? Logged once per heal by the caller. */
export const healBlocked = (t) => t?.homebrew?.noHeal === true;

/** Home-brew healTaken: what heals of these keywords do to `t` (× mult; below 0 the heal hurts instead). */
export function healTakenMult(t, w) {
  const list = Array.isArray(t?.homebrew?.healTaken) ? t.homebrew.healTaken : [];
  const words = attackKeywords(w);
  const hits = list.filter(x => x.match === '*' || has(words, x.match));
  return { mult: hits.reduce((m, x) => m * x.mult, 1), why: hits.map(x => `${x.from} ${x.match}`).join(', ') };
}

const ALL_COVERS = ['attack', 'defense', 'skill', 'resist', 'reaction'];
const modOf = (mods, stat) => (Number(mods?.[stat]) || 0) + (ALL_COVERS.includes(stat) ? Number(mods?.all) || 0 : 0);
/** Does an `only` list match attack `w`? ([] = always; no attack = only unscoped ones count). */
export const onlyMatches = (only, w) => !only?.length || (!!w && only.some(k => has(attackKeywords(w), k) || isNamed(k, w)));
/**
 * An `only` entry that is the attack's whole name, or its item's ("dagger" for the Dagger: a Quick-Draw (Dagger) trait
 * picks that weapon). Never a word inside a name: "attack" doesn't match "Sword of Attack", "fire" not "Sword of Fire".
 */
const isNamed = (k, w) => { const n = weaponKeyOf(k); return !!n && (n === weaponKeyOf(w?.name) || (!!w?.item && n === weaponKeyOf(w.item))); };

/** Is attack `w` the row `name` (a macro written on it): its own name, the start of it, or its item. */
export function isRow(name, w) {
  const a = weaponKeyOf(name), b = weaponKeyOf(w?.name);
  if (!a || !w) return false;
  return a === b || b.startsWith(`${a} `) || (!!w.item && weaponKeyOf(w.item) === a);
}
const weaponKeyOf = (s) => str(s).toLowerCase().replace(/(attack|damage)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
/** Does a scoped macro entry count for attack `w`? (its `only`, and the row it is written on) */
const scopeHits = (x, w) => !!w && onlyMatches(x.only, w) && notExcepted(x, w) && (!x.self || isRow(x.self, w));
/** A scoped entry's `except` (keywords it never counts for) and `skills` (the sheet skills it counts for) allow `w`. */
export const notExcepted = (x, w) => (!x?.except?.length || !w || !x.except.some(k => has(attackKeywords(w), k)))
  && (!x?.skills?.length || (!!w && x.skills.includes(str(w.skillName).toLowerCase())));
/** Does effect entry `x` ({ only, except, skills }) count for attack / ability `w`? */
export const scopeMatches = (x, w) => onlyMatches(x?.only, w) && notExcepted(x, w);

/**
 * An always-on modifier from macros (`all` covers attack, defense, skill and resist), plus the scoped ones
 * (`only`) that match attack `w`, plus the fight's situations (c.situations, set by applySituations), as named parts
 * ([{ label, n }], zeros left out), for the roll's shown math.
 */
export function macroParts(c, stat, w = null) {
  const out = [];
  const add = (label, n) => { if (n) out.push({ label, n }); };
  add('effects', modOf(c?.homebrew?.mods, stat));
  // effects whose mods count while a formula is true (a duelist with the off-hand empty)
  for (const x of c?.homebrew?.live || []) {
    if (x.only?.length && !onlyMatches(x.only, w)) continue;
    if ((x.except?.length || x.skills?.length) && (!w || !notExcepted(x, w))) continue;
    const v = { ...formulaVars(c), HANDS_USED: handsUsed(c) };
    if (!(evalFormula(x.while, v) || 0)) continue;
    add(x.from, (x.mods[stat] ? Math.round(evalFormula(x.mods[stat], v) ?? 0) : 0) + (ALL_COVERS.includes(stat) && x.mods.all ? Math.round(evalFormula(x.mods.all, v) ?? 0) : 0));
  }
  for (const x of c?.homebrew?.scoped || []) if (scopeHits(x, w)) add(x.from || 'effects', modOf(x.mods, stat));
  for (const x of w?.ammoScoped || []) if (scopeHits(x, w)) add(x.from || 'ammo', modOf(x.mods, stat)); // the loaded ammo's (ammo.js)
  for (const x of c?.situations || []) if (onlyMatches(x.only, w)) add(x.name || 'situation', modOf(x.mods, stat));
  // low-FP effects (rules.fatigue), except on what fatigue.exempt names (Core: spells)
  if (!(w && c?.fatigue?.exempt?.length && onlyMatches(c.fatigue.exempt, w))) add(c?.fatigue?.bands?.length ? String(c.fatigue.bands.join(', ')) : 'fatigue', modOf(c?.fatigue?.mods, stat));
  return out;
}

/**
 * The level of ability / attack `w` of `c` as formulas see it ({LEVEL}): its sheet value plus the always-on macro
 * `mods.skill` (and `all`) that apply to it. Passing conditions, situations and fatigue are left out.
 */
export function levelOf(c, w) {
  let v = Number(w?.skill) || 0;
  v += modOf(c?.homebrew?.mods, 'skill');
  for (const x of c?.homebrew?.scoped || []) if (scopeHits(x, w)) v += modOf(x.mods, 'skill');
  for (const x of w?.ammoScoped || []) if (scopeHits(x, w)) v += modOf(x.mods, 'skill');
  return v;
}

/** Damage dice from scoped macros that match attack `w`. */
export const scopedDice = (c, w) => [...(c?.homebrew?.scoped || []), ...(w?.ammoScoped || [])].filter(x => scopeHits(x, w)).flatMap(x => x.damageDice || []);

/**
 * Action economy cost override from effects (e.g. double-spells -> 'minor' for spells), or ''. For other actions than
 * attacks and abilities, an effect whose `only` names the action's effect (ready, reload, posture…) changes its cost
 * (quick draw: ready → minor).
 */
export function actionCostFor(c, eff, w = null) {
  return actionCostRule(c, eff, w)?.cost || '';
}

/**
 * The effect entry that sets what this action costs (the last that matches), or null. One with `perTurn` counts only
 * while its uses this turn (c.costUses, by its source) are fewer.
 */
export function actionCostRule(c, eff, w = null) {
  if (!c || !eff?.effect) return null;
  const use = ['attack', 'ability'].includes(eff.effect);
  let hit = null;
  for (const x of c?.homebrew?.actionCosts || []) {
    if (x.perTurn && (Number(c.costUses?.[x.from]) || 0) >= x.perTurn) continue;
    if (!use) { if (x.only?.includes(eff.effect)) hit = x; continue; }
    if (w ? (onlyMatches(x.only, w) && (!x.self || isRow(x.self, w))) : !x.only?.length) hit = x;
  }
  return hit;
}

/** An action paid at an effect's per-turn cost: one of its uses this turn (back with n -1: the step was skipped). */
export function countCostUse(c, rule, n = 1) {
  if (!c || !rule?.perTurn) return;
  c.costUses = { ...(c.costUses || {}), [rule.from]: Math.max(0, (Number(c.costUses?.[rule.from]) || 0) + n) };
}

/** How many hands `c` has full right now (a two-handed item fills both): {HANDS_USED}. */
export function handsUsed(c) {
  return (Array.isArray(c?.held) ? c.held : []).reduce((n, h) => n + (Number(c?.itemHands?.[norm(h)]) === 2 ? 2 : 1), 0);
}

/** The attack fields that apply to weapon / ability `w` of a combatant (macros written on it, or with a matching `only`). */
export function attackFieldsFor(fx, w, sameName) {
  const out = {};
  for (const x of fx?.attackFx || []) {
    const mine = x.from && (sameName(x.from, w.name) || isRow(x.from, w));
    // written on one row (an ability, an attack): that row only, and its `only` too
    if (x.self ? !(mine && onlyMatches(x.only, w)) : !(mine || (x.only.length && onlyMatches(x.only, w)))) continue;
    // lists add up (two effects that each put on or end a condition); the rest: the later one wins
    for (const [k, v] of Object.entries(x.fields)) out[k] = ['push', 'condition', 'ends', 'deals'].includes(k) && out[k] ? [...out[k], ...v] : v;
  }
  return out;
}

/** Short text of a combatant's macros for the LLM / log, e.g. "haste (actions ×2), immunity cold". */
export function macroSummary(c) {
  // a hidden effect (The Ritual, Divinity) is never told
  return (c?.homebrew?.list || []).filter(x => !x.hidden).map(x => `${x.name}${x.args.length ? ` ${x.args.join(' ')}` : ''}${x.text ? ` (${x.text})` : ''}`).join(', ');
}

export { formulaVars };

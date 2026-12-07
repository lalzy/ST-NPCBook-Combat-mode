import { norm } from '../core/text.js';
import { inReach, dist, nearestOpponent, spaceBlocks } from './geometry.js';
import { fxOf, aimOf, helpfulOf, canDefend } from './effects.js';
import { packOf } from './system.js';
import { signed } from '../core/text.js';
import { evalFormula, formulaVars } from '../core/formula.js';
import { posturesOn } from './posture.js';
import { attackKeywords, onlyMatches } from './homebrew.js';

/** Effect for an action id: from the rules' actions (the posture action when the rules have postures). null = no such action. */
export function effectOf(rules, id) {
    const a = (rules.actions || []).find(x => x.id === id);
    if (a) return { ...a, effect: a.effect, skill: a.skill };
    // changing posture (rules.postures): the posture is named in the step
    if (id === POSTURE_ACTION && posturesOn(rules)) return { effect: 'posture', skill: '', posture: '' };
    return null;
}

/** Every action id a fight offers: the rules' actions (and the posture action when the rules have postures). */
export function allActionIds(rules) {
    const own = (rules.actions || []).map(a => a.id);
    return [...own, ...(posturesOn(rules) && !own.includes(POSTURE_ACTION) ? [POSTURE_ACTION] : [])];
}

/** What the action menu calls an action: its rules label, else its id. */
export function actionLabel(rules, id) {
    const a = (rules.actions || []).find(x => x.id === id);
    return a?.label || (id === POSTURE_ACTION ? 'Posture' : id);
}

/** The action id for changing posture (only there when the rules have postures). */
export const POSTURE_ACTION = 'posture';

const tokens = (s) => norm(s).split(' ').filter(t => t.length > 2);

/** Whole-word containment: every word of `small` appears, in order and next to each other, in `big` (both normed). */
const holds = (big, small) => !!small && (` ${big} `).includes(` ${small} `);

/**
 * Name lookup, case ignored, best match first:
 * exact name → a name written whole inside the asked text (longest name wins) → the asked text written whole inside a name
 * (shortest name wins) → plain substring either way → the most shared words (fewest extra words breaks a tie).
 * List order only breaks ties of equal quality.
 */
export function fuzzy(list, name, key = 'name') {
    if (!name || !Array.isArray(list) || !list.length) return null;
    const n = norm(name);
    if (!n) return null;
    const named = list.map((x, i) => ({ x, i, k: norm(x?.[key]) })).filter(e => e.k);
    const best = (arr, score) => arr.length ? arr.map(e => ({ e, s: score(e) })).sort((a, b) => b.s - a.s || a.e.i - b.e.i)[0].e.x : null;
    const exact = named.find(e => e.k === n);
    if (exact) return exact.x;
    const inAsked = named.filter(e => holds(n, e.k));
    if (inAsked.length) return best(inAsked, e => e.k.length);
    const inName = named.filter(e => holds(e.k, n));
    if (inName.length) return best(inName, e => -e.k.length);
    const sub = named.filter(e => e.k.includes(n) || n.includes(e.k));
    if (sub.length) return best(sub, e => (n.includes(e.k) ? e.k.length : -e.k.length));
    const want = tokens(n);
    const shared = named.map(e => ({ ...e, t: tokens(e.k) })).map(e => ({ ...e, hit: e.t.filter(t => want.includes(t)).length })).filter(e => e.hit > 0);
    if (shared.length) return best(shared, e => e.hit * 100 - (e.t.length - e.hit));
    return null;
}

export const findWeapon = (c, name) => fuzzy(c.weapons, name);
export const findSkill = (c, name) => fuzzy(c.skills, name);

/** What an attack option costs (abilities only), in its resource (see pool). */
export const fpCost = (w) => Math.max(0, Number(w?.cost) || 0);

/**
 * Everything one use of `w` spends: [{ resource, cost }]. An ability's cost in its resource, plus what an item
 * attack uses up (w.uses: its ammo and the resource pools of its Consumes blocks).
 */
export const costsOf = (w) => [
    ...(fpCost(w) ? [{ resource: w.resource, cost: fpCost(w) }] : []),
    ...(Array.isArray(w?.uses) ? w.uses : []).filter(u => u && Number(u.cost) > 0).map(u => ({ resource: u.resource, cost: Number(u.cost), ...(u.ammo ? { ammo: true } : {}) })),
];

/**
 * One of a combatant's resources (FP, mana, spell slots… from the sheet's rules): { name, cur, max, set(v) }.
 * The first resource is c.fp / c.maxFp; others live in c.pools. No name, or one it doesn't have: the first.
 */
export function pool(c, name) {
    const n = String(name || '').trim().toLowerCase();
    const other = n && Array.isArray(c?.pools) ? c.pools.find(p => p.name.toLowerCase() === n) : null;
    if (other) return { name: other.name, cur: Number(other.cur) || 0, max: Number(other.max) || 0, set: (v) => { other.cur = v; }, ...(other.kind ? { kind: other.kind } : {}) };
    // HP itself (an item that costs health to use); the first resource keeps its own name
    if (n && n !== String(c?.fpName || 'FP').toLowerCase() && (n === 'hp' || n === String(c?.hpName || '').toLowerCase())) {
        return { name: 'HP', cur: Number(c?.hp) || 0, max: Number(c?.maxHp) || 0, hp: true, set: (v) => { c.hp = v; } };
    }
    return { name: c?.fpName || 'FP', cur: Number(c?.fp) || 0, max: Number(c?.maxFp) || 0, set: (v) => { c.fp = v; } };
}

/** Whether `c` can pay for `w`. Resources that aren't tracked (max 0) can always pay. */
export const canAfford = (c, w, st = null) => !shortOf(c, w, st);

/** The first resource `c` lacks to use `w`: { pool, need } (need = all `w` takes from it), or null when it can pay. */
export function shortOf(c, w, st = null) {
    const need = new Map();
    for (const x of costsOf(w)) {
        const p = pool(c, x.resource);
        const k = p.name.toLowerCase();
        need.set(k, { pool: p, need: (need.get(k)?.need || 0) + x.cost });
    }
    for (const { pool: p, need: n } of need.values()) {
        if (!(p.max > 0)) continue;
        const floor = p.name === (c?.fpName || 'FP') ? fpFloor(st, c) : 0;
        if (p.hp ? p.cur - n <= floor : p.cur - n < floor) return { pool: p, need: n };
    }
    return null;
}

/** The lowest the first resource (FP) can be spent down to: the rules' fatigue.min ('' = 0). */
export function fpFloor(st, c) {
    const f = st?.rules?.fatigue?.min;
    if (!f) return 0;
    const v = evalFormula(f, formulaVars(c));
    return v === null ? 0 : Math.min(0, Math.floor(v));
}


// ── weapons in hand, defenses a turn ───────────────────────────────────

/** A weapon's own name, without "attack", "swing"… and brackets: "Broadsword Swing" → "broadsword". */
export const weaponKey = (name) => norm(String(name || '').replace(/\b(attack|damage)\b/gi, ' ').replace(/[()]/g, ' '));
const sameWeapon = (a, b) => { const x = weaponKey(a), y = weaponKey(b); return !!x && !!y && (x === y || x.includes(y) || y.includes(x)); };

/** Weapons in hand are tracked (the rules' held.weapons > 0). */
export const heldOn = (rules) => Number(rules?.held?.weapons) > 0;

/** Is weapon `w` ready to use? Abilities, attacks named in held.free (punch, kick…) and held weapons are. */
export function isReady(rules, c, w) {
    if (!w || w.ability) return true;
    // unarmed needs a free hand when the rules say so (rules.held.unarmedNeedsHand: no kicks)
    if (w.unarmed && rules.held?.unarmedNeedsHand) return freeHands(rules, c) > 0;
    // free of the hands: the rules' (held.free), or the character's own effects' (readyFree: a juggler's throws)
    const free = isReadyFree(rules, w) || (!!c?.homebrew?.readyFree?.length && onlyMatches(c.homebrew.readyFree, w));
    // every hand crippled or gone (hit locations that hold things): only attacks named in held.free still work
    if (c?.handsGone && !free) return false;
    if (!heldOn(rules)) return true;
    if (free) return true;
    return (c.held || []).some(h => sameWeapon(h, w.name) || (!!w.item && norm(h) === norm(w.item)));
}

/**
 * Hands `c` has free now: its working hands (rules.held.hands, else 2; fewer when hit locations that hold things are
 * crippled or gone: c.handsLeft) less what it holds (a two-handed item takes both). Without hands counting, a held
 * weapon takes one.
 */
export function freeHands(rules, c) {
    if (c?.handsGone) return 0;
    const n = Math.min(Number(rules.held?.hands) || 2, Number.isFinite(c?.handsLeft) ? c.handsLeft : Infinity);
    if (!heldOn(rules)) return n;
    const handsOfItem = (name) => (Number((c?.itemHands || {})[norm(name)]) === 2 ? 2 : 1);
    const used = c?.inHand && Number(rules.held?.hands) > 0
        ? (c.inHand.primary ? handsOfItem(c.inHand.primary) : 0) + (c.inHand.off ? 1 : 0)
        : (c?.held || []).length;
    return Math.max(0, n - used);
}

/**
 * Counting hands (held.hands > 0): a defense that comes from a weapon (a parry) needs that weapon in hand. Only weapons
 * are held: a defense from any other item (a shield's block, armor) works without it.
 */
export function defenseInHand(rules, c, d) {
    if (!heldOn(rules) || !(Number(rules.held?.hands) > 0) || !d?.item || d.ability) return true;
    const weapon = (c.weapons || []).some(w => !w.ability && norm(w.item || w.name) === norm(d.item));
    if (!weapon) return true;
    return (c.held || []).some(h => norm(h) === norm(d.item));
}

/** The weapons a combatant starts with in hand: its best `held.weapons` inventory weapons. */
export function startHeld(rules, c) {
    if (!heldOn(rules)) return [];
    const inv = c.weapons.filter(w => !w.ability && !isReadyFree(rules, w)).sort((a, b) => b.skill - a.skill);
    const out = [];
    for (const w of inv) if (out.length < rules.held.weapons && !out.some(h => sameWeapon(h, w.name))) out.push(w.name);
    return out;
}
/** Always ready: an unarmed attack (the sheet says so), a natural one (a condition's: a bear's claws), or one whose keywords (its effects) match a held.free word. */
export const isReadyFree = (rules, w) => !!w?.unarmed || !!w?.natural || (rules.held?.free || []).some(f => attackKeywords(w).includes(` ${norm(f)} `));

/** The weapon a defense entry uses ("Parry (Axe)" → the Axe), when that is one of `c`'s weapons. */
export function defenseWeapon(c, d) {
    const m = /\(([^)]+)\)/.exec(d?.name || '');
    if (!m) return null;
    return c.weapons.find(w => !w.ability && sameWeapon(w.name, m[1])) || null;
}

/** Which of the pack's defense names a defense entry is ("Parry (Axe)" → "parry"). */
export function defenseKind(pack, d) {
    if (d?.def) return norm(d.def); // the sheet says which one it is
    const n = norm(d?.name || '');
    return (pack?.defense?.names || []).find(k => n.split(' ').includes(norm(k)) || n.startsWith(norm(k))) || n;
}

/** Modifier for using a defense again past its limit this turn (pack defense.again), 0 within it; null = not allowed. */
export function againMod(pack, c, d) {
    const kind = defenseKind(pack, d);
    if (d?.ability) return d.perTurn && (Number(c.defUsed?.[kind]) || 0) >= d.perTurn ? null : 0;
    const limit = pack?.defense?.perTurn?.[kind];
    if (limit === undefined) return 0;
    const used = Number(c.defUsed?.[kind]) || 0;
    if (used < limit) return 0;
    const step = pack.defense.again?.[kind];
    return step === undefined ? null : step * (used - limit + 1);
}

/**
 * The defenses `c` can use right now against attack `w`: the ones that work against it (allowedDefenses),
 * that it can still use this turn (pack defense.perTurn) and whose weapon is in hand; none when it can't defend.
 */
export function usableDefenses(st, c, w) {
    if (!canDefend(c)) return [];
    const pack = packOf(st);
    return allowedDefenses(c, w, pack).filter(d => againMod(pack, c, d) !== null && defenseInHand(st.rules, c, d) && (() => { const dw = defenseWeapon(c, d); return !dw || isReady(st.rules, c, dw); })());
}

/**
 * Actions a turn: 1, plus extra actions from home-brew macros on the sheet ({{extra-turn}}…), plus haste effects,
 * all multiplied by the macros' actionsTimes ({{haste}} defined as actionsTimes "2" doubles them).
 */
export function actionsOf(c) {
    const haste = (Array.isArray(c?.conditions) ? c.conditions : []).filter(x => x.kind === 'haste').reduce((s, x) => s + (Number(x.mod) || 0), 0);
    const times = Number.isFinite(Number(c?.actionsTimes)) && c?.actionsTimes !== null && c?.actionsTimes !== undefined ? Number(c.actionsTimes) : 1;
    return Math.max(1, Math.floor((1 + (Number(c?.extraTurns) || 0) + haste) * times));
}

/**
 * Weapon to use when none was named: memory, the one this combatant used last (lastWeapon). With none used yet,
 * the first one in hand, else the first weapon on its sheet. No weighing of reach or skill. Only a combatant with
 * no weapons at all falls back to a harmful ability.
 */
export function pickWeapon(c) {
    const weapons = c.weapons.filter(w => !w.ability && fxOf(w) === 'damage');
    const mem = c.lastWeapon ? weapons.find(w => w.name === c.lastWeapon) : null;
    if (mem) return mem;
    const held = weapons.find(w => (c.held || []).some(h => sameWeapon(h, w.name) || (!!w.item && norm(h) === norm(w.item))));
    if (held || weapons.length) return held || weapons[0];
    const harmful = c.weapons.filter(w => fxOf(w) === 'damage' && aimOf(w) !== 'ally' && aimOf(w) !== 'self');
    return harmful.find(w => canAfford(c, w)) || harmful[0] || null;
}

/**
 * Ability to use when "cast" names none: the one used last (lastAbility), else an affordable one that fits the target
 * (harmful on a reachable opponent first, else a helpful one on self), falling back to a weapon.
 */
/**
 * Does ability `w` fit ability action `act` (its `kinds` / `notKinds`: Core's Spell takes spells, its Ability the rest)?
 * No action, or one without kinds: every ability fits.
 */
export function fitsAbility(act, w) {
    if (!w?.ability) return false;
    // Item consumables/scrolls/wands belong under the dedicated "Use item" action, not generic Ability/Spell
    if (act && w.item && act.effect === 'ability') return false;
    const k = String(w.ability).trim().toLowerCase();
    if (act?.kinds?.length && !act.kinds.includes(k)) return false;
    if (act?.notKinds?.length && act.notKinds.includes(k)) return false;
    if (act?.onlyEffects?.length || act?.notEffects?.length) {
        const effNames = new Set([
            ...(Array.isArray(w.effects) ? w.effects.map(e => String(e?.name ?? e ?? '').trim().toLowerCase()) : []),
            ...(Array.isArray(w.hb?.list) ? w.hb.list.map(e => String(e?.name ?? e ?? '').trim().toLowerCase()) : []),
            ...String(w.effectText || '').split(/[;,]/).map(s => s.trim().toLowerCase().split(/\s+/)[0]),
        ].filter(Boolean));
        if (act.onlyEffects?.length && !act.onlyEffects.some(n => effNames.has(String(n).toLowerCase()))) return false;
        if (act.notEffects?.length && act.notEffects.some(n => effNames.has(String(n).toLowerCase()))) return false;
    }
    return true;
}

/** The abilities `c` has for ability action `act` (all of them without one). */
export const abilitiesFor = (c, act = null) => (c?.weapons || []).filter(w => fitsAbility(act, w));

/**
 * Usable inventory items for the "Use item" action:
 *  - Any consumable / scroll / potion / wand / bomb ability (`w.ability && w.item`) with uses remaining
 *  - Plus, for Jugglers (`readyFree` includes `skill-throwing`), any throwing weapon with qty remaining (no need to equip)
 */
export function usableItemsFor(c) {
    const isJuggler = (c?.homebrew?.readyFree || []).some(k => String(k).toLowerCase() === 'skill-throwing');
    return (c?.weapons || []).filter(w => {
        const hasUses = !(w.uses || []).some(u => pool(c, u.resource).cur < (Number(u.cost) || 1));
        if (!hasUses) return false;
        if (w.ability && w.item) return true;
        if (isJuggler && !w.ability && String(w.skillName || '').toLowerCase() === 'throwing') return true;
        return false;
    });
}

export function pickAbility(st, c, t, act = null) {
    // memory first: the ability this combatant used last, while it can still pay for it (and it fits the action)
    const mem = c.lastAbility ? c.weapons.find(w => fitsAbility(act, w) && w.name === c.lastAbility && canAfford(c, w)) : null;
    if (mem) return mem;
    const abil = c.weapons.filter(w => fitsAbility(act, w) && canAfford(c, w));
    const best = (list) => list.reduce((b, w) => (!b || w.skill > b.skill ? w : b), null);
    const opp = t && t.side !== c.side ? t : nearestOpponent(st, c);
    const harmful = abil.filter(w => !helpfulOf(w) && (!opp || inReach(c, w, opp)));
    return best(harmful) || best(abil.filter(helpfulOf)) || best(abil) || pickWeapon(c);
}

/** "block", "block shield", "parry broadsword" → the defender's matching defense entry. */
export function findDefense(c, action, arg) {
    const kind = action ? norm(action) : null;
    const pool = kind && kind !== 'none' ? c.defenses.filter(d => (d.def ? norm(d.def) === kind : norm(d.name).includes(kind))) : c.defenses;
    if (!pool.length) return null;
    if (arg) {
        const hit = fuzzy(pool, arg);
        if (hit) return hit;
    }
    return kind ? pool.reduce((b, d) => (!b || d.value > b.value ? d : b), null) : null;
}

/**
 * The defenses `c` may use against attack `w`: the ability's own "defended by" list, else the pack's list for
 * melee / ranged attacks (defense.against), else all of them. Names match by word ("parry" → "Parry (Axe)").
 */
export function allowedDefenses(c, w, pack = null) {
    const own = Array.isArray(w?.defendWith) && w.defendWith.length ? w.defendWith : null;
    const list = own || pack?.defense?.against?.[w?.ranged ? 'ranged' : 'melee'] || null;
    // abilities used as a defense: by their own against list (melee / ranged; [] = both)
    const abil = c.defenses.filter(d => d.ability && (!d.against?.length || d.against.includes(w?.ranged ? 'ranged' : 'melee')));
    const plain = c.defenses.filter(d => !d.ability);
    if (!list) return [...plain, ...abil];
    return [...plain.filter(d => list.some(n => (d.def ? norm(d.def) === norm(n) : norm(d.name).split(' ').includes(norm(n)) || norm(d.name).startsWith(norm(n))))), ...abil];
}

/** The best defense, of all (or of `list`). */
export function bestDefense(c, list = null) {
    return (list || c.defenses).reduce((b, d) => (!b || d.value > b.value ? d : b), null);
}

export function describeWeapon(w) {
    const bits = [
        w.ability || '',
        w.ability ? fxDesc(w) : '',
        w.ability && aimOf(w) !== 'enemy' ? `on ${aimOf(w)}` : '',
        w.hits === 'direct' ? 'no defense' : '',
        w.resist ? (w.dc !== null && w.dc !== undefined && w.dc !== '' ? `${w.resist} save DC ${w.dc}${w.save === 'half' ? ' (half damage on a save)' : ''}` : `resisted by ${w.resist}`) : '',
        w.ranged ? (w.range >= 1000 ? 'any range' : `range ${w.range}`) : `reach ${w.reach}`,
        fpCost(w) ? `${fpCost(w)} ${w.resource || 'FP'}` : '',
        ...(Array.isArray(w.uses) ? w.uses : []).map(u => `uses ${u.cost} ${u.resource}`),
        w.hits === 'auto' && !w.ability ? 'always hits' : '',
        fxOf(w) === 'damage' && !w.damage && !w.hb?.deals?.length ? 'no damage linked' : '',
        ...hbText(w),
    ].filter(Boolean);
    return `${w.name} (${bits.join(', ')})`;
}

/** What a weapon's macro attack fields add, in a few words (area, fragments, pushes, energy, two-step…). */
function hbText(w) {
    const H = w.hb || {};
    const n = (f) => { const v = evalFormula(f, { N: 0, LEVEL: Number(w.skill) || 0 }); return v === null ? '?' : Math.round(v * 10) / 10; };
    return [
        H.area ? `area ${n(H.area.radius)} yd${H.area.center === 'self' ? ' around the user' : ''}` : '',
        H.frag ? `fragments ${n(H.frag.radius)} yd` : '',
        ...(H.push || []).map(p => `${p.dir === 'toward' ? 'pulls' : p.dir === 'teleport' ? 'teleports' : 'pushes'} ${p.who === 'self' ? 'the user' : 'the target'}`),
        H.scale ? `power 0-${n(H.scale.max)} ("power N" spends more for more effect)` : '',
        w.anywhere ? `can target a spot ("cast ${w.name} <yd> yd": that many yards from the user toward the nearest foe; "… <yd> yd toward <id>": toward that one)` : '',
        w.multi ? `charges ${n(w.multi)} a cast (one target a charge: "cast ${w.name} at <id>, <id>, …")` : '',
        H.deliver ? `two steps: cast to charge it, then use it again to ${H.deliver.use === 'melee' ? 'touch' : 'throw'} it with ${H.deliver.skill}` : '',
        H.asDefense ? 'can be used as a defense' : '',
        w.rof > 1 ? `RoF ${w.rof}${w.pellets ? `×${w.pellets}` : ''}` : '',
        H.reaches?.length ? `reaches ${H.reaches.join(', ')}` : '',
    ];
}

/** What an ability does, in a few words: its damage, else its effect note. */
export function fxDesc(w) {
    const dice = (d) => (d ? (Number(d.n) > 0 ? `${d.n}d${d.sides || 6}${signed(d.add)}` : `${Number(d.add) || 0}`) : '?');
    if (fxOf(w) === 'damage') return [w.damage, ...(w.hb?.deals || [])].filter(Boolean).map(d => `${dice(d)} ${d.type || ''}`.trim()).join(' + ') || 'damage';
    return w.effect ? `effect: ${w.effect}` : 'effect up to the narration';
}

/** Inventory weapons vs abilities (spells, psionics, powers…). */
export const weaponsOnly = (c) => c.weapons.filter(w => !w.ability);
export const abilitiesOnly = (c) => c.weapons.filter(w => w.ability);

export function reachText(c, w, t) {
    const why = spaceBlocks(c, w, t);
    return `${t.id} is ${dist(c, t)} yd away, ${w.ranged ? `range ${w.range}` : `reach ${w.reach}`}${why ? `, ${why}` : ''}`;
}

// ── resources shown counting up (rules.countUp) ────────────────────────

/** Is resource `name` shown counting up (rules.countUp: what was used, e.g. Fatigue gained) rather than what is left? */
export function countsUp(rules, name, c = null) {
    const list = (rules?.countUp || []).map(x => String(x).toLowerCase());
    const n = String(name || '').toLowerCase();
    if (!list.length || !n) return false;
    // "FP" in the list stands for the first resource, whatever the sheet calls it
    return list.includes(n) || (list.includes('fp') && !!c && n === String(c.fpName || 'FP').toLowerCase());
}
/** What a resource shows: what is left ("FP 9/15"), or what was used ("Fatigue 6/15") when it counts up. */
export function shownValue(rules, name, cur, max, c = null) {
    return countsUp(rules, name, c) ? (Number(max) || 0) - (Number(cur) || 0) : Number(cur) || 0;
}
/** "Fatigue 6/15" — a resource as the rules show it. */
export function poolText(rules, name, cur, max, c = null) {
    return `${name} ${shownValue(rules, name, cur, max, c)}${Number(max) > 0 ? `/${max}` : ''}`;
}
/** The first resource of `c` as shown: "FP 9/15" / "Fatigue 6/15". */
export const fpText = (rules, c) => poolText(rules, c.fpName || 'FP', c.fp, c.maxFp, c);
/** The verb for paying from it: "spends" (what is left goes down) or "gains" (it counts up). */
export const payVerb = (rules, name, c = null) => (countsUp(rules, name, c) ? 'gains' : 'spends');

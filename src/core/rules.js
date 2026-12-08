import { DEFAULT_RULES, EFFECTS, STANDARD_ACTIONS } from './constants.js';
import { formulaError } from './formula.js';
import { normalizeMacroDefs, pushOf, ATTACK_VARS, parseDamageText } from '../engine/homebrew.js';
import { costOk } from '../engine/economy.js';
import { normalizeForm, normalizeActionForms } from '../engine/forms.js';
import { normalizeTrigger, STAGES } from '../engine/triggers.js';

const numOr = (v, d) => (v === null || v === '' || v === undefined || !Number.isFinite(Number(v)) ? d : Number(v));

/**
 * The user's saved rules with only the MISSING keys filled from the defaults. Nothing the user set is changed
 * or dropped: the engine works on normalizeRules() of this, never written back.
 */
export function fillRules(r) {
    const src = r && typeof r === 'object' && !Array.isArray(r) ? r : {};
    const out = { ...src };
    for (const [k, v] of Object.entries(DEFAULT_RULES)) if (!(k in out)) out[k] = structuredClone(v);
    return out;
}

/** A critical bound: a number, or a formula on {SKILL} (the value rolled with); null = use the game system's. */
function critOr(v) {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    if (Number.isFinite(Number(v))) return Number(v);
    const s = String(v).trim();
    return formulaError(s, ['SKILL']) ? null : s;
}

/** Retreat bonus: a number for every defense, or { defenseName: n, default?: n } (names lower-case). */
function retreatOf(v) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
        const out = {};
        for (const [k, n] of Object.entries(v)) if (String(k).trim() && Number.isFinite(Number(n))) out[String(k).trim().toLowerCase()] = Number(n);
        return out;
    }
    return numOr(v, DEFAULT_RULES.retreatBonus);
}

/** A threshold formula; numbers become text. Broken formulas fall back to the default. extra: more variable names it may use. */
function formulaOr(v, d, emptyOk, extra = [], dice = false) {
    if (v === undefined) return d;
    if (v === null) return emptyOk ? '' : d;
    const s = String(v).trim();
    if (s === '') return emptyOk ? '' : d;
    return formulaError(dice ? s.replace(/\b\d+d\d+\b/gi, '1') : s, extra) ? d : s;
}

const MODS = ['attack', 'defense', 'damage', 'skill', 'resist', 'move', 'dr', 'dice'];
/** What a maneuver does to the one who does it / its target (see DEFAULT_RULES.actions). */
function modsOf(m) {
    if (!m || typeof m !== 'object') return null;
    const out = {};
    for (const k of MODS) { const f = formulaOr(m[k], '', true, ['MARGIN']); if (f) out[k] = f; }
    // any other key names one defense (dodge, parry, block…): a modifier to that defense only
    for (const [k, v] of Object.entries(m)) {
        const key = String(k).trim().toLowerCase();
        if (MODS.includes(key) || ['nodefense', 'uses', 'defenses', 'actions'].includes(key) || !/^[a-z][a-z0-9_-]*$/.test(key)) continue;
        const f = formulaOr(v, '', true, ['MARGIN']); if (f) out[key] = f;
    }
    if (m.noDefense === true) out.noDefense = true;
    if (Number.isFinite(Number(m.uses)) && Number(m.uses) > 0) out.uses = Math.floor(Number(m.uses));
    // extra defenses against one attack (a second, different defense after a failed one), extra actions this turn
    if (Number(m.defenses) > 0) out.defenses = Math.floor(Number(m.defenses));
    if (Number(m.actions) > 0) out.actions = Math.floor(Number(m.actions));
    return Object.keys(out).length ? out : null;
}
/** A state a maneuver holds the target in: { name, mods, stuck, noActions, noDefense }. */
function stateOf(x) {
    if (!x || typeof x !== 'object' || !String(x.name || '').trim()) return null;
    return { name: String(x.name).trim().toLowerCase(), mods: modsMap(x.mods), stuck: x.stuck === true, noActions: x.noActions === true, noDefense: x.noDefense === true };
}
/** A list of ability kinds, lower case. */
const kindList = (x) => (Array.isArray(x) ? x : []).map(k => String(k ?? '').trim().toLowerCase()).filter(Boolean);
function maneuverOf(a) {
    const c = a.contest && typeof a.contest === 'object' ? a.contest : null;
    return {
        self: modsOf(a.self),
        target: modsOf(a.target),
        contest: c ? { stat: String(c.stat || 'weapon').trim(), vs: String(c.vs || 'weapon').trim(), unarmed: String(c.unarmed || '').trim() } : null,
        then: a.then === 'attack' ? 'attack' : '',
        count: formulaOr(a.count, '', true, ['MARGIN']),     // attacks it makes (then: attack), e.g. rapid strike 2
        each: a.each === 'weapon' ? 'weapon' : '',          // each attack with a different ready weapon (dual weapons)
        turns: Math.max(0, Math.floor(numOr(a.turns, 0))),
        state: stateOf(a.state),                            // a held state put on the target (grappled, pinned…)
        requires: String(a.requires || '').trim().toLowerCase(), // the target must be in this state (pin needs grappled)
        ends: String(a.ends || '').trim().toLowerCase(),    // the state it ends (break free ends grappled on the doer)
        damage: a.damage === 'weapon' ? 'weapon' : (parseDamageText(a.damage) || null), // damage to the target when it works (choke…)
    };
}


const list = (v) => (Array.isArray(v) ? v : []).filter(x => x && typeof x === 'object');
const words = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(x => String(x).toLowerCase().trim()).filter(Boolean);
const WOUND_OUTCOMES = ['none', 'stun', 'knockdown', 'down', 'dead'];
/** { stat: formula } (stats as in maneuvers, or a defense name). */
function modsMap(m) {
    const out = {};
    for (const [k, v] of Object.entries(m && typeof m === 'object' ? m : {})) {
        const key = String(k).trim().toLowerCase();
        if (!/^[a-z][a-z0-9_-]*$/.test(key)) continue;
        const f = formulaOr(v, '', true, ['INJURY']); if (f) out[key] = f;
    }
    return out;
}
/** What crippling / severing a location does: { drop, stun: turns, down, dead, mods, text }. */
function woundEffect(e) {
    if (!e || typeof e !== 'object') return null;
    const out = { mods: modsMap(e.mods), text: String(e.text || '').trim() };
    if (e.drop === true) out.drop = true;
    if (e.down === true) out.down = true;
    if (e.dead === true) out.dead = true;
    if (Number(e.stun) > 0) out.stun = Math.floor(Number(e.stun));
    const cond = (Array.isArray(e.condition) ? e.condition : [e.condition]).map(x => String(x || '').trim()).filter(Boolean);
    if (cond.length) out.condition = cond;
    // trait: what the character sheet gets for good once the fight is over (a severed arm: Missing Arm)
    if (String(e.trait || '').trim()) out.trait = String(e.trait).trim();
    if (e.roll && typeof e.roll === 'object' && String(e.roll.stat || '').trim()) out.roll = { stat: String(e.roll.stat).trim(), mod: formulaOr(e.roll.mod, '', true, ['INJURY']), onFailure: oneOf(e.roll.onFailure, WOUND_OUTCOMES, 'none') };
    return out;
}
/** A hit-location table (rules.hitLocations or one of rules.bodies). */
function bodyOf(H0) {
    const H = H0 && typeof H0 === 'object' ? H0 : {};
    return {
        random: String(H.random || '').trim(),
        default: String(H.default || '').trim(),
        armor: H.armor === 'location' ? 'location' : 'total',
        uncovered: H.uncovered === 'none' ? 'none' : 'all',
        list: (Array.isArray(H.list) ? H.list : []).filter(l => l && String(l.name || '').trim()).map(l => ({
            name: String(l.name).trim(),
            roll: String(l.roll ?? '').trim(),
            mod: numOr(l.mod, 0),
            dr: numOr(l.dr, 0),
            mult: Object.fromEntries(Object.entries(l.mult && typeof l.mult === 'object' ? l.mult : {})
                .filter(([, v]) => Number.isFinite(Number(v))).map(([k, v]) => [String(k).toLowerCase(), Number(v)])),
            // a critical hit of these damage types does that much more here (Core: a pierce through the torso)
            critMult: Object.fromEntries(Object.entries(l.critMult && typeof l.critMult === 'object' ? l.critMult : {})
                .filter(([, v]) => Number.isFinite(Number(v))).map(([k, v]) => [String(k).toLowerCase(), Number(v)])),
            multOther: l.multOther === null || l.multOther === undefined || l.multOther === '' ? null : numOr(l.multOther, null),
            cap: formulaOr(l.cap, '', true),
            groups: words(l.groups),
            cripple: formulaOr(l.cripple, '', true),
            sever: formulaOr(l.sever, '', true),
            severTypes: words(l.severTypes),
            holds: Math.max(0, Math.floor(numOr(l.holds, 0))),
            track: l.track === 'total' ? 'total' : 'hit',
            severOnCrit: l.severOnCrit === true,
            severTrack: l.severTrack === 'total' || l.severTrack === 'hit' ? l.severTrack : (l.track === 'total' ? 'total' : 'hit'),
            onCripple: woundEffect(l.onCripple),
            onSever: woundEffect(l.onSever),
        })),
    };
}

const oneOf = (v, list, d) => (list.includes(v) ? v : d);

/** Formula variables in condition formulas: the one who has it ({HP}, {A_x}…), the one who put it on as {T_…}, {MARGIN}. */
const COND_VARS = ['MARGIN', 'INJURY'];
/**
 * A user-defined condition (rules.conditions): { name, mods, noActions, noDefense, stuck, turns, stacks, recover, while, text }.
 * mods: stat → formula · turns: how long (0 = until it is shaken off, or the fight ends) · stacks: true = one per source
 * recover: { stat, mod, dc }: a roll at the end of each of its turns ends it · while: formula, the condition is on by itself
 * whenever it is true (its mods then follow the formula live, e.g. a penalty that grows with lost HP).
 */
function conditionOf(x) {
    const R = x.recover && typeof x.recover === 'object' && String(x.recover.stat || '').trim() ? x.recover : null;
    const S = x.resist && typeof x.resist === 'object' && String(x.resist.stat || '').trim() ? x.resist : null;
    const mods = {};
    for (const [k, v] of Object.entries(x.mods && typeof x.mods === 'object' ? x.mods : {})) {
        const key = String(k).trim().toLowerCase();
        if (!/^[a-z][a-z0-9_-]*$/.test(key)) continue;
        // dice allowed ("1d6"): rolled when the condition is put on
        const f = formulaOr(v, '', true, COND_VARS, true); if (f) mods[key] = f;
    }
    return {
        name: String(x.name).trim(),
        text: String(x.text || '').trim(),
        mods,
        noActions: x.noActions === true, noDefense: x.noDefense === true, stuck: x.stuck === true,
        flying: x.flying === true, passesSolid: x.passesSolid === true,
        turns: Math.max(0, Math.floor(numOr(x.turns, 1))),
        stacks: x.stacks === true,
        recover: R ? rollDef(R) : null,
        // a roll when it is put on: made, and the condition isn't put on (the hit's damage still lands)
        resist: S ? rollDef(S) : null,
        while: formulaOr(x.while, '', true),
        // at the end of each of its owner's turns: { hp: formula, fp: formula, <resource name>: formula } (+ gains, − loses)
        perTurn: perTurnOf(x.perTurn),
        // a form while it lasts (Ethereal, Enlarged…): phase, immunities, wound multipliers… over the character's own
        form: formOf(x),
        // the one who put it on keeps it up: one such condition at a time, and it can be lost when hurt (rules.concentration)
        concentration: x.concentration === true,
        // it ends when the one who has it takes damage (asleep…)
        endOnDamage: x.endOnDamage === true,
        // fixed on one combatant (the one a trigger's `fixate` names): its attacks, abilities and moves go at that one,
        // and it can't move away or flee
        fixed: x.fixed === true,
        // whom it is fixed on when nothing names one: 'source' = the one who put it on (taunted by, charmed by, afraid of)
        fixedOn: x.fixedOn === 'source' ? 'source' : '',
        // what being fixed means: 'attack' (attack or move toward it; no getting away) · 'flee' (only get away: no
        // attacking or going toward anyone) · 'spare' (never attack or harm that one)
        behavior: ['flee', 'spare'].includes(x.behavior) ? x.behavior : 'attack',
        // its attacks and harmful abilities go at a random other combatant (friend or foe)
        confused: x.confused === true,
        // temporary health: damage comes off this first (a formula, rolled when put on); it ends when used up
        absorb: formulaOr(x.absorb, '', true, COND_VARS, true),
        // stops whole hits from the other side: the next N do nothing at all (no damage, no conditions); it ends when used up
        blocksHits: formulaOr(x.blocksHits, '', true, COND_VARS, true),
        // refuses its holder's next N reactions (block, parry, dodge, counter-spell…); it ends when used up
        blocksReactions: formulaOr(x.blocksReactions, '', true, COND_VARS, true),
        // its mods count only for attacks / abilities whose keywords match `only` ([] = all), never for those matching `except`
        only: words(x.only), except: words(x.except),
        // it ends after its holder's next `uses` attacks / abilities that match `only` (0 = it doesn't): a prayer for the next holy spell
        uses: Math.max(0, Math.floor(numOr(x.uses, 0))),
        // what its uses count, when not its `only` (its mods count for everything, its uses only for spells)
        countOnly: words(x.countOnly),
        // its holder can't be seen (hidden, invisible): whoever it attacks can't defend (block, parry, dodge…) or react to
        // that attack unless it sees it. { spot: { stat, mod } (a roll the one attacked makes to see it: Perception),
        // seenWith: [conditions or effects that let one see it: Sees invisible] }; null: it is seen as usual
        unseen: unseenOf(x.unseen),
        // reactions its holder can't use while it lasts, by name ("Block": a hooked shield), "*" = all
        noReactions: words(x.noReactions).map(y => y.toLowerCase()),
        // the rules' break_free action ends it: { cost (an economy cost, default the action's), roll: { stat, mod } (made: free) }
        breakFree: x.breakFree === true || (x.breakFree && typeof x.breakFree === 'object')
            ? { roll: x.breakFree?.roll && String(x.breakFree.roll.stat || '').trim() ? rollDef(x.breakFree.roll) : null } : null,
        // while it lasts its holder fights on the side of whoever put it on (a tamed beast); it goes back when it ends
        turncoat: x.turncoat === true,
        puppet: x.puppet === true,
        // it ends on its own when its target is: 'down' (out of the fight) · 'dead' · '' (never)
        until: ['down', 'dead'].includes(x.until) ? x.until : '',
        // triggers (see engine/triggers.js) whoever has it gets while it lasts
        on: list(x.on).map(t => normalizeTrigger(t)).filter(Boolean),
        // a coating on the weapon its holder has in hand (an oil, a venom): attack fields that weapon's attacks get
        // while it lasts, for at most `hits` hits (0 = until the condition ends)
        weapon: weaponCoatOf(x.weapon),
        // a transformation: whoever has it is this race while it lasts (the character sheet's races library; engine/transform.js)
        race: String(x.race ?? '').trim(),
        // a transformation for good (with race): it can't be cancelled or dispelled, a beaten form doesn't change back, and
        // after the fight the character sheet's race is changed to it
        irreversible: x.irreversible === true,
        // with race: the character keeps all of its own traits, abilities and items; only its race changes (a lich risen from
        // The Ritual), not a form that has none of its own
        keepOwn: x.keepOwn === true,
        // with race: it comes out of the change fully refreshed (full Health and Fatigue, its wounds gone)
        refresh: x.refresh === true,
        // with refresh: its wounds stay (a severed limb stays severed, even risen from its own death: a war god's scars)
        keepWounds: x.keepWounds === true,
        // instant: it runs out the moment it is put on (its onExpire happens at once: slain outright)
        instant: x.instant === true,
        // when it runs out (not when it is cured or dispelled): { die: corpse state ('' = the rules' usual), rise: a
        // Bestiary creature that rises from the body on the side of whoever put the condition on } (flesh rotting to bone)
        onExpire: x.onExpire && typeof x.onExpire === 'object' && (x.onExpire.die !== undefined || String(x.onExpire.rise || '').trim())
            ? { die: String(x.onExpire.die ?? '').trim().toLowerCase(), rise: String(x.onExpire.rise || '').trim(), skills: String(x.onExpire.skills ?? '').trim() } : null,
        // natural attacks while it lasts (a bear's claws): { name, skill (formula: {SKILL} = the level of the ability or
        // attack that put it on), damage (dice: "1d6+1"), type, reach }; always ready, never held, can't be disarmed
        attacks: list(x.attacks).filter(a => String(a.name || '').trim()).map(a => ({
            name: String(a.name).trim(), skill: formulaOr(a.skill, '{SKILL}', false, ['SKILL', 'MARGIN']),
            damage: /^\s*\d+(d\d+)?\s*([+-]\s*\d+)?\s*$/i.test(String(a.damage ?? '')) ? String(a.damage).replace(/\s+/g, '') : '1d6',
            type: String(a.type || '').trim().toLowerCase(), reach: Math.max(1, Math.floor(numOr(a.reach, 1))),
            // conditions each of its hits puts on (a lightning whip stuns)
            conditions: (Array.isArray(a.conditions) ? a.conditions : []).map(n => String(n ?? '').trim()).filter(Boolean),
            // held in the hands while it lasts (1 or 2; 0: not held, like claws): it is the weapon in hand, and what
            // takes those hands (a kick, another weapon) can't be used
            hands: [1, 2].includes(Number(a.hands)) ? Number(a.hands) : 0,
        })),
    };
}

/** A condition's `weapon` (a coating): { only, hits, fields } with the attack fields cleaned, or null. */
function weaponCoatOf(W) {
    if (!W || typeof W !== 'object' || Array.isArray(W)) return null;
    const { only, hits, ...rest } = W;
    // damage parts name a type word or a damage-type effect ("damage-fire" → "fire")
    if (Array.isArray(rest.deals)) rest.deals = rest.deals.map(d => (d && typeof d === 'object' ? { ...d, type: String(d.type || '').trim().toLowerCase().replace(/^damage-/, '') } : d));
    const def = normalizeMacroDefs([{ name: 'weapon-coating', ...rest }])[0];
    const fields = { ...(def?.attack || {}) };
    // damage parts read now ({ n, sides, add, type }), as an effect's are when a fight starts
    if (Array.isArray(fields.deals)) fields.deals = fields.deals.map(d => { const p = parseDamageText(d.dice); return p ? { n: p.n, sides: p.sides, add: p.add, type: String(d.type || p.type || '').toLowerCase() } : null; }).filter(Boolean);
    if (!Object.keys(fields).length) return null;
    return { only: words(only), hits: Math.max(0, Math.floor(Number(hits) || 0)), fields };
}

/** A condition's form fields (all optional): what the character is while it lasts. null when it has none. */
function formOf(x) {
    const f = {};
    const str = (v) => String(v ?? '').trim().toLowerCase();
    if (str(x.phase)) f.phase = str(x.phase);
    if (words(x.affects).length) f.affects = words(x.affects);
    if (words(x.immune).length) f.immune = words(x.immune);
    if (words(x.immuneExcept).length) f.immuneExcept = words(x.immuneExcept);
    const dt = list(x.damageTaken).filter(d => str(d.match)).map(d => ({ match: str(d.match), mult: Math.max(0, numOr(d.mult, 1)), from: String(x.name).trim() }));
    if (dt.length) f.damageTaken = dt;
    const wm = {};
    for (const [k, v] of Object.entries(x.woundMult && typeof x.woundMult === 'object' ? x.woundMult : {})) if (str(k) && Number.isFinite(Number(v))) wm[str(k)] = Math.max(0, Number(v));
    if (Object.keys(wm).length) f.woundMult = wm;
    if (x.woundMultAt === 'all') f.woundMultAt = 'all';
    if (str(x.body)) f.body = str(x.body);
    if (x.noWounds === true) f.noWounds = true;
    const cap = formulaOr(x.injuryCap, '', true, ['INJURY']);
    if (cap) f.injuryCap = cap;
    if (Number.isFinite(Number(x.reach)) && Number(x.reach)) f.reach = Number(x.reach);
    return Object.keys(f).length ? f : null;
}
/** A roll in a condition (recover / resist): { stat, mod, dc } with mod and dc as formulas. */
/** conditions[].unseen: { spot: a roll or null, seenWith: names } or null. */
const unseenOf = (U) => {
    if (!U || typeof U !== 'object') return null;
    const spot = U.spot && String(U.spot.stat || '').trim() ? rollDef(U.spot) : null;
    const seenWith = words(U.seenWith);
    return spot || seenWith.length ? { spot, seenWith } : null;
};
const rollDef = (R) => ({ stat: String(R.stat).trim(), mod: formulaOr(R.mod, '', true, COND_VARS), dc: formulaOr(R.dc, '', true, COND_VARS) });
/** conditions[].perTurn: resource → formula (keys as written, matched case ignored: hp, fp, or a resource's name). */
function perTurnOf(v) {
    const out = {};
    for (const [k, f] of Object.entries(v && typeof v === 'object' && !Array.isArray(v) ? v : {})) {
        const key = String(k).trim();
        // dice ("1d6 + 1") are rolled each turn; the rest is a formula
        const g = String(f ?? '').trim();
        if (key && g && !formulaError(g.replace(/\b\d+d\d+\b/gi, '1'), COND_VARS)) out[key] = g;
    }
    return Object.keys(out).length ? out : null;
}

/**
 * What a posture change costs, as an economy cost (see engine/economy.js): 'free' · 'action' / n (of the first kind) ·
 * a kind of the rules' economy ('move', '2 main') · 'turn' (the whole turn) · 'never' (not allowed; also anything unknown).
 */
function postureCostOf(v, kinds) {
    const s = String(v ?? '').trim().toLowerCase();
    if (s === '0') return 'free';
    if (s === 'action') return 1;
    if (/^\d+$/.test(s) && Number(s) > 0) return Number(s);
    return costOk(s, kinds) ? s : 'never';
}

/**
 * rules.economy: { kinds: [{ name, per }], extra, costs: { effect: cost }, uses: { kind: [kinds] } }. Off (the old
 * single-action economy) while `kinds` is empty. Names are lower-cased; costs naming an unknown kind become 'never'.
 */
function economyRules(E0) {
    const E = E0 && typeof E0 === 'object' && !Array.isArray(E0) ? E0 : {};
    const kinds = list(E.kinds).filter(k => /^[a-z][a-z0-9_-]*$/.test(String(k.name || '').trim().toLowerCase()))
        .map(k => ({ name: String(k.name).trim().toLowerCase(), per: Math.max(0, Math.floor(numOr(k.per, 1))) }))
        .filter((k, i, a) => a.findIndex(x => x.name === k.name) === i);
    if (!kinds.length) return { kinds: [], extra: '', costs: {}, uses: {} };
    const names = kinds.map(k => k.name);
    const costs = {};
    for (const [k, v] of Object.entries(E.costs && typeof E.costs === 'object' ? E.costs : {})) {
        const key = String(k).trim().toLowerCase();
        const s = String(v ?? '').trim().toLowerCase();
        if (key) costs[key] = costOk(s, names) ? s : 'never';
    }
    const uses = {};
    for (const [k, v] of Object.entries(E.uses && typeof E.uses === 'object' ? E.uses : {})) {
        const key = String(k).trim().toLowerCase();
        if (names.includes(key)) uses[key] = words(v).filter(n => names.includes(n) && n !== key);
    }
    const extra = String(E.extra || '').trim().toLowerCase();
    return { kinds, extra: names.includes(extra) ? extra : names[0], costs, uses };
}
/**
 * rules.postures: { list: [{ name, words, text, mods, against: [{ only, mods }] }], moves: [{ from, to, cost }],
 * default, knockdown }. Names are the user's; from / to may be "*" (any posture) and are matched to a posture's
 * name or one of its words, case ignored.
 */
function posturesOf(P0, kinds = ['action']) {
    const P = P0 && typeof P0 === 'object' && !Array.isArray(P0) ? P0 : {};
    const items = list(P.list).filter(x => String(x.name || '').trim()).map(x => ({
        name: String(x.name).trim(),
        words: words(x.words),
        text: String(x.text || '').trim(),
        mods: modsMap(x.mods),
        against: list(x.against).map(a => ({ only: words(a.only), mods: modsMap(a.mods) })).filter(a => Object.keys(a.mods).length),
    }));
    const named = (v) => {
        const n = String(v ?? '').trim().toLowerCase();
        if (!n || n === '*') return '*';
        const hit = items.find(x => x.name.toLowerCase() === n) || items.find(x => x.words.includes(n));
        return hit ? hit.name : null;
    };
    const moves = list(P.moves).map(m => ({ from: named(m.from), to: named(m.to), cost: postureCostOf(m.cost, kinds) })).filter(m => m.from && m.to);
    const pick = (v) => { const n = named(v); return n && n !== '*' ? n : ''; };
    return { list: items, moves, default: pick(P.default) || items[0]?.name || '', knockdown: pick(P.knockdown) };
}
const count = (v, d) => Math.max(1, Math.floor(numOr(v, d)));

/** One low-HP roll (see DEFAULT_RULES.hpRolls). */
function normalizeHpRoll(x, i) {
    return {
        name: String(x.name || `Roll ${i + 1}`).trim(),
        applies: oneOf(x.applies, ['down', 'up', 'any'], 'down'),
        below: formulaOr(x.below, '', true),
        when: oneOf(x.when, ['turn', 'act', 'hit'], 'turn'),
        every: formulaOr(x.every, '', true),
        stat: String(x.stat || '').trim(),
        mod: formulaOr(x.mod, '', true),
        dc: formulaOr(x.dc, '', true),
        successes: count(x.successes, 1),
        failures: count(x.failures, 1),
        onSuccess: oneOf(x.onSuccess, ['none', 'wake', 'stable'], 'none'),
        onFailure: oneOf(x.onFailure, ['none', 'down', 'dead'], 'none'),
        critSuccess: oneOf(x.critSuccess, ['', 'none', 'wake', 'stable'], ''),
        critFailure: count(x.critFailure, 1),
        hitFailures: Math.max(0, Math.floor(numOr(x.hitFailures, 0))),
        wakeHp: formulaOr(x.wakeHp, '', true),
    };
}

/** Validate and fill a rules pack (from settings or an imported file). Unknown keys are dropped. */
export function normalizeRules(r) {
    const src = r && typeof r === 'object' ? r : {};
    const out = { ...DEFAULT_RULES };
    out.name = String(src.name || DEFAULT_RULES.name);
    out.retreatBonus = retreatOf(src.retreatBonus);
    for (const k of ['aimBonus', 'minDamage', 'escapeDistance', 'defaultRangedRange', 'defaultMove', 'defaultHp', 'missingStat']) {
        out[k] = numOr(src[k], DEFAULT_RULES[k]);
    }
    out.fleeEndsFight = src.fleeEndsFight === true;
    // the state of the corpse a combatant killed in the fight leaves (what animate effects read; '' = no corpses)
    out.corpseState = String(src.corpseState ?? '').trim().toLowerCase();
    if (src.spellAttackCurve && typeof src.spellAttackCurve === 'object') out.spellAttackCurve = { ...src.spellAttackCurve };
    if (src.debuffResistFormula === true) out.debuffResistFormula = true;
    out.downAtHp = formulaOr(src.downAtHp, DEFAULT_RULES.downAtHp, false);
    out.deathAtHp = formulaOr(src.deathAtHp, DEFAULT_RULES.deathAtHp, true);
    out.hpRolls = (Array.isArray(src.hpRolls) ? src.hpRolls : []).filter(x => x && typeof x === 'object').map(normalizeHpRoll);
    const ini = src.initiative && typeof src.initiative === 'object' ? src.initiative : {};
    // ties: 'side' (the player's side first, the default) · 'roll' (a die roll-off) · 'order' (the order they were added in)
    out.initiative = { mode: ['side', 'stat', 'roll'].includes(ini.mode) ? ini.mode : 'side', stat: String(ini.stat || '').trim(), ties: oneOf(ini.ties, ['side', 'roll', 'order'], 'side'),
        // mode roll: these dice instead of the pack's ("1d6"), plus the stat; '' = the pack's dice
        dice: /^\s*\d*\s*d\s*\d+\s*$/i.test(String(ini.dice || '')) ? String(ini.dice).replace(/\s+/g, '').toLowerCase() : '' };
    out.hitLocations = bodyOf(src.hitLocations);
    const B = src.bodies && typeof src.bodies === 'object' && !Array.isArray(src.bodies) ? src.bodies : {};
    out.bodies = Object.fromEntries(Object.entries(B).filter(([k, v]) => String(k).trim() && v && typeof v === 'object').map(([k, v]) => [String(k).trim().toLowerCase(), bodyOf(v)]));
    // sustained effects (an ability's `sustain`, a summon's sustain): what its user keeps up ends when the user is
    // 'dead' (default) or as soon as it is 'down' (out of the fight: down, dead, fled); a lasting effect without sustain stays
    out.sustain = { ends: src.sustain?.ends === 'down' ? 'down' : 'dead' };
    const ST = src.stun && typeof src.stun === 'object' ? src.stun : {};
    const SR = ST.recover && typeof ST.recover === 'object' ? ST.recover : {};
    out.stun = { defense: numOr(ST.defense, -2), recover: { stat: String(SR.stat || '').trim(), mod: formulaOr(SR.mod, '', true) } };
    out.injuryRolls = list(src.injuryRolls).map((x, i) => ({
        name: String(x.name || `Wound roll ${i + 1}`).trim(),
        minInjury: formulaOr(x.minInjury, '', true, ['INJURY']),
        locations: words(x.locations), types: words(x.types),
        stat: String(x.stat || '').trim(),
        mod: formulaOr(x.mod, '', true, ['INJURY']),
        onFailure: oneOf(x.onFailure, WOUND_OUTCOMES, 'none'),
        onSuccess: oneOf(x.onSuccess, WOUND_OUTCOMES, 'none'),
        turns: Math.max(1, Math.floor(numOr(x.turns, 1))),
        worse: list(x.worse).filter(w => Number.isFinite(Number(w.by))).map(w => ({ by: Number(w.by), then: oneOf(w.then, WOUND_OUTCOMES, 'none') })).sort((a, b) => b.by - a.by),
        condition: String(x.condition || '').trim(), // a rules.conditions name put on when the roll fails (or always, with no stat)
    })).filter(x => x.minInjury !== '' || x.locations.length || x.types.length);
    const BL = src.bleeding && typeof src.bleeding === 'object' ? src.bleeding : {};
    out.bleeding = {
        minInjury: formulaOr(BL.minInjury, '', true, ['INJURY']), types: words(BL.types),
        every: Math.max(1, Math.floor(numOr(BL.every, 1))), stat: String(BL.stat || '').trim(), mod: formulaOr(BL.mod, '', true, ['INJURY']),
        damage: formulaOr(BL.damage, '1', false), critDamage: formulaOr(BL.critDamage, '', true),
        stopMargin: BL.stopMargin === '' || BL.stopMargin === undefined || BL.stopMargin === null ? '' : numOr(BL.stopMargin, ''),
    };
    const fv = (v) => formulaOr(v, '', true, ATTACK_VARS);
    const rollOf = (r) => (r && typeof r === 'object' && String(r.stat || '').trim() ? { stat: String(r.stat).trim(), mod: fv(r.mod) } : null);
    out.knockback = list(src.knockback).filter(x => fv(x.yards)).map(x => pushOf(x, fv, rollOf));
    // resources shown counting up (what was used, e.g. Fatigue gained) instead of what is left; the engine keeps what is left
    // stats a combatant's sheet may not have, worked out from its own numbers: { LimbHealth: 'floor({HPMAX} / 3)' }
    out.attrDefaults = Object.fromEntries(Object.entries(src.attrDefaults && typeof src.attrDefaults === 'object' ? src.attrDefaults : {}).filter(([k, f]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && formulaOr(f, '', true)).map(([k, f]) => [k, formulaOr(f, '', true)]));
    out.countUp = (Array.isArray(src.countUp) ? src.countUp : []).map(x => String(x ?? '').trim()).filter(Boolean);
    const FA = src.fatigue && typeof src.fatigue === 'object' ? src.fatigue : {};
    out.fatigue = {
        min: formulaOr(FA.min, '', true),
        hpPerFp: Math.max(0, numOr(FA.hpPerFp, 0)),
        effects: list(FA.effects).filter(x => formulaOr(x.below, '', true) !== '').map(x => ({
            below: formulaOr(x.below, '', true), mods: modsMap(x.mods), status: x.status === 'down' ? 'down' : '', text: String(x.text || '').trim(),
            roll: rollOf(x.roll),
        })),
        // waking up after passing out from exhaustion: an ally's "wake" action within `reach` yd, or (onHit) any hit
        wake: (() => { const W = FA.wake && typeof FA.wake === 'object' ? FA.wake : {}; return { reach: Math.max(0, numOr(W.reach, 1)), fp: formulaOr(W.fp, '', true), onHit: W.onHit === true, hitCondition: String(W.hitCondition || '').trim() }; })(),
        // keywords of attacks and abilities the bands' modifiers never count for (Core: spells)
        exempt: words(FA.exempt),
    };
    out.abilityRules = list(src.abilityRules).map(x => ({
        match: words(x.match),
        cost: fv(x.cost), castTime: fv(x.castTime), resistCap: formulaOr(x.resistCap, '', true, ['SKILL', 'RESIST']),
        maintain: x.maintain && typeof x.maintain === 'object' && fv(x.maintain.cost) ? { cost: fv(x.maintain.cost), every: Math.max(1, Math.floor(numOr(x.maintain.every, 1))), resource: String(x.maintain.resource || '').trim() } : null,
    }));
    out.rangeMods = list(src.rangeMods).map(x => ({
        match: words(x.match),
        table: list(x.table).filter(r => Number.isFinite(Number(r.upTo)) && Number.isFinite(Number(r.mod))).map(r => ({ upTo: Number(r.upTo), mod: Number(r.mod) })).sort((a, b) => a.upTo - b.upTo),
        mod: formulaOr(x.mod, '', true, ['YARDS']),
        // to: "pool_<kind>" / "var_<name>": the modifier goes to that pool kind or dice variable, not to the roll
        to: /^(pool|var)_[a-z0-9_]+$/.test(String(x.to || '').trim().toLowerCase()) ? String(x.to).trim().toLowerCase() : '',
    })).filter(x => x.table.length || x.mod);
    const AI = src.aiming && typeof src.aiming === 'object' ? src.aiming : {};
    out.aiming = { bonus: formulaOr(AI.bonus, '', true, ['ACC', 'TURNS']), maxTurns: Math.max(1, Math.floor(numOr(AI.maxTurns, 1))) };
    const RF = src.rapidFire && typeof src.rapidFire === 'object' ? src.rapidFire : {};
    out.rapidFire = { bonus: fv(RF.bonus), hits: fv(RF.hits), dodged: fv(RF.dodged) };
    out.armorDivisors = src.armorDivisors === true;
    // added to the damage of every hit, from how much the attack won by ({MARGIN}); '' = off
    out.damageMargin = fv(src.damageMargin);
    out.situations = list(src.situations).filter(x => String(x.name || '').trim()).map(x => ({
        name: String(x.name).trim(), text: String(x.text || '').trim(), on: x.on === true,
        mods: modsMap(x.mods), only: words(x.only), blocks: words(x.blocks), cost: formulaOr(x.cost, '', true, ['COST']),
    }));
    out.skipTurnsMax = Math.max(0, Math.floor(numOr(src.skipTurnsMax, 0)));
    const HD = src.held && typeof src.held === 'object' ? src.held : {};
    out.held = {
        weapons: Math.max(0, Math.floor(numOr(HD.weapons, 0))), free: (Array.isArray(HD.free) ? HD.free : []).map(x => String(x).toLowerCase().trim()).filter(Boolean),
        // hands: count what is held in hands (a two-handed item takes 2) instead of weapons; 0 = count weapons
        hands: Math.max(0, Math.floor(numOr(HD.hands, 0))),
        // a modifier (formula) on attacks with what is held in the off-hand; '' = none
        offHand: formulaOr(HD.offHand, '', true),
        // the damage of attacks with what is held in the off-hand × this (formula; '' = full damage)
        offHandDamage: formulaOr(HD.offHandDamage, '', true),
        // unarmed attacks (the sheet's) need a free hand: none while everything it holds fills its hands (a bow in both).
        // Off: unarmed is always there (kicks)
        unarmedNeedsHand: HD.unarmedNeedsHand === true,
    };
    // damage tracks other than HP (macro attack field track) that armor protects: names, lower-cased; [] = none
    out.armorTracks = words(src.armorTracks);
    out.attacksPerWeapon = Math.max(0, Math.floor(numOr(src.attacksPerWeapon, 0)));
    const SH = src.shock && typeof src.shock === 'object' ? src.shock : {};
    out.shock = {
        per: formulaOr(SH.per, '1', false),
        max: Math.max(0, Math.floor(numOr(SH.max, 0))),
        applies: (Array.isArray(SH.applies) ? SH.applies : DEFAULT_RULES.shock.applies).map(x => String(x).toLowerCase().trim()).filter(Boolean),
    };
    const CB = src.castBreak && typeof src.castBreak === 'object' ? src.castBreak : {};
    out.castBreak = { stat: String(CB.stat || '').trim(), mod: formulaOr(CB.mod, '', true, ['INJURY']) };
    // free-form actions: each key the template sets replaces the default's (core/narrativeRules.js)
    out.narrative = structuredClone({ ...DEFAULT_RULES.narrative, ...(src.narrative && typeof src.narrative === 'object' && !Array.isArray(src.narrative) ? src.narrative : {}) });
    out.critSuccessMax = critOr(src.critSuccessMax);
    out.critFailureMin = critOr(src.critFailureMin);
    // every action comes from the rules: `actions` is the whole list (rules without the key get the standard actions)
    out.actions = (Array.isArray(src.actions) ? src.actions : STANDARD_ACTIONS).filter(a => a && a.id)
        .map(a => ({
            id: String(a.id).toLowerCase().trim().replace(/\s+/g, '_'),
            // what the action menu calls it ("Weapon", "Ability"); the id is what the LLM writes
            label: String(a.label || '').trim(),
            effect: EFFECTS.includes(a.effect) ? a.effect : 'none',
            skill: String(a.skill || ''),
            aliases: (Array.isArray(a.aliases) ? a.aliases : []).map(x => String(x).toLowerCase().trim()).filter(Boolean),
            ...(a.effect === 'maneuver' ? maneuverOf(a) : {}),
            ...(a.effect === 'posture' ? { posture: String(a.posture || '').trim() } : {}), // the posture it takes ('' = the one named in the step)
            // an ability action's own ability kinds: `kinds` (only these: Core's Spell, ["spell"]) and `notKinds` (all but
            // these: Core's Ability, ["spell"]); neither = every ability. Matched to an ability's kind, case aside
            ...(a.effect === 'ability' ? { kinds: kindList(a.kinds), notKinds: kindList(a.notKinds), ...(a.onlyEffects?.length ? { onlyEffects: kindList(a.onlyEffects) } : {}), ...(a.notEffects?.length ? { notEffects: kindList(a.notEffects) } : {}) } : {}),
            ...(a.cost !== undefined && String(a.cost).trim() !== '' ? { cost: String(a.cost).trim().toLowerCase() } : {}), // its own cost (economy), instead of its effect's
            ...(normalizeForm(a.form) ? { form: normalizeForm(a.form) } : {}), // its own form fields, instead of rules.actionForms
        }));
    // which fields the player's action form shows for each action / effect, and the optional ones behind [+]
    out.actionForms = normalizeActionForms(src.actionForms);
    out.conditions = list(src.conditions).filter(x => String(x.name || '').trim()).map(conditionOf);
    // home-brew callbacks for everyone, and reactions (allowed only at the stages listed; none by default)
    out.hooks = list(src.hooks).map(t => normalizeTrigger(t)).filter(Boolean);
    const RX = src.reactions && typeof src.reactions === 'object' && !Array.isArray(src.reactions) ? src.reactions : {};
    out.reactions = { stages: words(RX.stages).map(x => STAGES.find(s => s.toLowerCase() === x)).filter(Boolean), list: list(RX.list).map(t => normalizeTrigger(t, { reaction: true })).filter(Boolean), ask: RX.ask === true,
        // at most this many reactions a combatant uses on one event (one hit, one cast…), asked or not; 0 = no limit
        perEvent: Math.max(0, Math.floor(Number(RX.perEvent) || 0)),
        // what a reaction's roll is made at, from what it would be ({SKILL}: the stat or skill's value before the
        // roll's modifiers; {MOD}: those modifiers, {BONUS}: the positive ones, {PENALTY}: the negative ones; any of
        // the three read and they are only in it, not added after); '' = as it is.
        // e.g. "0.9 * {SKILL} * (1 + {BONUS} / 100) + {PENALTY}"
        value: formulaOr(RX.value, '', true, ['SKILL', 'MOD', 'BONUS', 'PENALTY']) };
    // consent (an ability that needs its target to agree): with NPC Book Relationships' disposition mode on, a target
    // whose disposition toward the one asking is more than this agrees, the rest refuse (null = Relationships isn't asked)
    const CS = src.consent && typeof src.consent === 'object' ? src.consent : {};
    // what doesn't count as living (a kill of a living being: the stage 'resolved' {KILLS_LIVING}): effect names a
    // combatant carries (Core: undead, construct, wall)
    out.nonLiving = words(src.nonLiving);
    // races whose shape (gender) is the one the user is drawn to (Core: the Neck), from the user's gender and sexuality
    // (NPC Book's persona); set once when a chat first meets one
    out.shapedByUser = words(src.shapedByUser);
    out.consent = { disposition: Number.isFinite(Number(CS.disposition)) && CS.disposition !== null && CS.disposition !== '' ? Number(CS.disposition) : null };
    // the ground a fight is on (inside / outside…): picked in the setup or by the story LLM's start block; formulas read
    // {TERRAIN_<name>} (1 on that terrain). { list: [{ name, text, words }], default }
    const TR = src.terrains && typeof src.terrains === 'object' && !Array.isArray(src.terrains) ? src.terrains : {};
    out.terrains = { list: list(TR.list).filter(x => String(x?.name || '').trim()).map(x => ({ name: String(x.name).trim(), text: String(x.text || '').trim(), words: words(x.words) })), default: String(TR.default || '').trim() };
    // a hidden ambush (ambush 'player-hidden' / 'enemy-hidden'): each ambusher rolls this when the fight starts; made,
    // it starts with the condition (Core: Stealth → Hidden). { roll: { stat, mod }, condition } or null
    const AH = src.ambushHidden && typeof src.ambushHidden === 'object' ? src.ambushHidden : null;
    out.ambushHidden = AH && String(AH.roll?.stat || '').trim() && String(AH.condition || '').trim()
        ? { roll: { stat: String(AH.roll.stat).trim(), mod: Number(AH.roll.mod) || 0 }, condition: String(AH.condition).trim() } : null;
    // what a roll's left-over symbols buy (the pack's spend option names), and when: [{ name, at, effect, text }]
    out.spend = list(src.spend).map(x => (x && typeof x === 'object' && String(x.name || '').trim() && STAGES.includes(String(x.at || '').trim())
        ? { name: String(x.name).trim(), at: String(x.at).trim(), effect: x.effect && typeof x.effect === 'object' ? structuredClone(x.effect) : {}, text: String(x.text || '').trim() } : null)).filter(Boolean);
    // keeping up a concentration condition when hurt: a roll ({DAMAGE} = the injury), failed = every one it keeps up ends
    const CC = src.concentration && typeof src.concentration === 'object' && String(src.concentration.stat || '').trim() ? src.concentration : null;
    out.concentration = CC ? { stat: String(CC.stat).trim(), mod: formulaOr(CC.mod, '', true, ['DAMAGE']), dc: formulaOr(CC.dc, '', true, ['DAMAGE']) } : null;
    // countdowns every fight starts with: { text, turns, end (the fight ends then), summon, effect (a trigger effect) }
    out.countdowns = list(src.countdowns).filter(x => Math.floor(Number(x.turns ?? x.left)) > 0).map(x => ({
        text: String(x.text || x.name || 'Countdown').trim(), turns: Math.floor(Number(x.turns ?? x.left)),
        ...(x.end === true || x.what === 'end' ? { end: true } : {}),
        ...(x.summon ? { summon: typeof x.summon === 'string' ? { name: x.summon, count: 1 } : { ...x.summon } } : {}),
        ...(x.effect && typeof x.effect === 'object' && !Array.isArray(x.effect) ? { effect: { ...x.effect } } : {}),
    }));
    out.economy = economyRules(src.economy);
    out.postures = posturesOf(src.postures, out.economy.kinds.length ? out.economy.kinds.map(k => k.name) : ['action']);
    out.macros = normalizeMacroDefs(src.macros);
    // conditions an effect brings with it (effects library `conditions`): there unless the rules name one the same
    for (const m of out.macros) for (const c of m.conditions || []) if (!out.conditions.some(x => x.name.toLowerCase() === String(c.name).trim().toLowerCase())) out.conditions.push(conditionOf(c));
    return out;
}

import { DEFAULT_RULES, EFFECTS } from './constants.js';
import { formulaError } from './formula.js';
import { normalizeMacroDefs, pushOf, ATTACK_VARS, parseDamageText } from '../engine/homebrew.js';

const numOr = (v, d) => (v === null || v === '' || v === undefined || !Number.isFinite(Number(v)) ? d : Number(v));

/**
 * The user's saved rules with only the MISSING keys filled from the defaults. Nothing the user set is changed,
 * dropped or migrated: the engine works on normalizeRules() of this, never written back.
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
function formulaOr(v, d, emptyOk, extra = []) {
    if (v === undefined) return d;
    if (v === null) return emptyOk ? '' : d;
    const s = String(v).trim();
    if (s === '') return emptyOk ? '' : d;
    return formulaError(s, extra) ? d : s;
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
function maneuverOf(a) {
    const c = a.contest && typeof a.contest === 'object' ? a.contest : null;
    return {
        self: modsOf(a.self),
        target: modsOf(a.target),
        contest: c ? { stat: String(c.stat || 'weapon').trim(), vs: String(c.vs || 'weapon').trim() } : null,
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
            multOther: l.multOther === null || l.multOther === undefined || l.multOther === '' ? null : numOr(l.multOther, null),
            cap: formulaOr(l.cap, '', true),
            groups: words(l.groups),
            cripple: formulaOr(l.cripple, '', true),
            sever: formulaOr(l.sever, '', true),
            severTypes: words(l.severTypes),
            holds: Math.max(0, Math.floor(numOr(l.holds, 0))),
            track: l.track === 'total' ? 'total' : 'hit',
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
    const mods = {};
    for (const [k, v] of Object.entries(x.mods && typeof x.mods === 'object' ? x.mods : {})) {
        const key = String(k).trim().toLowerCase();
        if (!/^[a-z][a-z0-9_-]*$/.test(key)) continue;
        const f = formulaOr(v, '', true, COND_VARS); if (f) mods[key] = f;
    }
    return {
        name: String(x.name).trim(),
        text: String(x.text || '').trim(),
        mods,
        noActions: x.noActions === true, noDefense: x.noDefense === true, stuck: x.stuck === true,
        turns: Math.max(0, Math.floor(numOr(x.turns, 1))),
        stacks: x.stacks === true,
        recover: R ? { stat: String(R.stat).trim(), mod: formulaOr(R.mod, '', true, COND_VARS), dc: formulaOr(R.dc, '', true, COND_VARS) } : null,
        while: formulaOr(x.while, '', true),
    };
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
    for (const k of ['aimBonus', 'minDamage', 'escapeDistance', 'defaultRangedRange', 'defaultMove', 'defaultHp']) {
        out[k] = numOr(src[k], DEFAULT_RULES[k]);
    }
    out.downAtHp = formulaOr(src.downAtHp, DEFAULT_RULES.downAtHp, false);
    out.deathAtHp = formulaOr(src.deathAtHp, DEFAULT_RULES.deathAtHp, true);
    out.hpRolls = (Array.isArray(src.hpRolls) ? src.hpRolls : []).filter(x => x && typeof x === 'object').map(normalizeHpRoll);
    const ini = src.initiative && typeof src.initiative === 'object' ? src.initiative : {};
    // ties: 'side' (the player's side first, the default) · 'roll' (a die roll-off) · 'order' (the order they were added in)
    out.initiative = { mode: ['side', 'stat', 'roll'].includes(ini.mode) ? ini.mode : 'side', stat: String(ini.stat || '').trim(), ties: oneOf(ini.ties, ['side', 'roll', 'order'], 'side') };
    out.hitLocations = bodyOf(src.hitLocations);
    const B = src.bodies && typeof src.bodies === 'object' && !Array.isArray(src.bodies) ? src.bodies : {};
    out.bodies = Object.fromEntries(Object.entries(B).filter(([k, v]) => String(k).trim() && v && typeof v === 'object').map(([k, v]) => [String(k).trim().toLowerCase(), bodyOf(v)]));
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
    const fv = (v, where) => formulaOr(v, '', true, ATTACK_VARS);
    const rollOf = (r) => (r && typeof r === 'object' && String(r.stat || '').trim() ? { stat: String(r.stat).trim(), mod: fv(r.mod) } : null);
    out.knockback = list(src.knockback).filter(x => fv(x.yards)).map(x => pushOf(x, fv, rollOf));
    const FA = src.fatigue && typeof src.fatigue === 'object' ? src.fatigue : {};
    out.fatigue = {
        min: formulaOr(FA.min, '', true),
        hpPerFp: Math.max(0, numOr(FA.hpPerFp, 0)),
        effects: list(FA.effects).filter(x => formulaOr(x.below, '', true) !== '').map(x => ({
            below: formulaOr(x.below, '', true), mods: modsMap(x.mods), status: x.status === 'down' ? 'down' : '', text: String(x.text || '').trim(),
            roll: rollOf(x.roll),
        })),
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
    out.held = { weapons: Math.max(0, Math.floor(numOr(HD.weapons, 0))), free: (Array.isArray(HD.free) ? HD.free : []).map(x => String(x).toLowerCase().trim()).filter(Boolean) };
    out.attacksPerWeapon = Math.max(0, Math.floor(numOr(src.attacksPerWeapon, 0)));
    const SH = src.shock && typeof src.shock === 'object' ? src.shock : {};
    out.shock = {
        per: formulaOr(SH.per, '1', false),
        max: Math.max(0, Math.floor(numOr(SH.max, 0))),
        applies: (Array.isArray(SH.applies) ? SH.applies : DEFAULT_RULES.shock.applies).map(x => String(x).toLowerCase().trim()).filter(Boolean),
    };
    const CB = src.castBreak && typeof src.castBreak === 'object' ? src.castBreak : {};
    out.castBreak = { stat: String(CB.stat || '').trim(), mod: formulaOr(CB.mod, '', true, ['INJURY']) };
    out.critSuccessMax = critOr(src.critSuccessMax);
    out.critFailureMin = critOr(src.critFailureMin);
    out.actions = (Array.isArray(src.actions) ? src.actions : [])
        .filter(a => a && a.id)
        .map(a => ({
            id: String(a.id).toLowerCase().trim().replace(/\s+/g, '_'),
            effect: EFFECTS.includes(a.effect) ? a.effect : 'none',
            skill: String(a.skill || ''),
            aliases: (Array.isArray(a.aliases) ? a.aliases : []).map(x => String(x).toLowerCase().trim()).filter(Boolean),
            ...(a.effect === 'maneuver' ? maneuverOf(a) : {}),
        }));
    out.conditions = list(src.conditions).filter(x => String(x.name || '').trim()).map(conditionOf);
    out.macros = normalizeMacroDefs(src.macros);
    return out;
}

/**
 * Home-brew macros: keywords written in a sheet's trait or item text, e.g. "{{haste}}" or "{{immunity cold}}",
 * whose meaning comes from rule data, never from the code.
 *
 * Definitions come from (later wins on the same name):
 *   1. the character sheet's rules (`macros`, sent with each character as `macroDefs`),
 *   2. this Combat rules pack (`macros`).
 *
 * A definition:
 *   { name, aliases: [], params: ["keyword"], defaults: { keyword: "" }, text: "what it does",
 *     actions: formula,          extra actions a turn
 *     actionsTimes: formula,     actions a turn are multiplied by this (haste: "2")
 *     immune: ["{keyword}"],     hits from the other side whose keywords match do nothing
 *     damageTaken: [{ match: "{keyword}", mult: formula }]   injury from matching hits × mult (0.5 resist, 2 vulnerable)
 *     mods: { attack, defense, damage, skill, resist, move, dr, all: formula,     always-on modifiers; damage may hold
 *             dice ("1d6", "{N}d6+2"), rolled with every damage roll; any other key is one defense by its name
 *             ("block": "2" adds 2 to Block only, the defense names come from the game system pack) } }
 * Formulas use the combat formula language; the params are variables in braces ({TIMES}), as are {HPMAX} {HP} {FPMAX} {FP}.
 * In `immune` / `damageTaken[].match`, {param} is replaced by the text written in the macro.
 */
import { evalFormula, formulaError, formulaVars } from '../core/formula.js';

export const MACRO_NAME_RX = /^[a-z][a-z0-9-]*$/;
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
export function normalizeMacroDef(d, bad = null) {
    if (!d || typeof d !== 'object') return null;
    const name = str(d.name).toLowerCase().replace(/^\{\{|\}\}$/g, '').trim();
    if (!MACRO_NAME_RX.test(name)) return null;
    const params = arr(d.params).map(str).filter(p => PARAM_RX.test(p));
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
        aliases: arr(d.aliases).map(a => str(a).toLowerCase()).filter(a => MACRO_NAME_RX.test(a) && a !== name),
        // mods (and damage dice) only count for attacks / abilities whose keywords match one of these ([] = always)
        only: words(d.only),
        // keywords of attacks that get through this combatant's immunities anyway ("affects insubstantial")
        immuneExcept: words(d.immuneExcept),
        // a named state (insubstantial, ethereal…): attacks between combatants in different phases do nothing,
        // unless the attack or its user `affects` the other's phase ("normal" = no phase, "*" = any)
        phase: str(d.phase),
        affects: words(d.affects),
        body: str(d.body),                       // hit-location table: one of the rules' bodies
        woundMult,                               // damage type → multiplier, replacing the attack's own (injury tolerance)
        woundMultAt: d.woundMultAt === 'all' ? 'all' : 'base', // all: also replaces location multipliers
        injuryCap: formulaOf(d.injuryCap, params, `${at} injuryCap`, bad), // most injury one hit can do ({INJURY} too)
        noWounds: d.noWounds === true,           // no crippling / severing at hit locations
        pools,                                   // resource name → added to it (current and max) when the fight starts
        attack: attackFields(d.attack && typeof d.attack === 'object' ? { ...d.attack, ...d } : d, params, at, bad), // fields for the attack it is written on (area, push, scale…)
        params,
        defaults,
        text: str(d.text),
        actions: formulaOf(d.actions, params, `${at} actions`, bad),
        actionsTimes: formulaOf(d.actionsTimes, params, `${at} actionsTimes`, bad),
        immune: arr(d.immune).map(str).filter(Boolean),
        damageTaken: arr(d.damageTaken).filter(x => x && typeof x === 'object' && str(x.match))
            .map((x, i) => ({ match: str(x.match), mult: formulaOf(x.mult, params, `${at} damageTaken[${i}].mult`, bad) || '1' })),
        mods,
        damageDice,
    };
}

/** Variables formulas in attack fields may use besides the params (see RULES.md → macros → attack fields). */
export const ATTACK_VARS = ['YARDS', 'RADIUS', 'MARGIN', 'N', 'LEVEL', 'DAMAGE', 'INJURY', 'COST', 'ROF', 'RECOIL', 'SKILL', 'CAST'];

/** "2d6+1 cut", "3d", "5 burn" → { n, sides, add, type } (null when it doesn't read). Dice counts may be formulas in braces. */
export function parseDamageText(text) {
    if (text && typeof text === 'object') return Number.isFinite(Number(text.add)) || Number(text.n) > 0 ? { n: Number(text.n) || 0, sides: Number(text.sides) || 6, add: Number(text.add) || 0, type: String(text.type || '').toLowerCase() } : null;
    const m = /^\s*(?:(\d+)\s*d\s*(\d*))?\s*([+-]\s*\d+)?\s*([a-z][a-z+\-]*)?\s*$/i.exec(String(text || ''));
    if (!m || (!m[1] && !m[3])) {
        const flat = /^\s*(\d+)\s*([a-z][a-z+\-]*)?\s*$/i.exec(String(text || ''));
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
            hits: ['all', 'enemies', 'others'].includes(A.hits) ? A.hits : 'all',
            defenses: words(A.defenses), defended: A.defended === 'half' ? 'half' : 'none',
            scatter: f(A.scatter, 'area.scatter'),
        };
    }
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
    const DL = obj(d.deliver);
    if (DL && str(DL.skill)) out.deliver = { skill: str(DL.skill), use: DL.use === 'melee' ? 'melee' : 'ranged', turns: Math.max(0, Math.floor(Number(DL.turns) || 0)), defenses: words(DL.defenses) };
    const SC = obj(d.scale);
    if (SC && f(SC.max, 'scale.max')) out.scale = { max: f(SC.max, 'scale.max'), cost: f(SC.cost, 'scale.cost'), dice: f(SC.dice, 'scale.dice'), add: f(SC.add, 'scale.add'), turns: f(SC.turns, 'scale.turns') };
    const MT = obj(d.maintain);
    if (MT && f(MT.cost, 'maintain.cost')) out.maintain = { cost: f(MT.cost, 'maintain.cost'), every: Math.max(1, Math.floor(Number(MT.every) || 1)), resource: str(MT.resource) };
    const AD = obj(d.asDefense) || (d.asDefense === true ? {} : null);
    if (AD) out.asDefense = { against: words(AD.against).filter(x => ['melee', 'ranged'].includes(x)), perTurn: Math.max(0, Math.floor(Number(AD.perTurn ?? 1) || 0)), action: AD.action === true };
    if (words(d.reaches).length) out.reaches = words(d.reaches);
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
        const n = Number.isFinite(Number(v)) && v !== '' ? Number(v) : (Number(def.defaults?.[p]) || 0);
        return `(${n})`;
    });
}
/** Attack fields that hold names or words, not formulas: params are put in as the text written in the macro. */
const TEXT_FIELDS = new Set(['track', 'condition', 'skill', 'use', 'defenses', 'match', 'center', 'hits', 'defended', 'dir', 'who', 'onFailure', 'when', 'against', 'resource', 'stat']);
/** Formula fields with those same names, by their parent field ("frag.skill", "frag.hits" are formulas). */
const FORMULA_IN = { frag: new Set(['skill', 'hits']) };
/** Every formula in an attack-fields object, params put in (as numbers); text fields get the params' text. */
function substFields(o, values, def, key = '', parent = '') {
    const text = TEXT_FIELDS.has(key) && !FORMULA_IN[parent]?.has(key);
    if (typeof o === 'string') return text ? fill(o, values) : subst(o, values, def);
    if (Array.isArray(o)) return o.map(x => substFields(x, values, def, key, parent));
    if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, substFields(v, values, def, k, key)]));
    return o;
}

const emptyEffects = () => ({ actions: 0, actionsTimes: 1, immune: [], damageTaken: [], mods: {}, damageDice: [], list: [], scoped: [], attackFx: [], immuneExcept: [], phase: '', affects: [], body: '', woundMult: {}, woundMultAt: 'base', injuryCaps: [], noWounds: false, pools: {} });

/**
 * What a character's macros do, from its macros ([{ name, arg | args, from }]) and the definitions.
 * `vars`: formula variables of the combatant ({HPMAX}…). Macros with no definition are listed in `unknown`.
 * More arguments than params: the definition applies once per group ({{immunity cold fire}} = immune to both).
 */
export function macroEffects(macros, table, vars = {}) {
    const fx = emptyEffects();
    fx.unknown = [];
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
            const fv = { ...vars };
            for (const [p, v] of Object.entries(values)) fv[p.toUpperCase()] = Number.isFinite(Number(v)) && v !== '' ? Number(v) : (Number(def.defaults[p]) || 0);
            const ev = (f, d) => { const v = evalFormula(f, fv); return v === null ? d : v; };
            if (def.actions) fx.actions += Math.floor(ev(def.actions, 0));
            if (def.actionsTimes) fx.actionsTimes *= Math.max(0, ev(def.actionsTimes, 1));
            for (const t of def.immune) { const k = fill(t, values).toLowerCase(); if (k && !fx.immune.includes(k)) fx.immune.push(k); }
            for (const x of def.damageTaken) { const k = fill(x.match, values).toLowerCase(); if (k) fx.damageTaken.push({ match: k, mult: Math.max(0, ev(x.mult, 1)), from: def.name }); }
            const only = (def.only || []).map(k => fill(k, values).toLowerCase()).filter(Boolean);
            const mods = {}, dice = [];
            for (const [k, f] of Object.entries(def.mods)) mods[k] = ev(f, 0);
            for (const dd of def.damageDice || []) { const n = Math.floor(ev(dd.count, 0)); if (n > 0) dice.push({ n, sides: dd.sides, from: def.name }); }
            if (only.length) { if (Object.keys(mods).length || dice.length) fx.scoped.push({ only, mods, damageDice: dice, from: def.name }); }
            else {
                for (const [k, v] of Object.entries(mods)) fx.mods[k] = (fx.mods[k] || 0) + v;
                fx.damageDice.push(...dice);
            }
            for (const k of def.immuneExcept || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.immuneExcept.includes(x)) fx.immuneExcept.push(x); }
            if (def.phase) fx.phase = fill(def.phase, values).toLowerCase();
            for (const k of def.affects || []) { const x = fill(k, values).toLowerCase(); if (x && !fx.affects.includes(x)) fx.affects.push(x); }
            if (def.body) fx.body = fill(def.body, values).toLowerCase();
            for (const [k, f] of Object.entries(def.woundMult || {})) fx.woundMult[fill(k, values).toLowerCase()] = Math.max(0, ev(f, 1));
            if (def.woundMultAt === 'all') fx.woundMultAt = 'all';
            if (def.injuryCap) fx.injuryCaps.push(subst(def.injuryCap, values, def));
            if (def.noWounds) fx.noWounds = true;
            for (const [k, f] of Object.entries(def.pools || {})) fx.pools[k] = (fx.pools[k] || 0) + Math.round(ev(f, 0));
            if (def.attack && Object.keys(def.attack).length) fx.attackFx.push({ from: str(m?.from), only, name: def.name, fields: substFields(def.attack, values, def) });
            const shown = def.text ? fill(def.text, values).replace(/\{\s*([A-Za-z_]+)\s*\}/g, (a, k) => (k.toUpperCase() in fv ? String(fv[k.toUpperCase()]) : a)) : '';
            fx.list.push({ name: def.name, args: g, from: str(m?.from), text: shown });
        }
    }
    return fx;
}

/** Home-brew effects of a Roll Dice source character in a fight with these Combat rules. */
export function combatantMacros(ch, rules, vars = {}) {
    const table = macroTable(ch?.macroDefs, rules?.macros);
    return macroEffects(ch?.macros, table, vars);
}

/** The words an attack or ability can be matched on: its name, the sheet's text for it, damage type, ability kind and effect. */
export function attackKeywords(w) {
    if (!w) return '';
    const parts = [w.name, w.tags, w.damage?.type, w.ability, w.ability ? w.fx : '', w.effect, ...(Array.isArray(w.keywords) ? w.keywords : [])];
    return ` ${parts.map(str).join(' ').toLowerCase().replace(/[^a-z0-9+\-]+/g, ' ')} `;
}

const has = (words, k) => {
    const phrase = k.replace(/[^a-z0-9+\-]+/g, ' ').trim();
    return !!phrase && (phrase === '*' || words.includes(` ${phrase} `));
};

/** The phase a combatant is in ('normal' when none). */
export const phaseOf = (c) => c?.homebrew?.phase || 'normal';

/**
 * Do attacks / abilities from `a` (with `w`) reach `t`? Combatants in different phases (insubstantial…) can't touch each
 * other, unless the user's `affects` or the attack's `reaches` names the target's phase ("*" = any). '' when it reaches,
 * else why not.
 */
export function phaseBlock(a, t, w) {
    if (!a || !t || a === t) return '';
    const pa = phaseOf(a), pt = phaseOf(t);
    if (pa === pt) return '';
    const reach = [...(a.homebrew?.affects || []), ...(w?.hb?.reaches || [])];
    if (reach.includes('*') || reach.includes(pt)) return '';
    return pt !== 'normal' ? `${t.id} is ${pt}` : `${a.id} is ${pa}`;
}

/** The immunity of `t` that matches attack `w` ('' when none). Attacks with one of `t`'s immuneExcept keywords get through. */
export function immunityTo(t, w) {
    const list = t?.homebrew?.immune || [];
    if (!list.length) return '';
    const words = attackKeywords(w);
    if ((t.homebrew.immuneExcept || []).some(k => has(words, k))) return '';
    return list.find(k => k === '*' || has(words, k)) || '';
}

/** Injury multiplier on `t` from its damageTaken entries that match `w`: { mult, why } (mult 1 when none). */
export function damageTakenMult(t, w) {
    const list = t?.homebrew?.damageTaken || [];
    if (!list.length) return { mult: 1, why: '' };
    const words = attackKeywords(w);
    const hits = list.filter(x => x.match === '*' || has(words, x.match));
    return { mult: hits.reduce((m, x) => m * x.mult, 1), why: hits.map(x => `${x.from} ${x.match}`).join(', ') };
}

const ALL_COVERS = ['attack', 'defense', 'skill', 'resist'];
const modOf = (mods, stat) => (Number(mods?.[stat]) || 0) + (ALL_COVERS.includes(stat) ? Number(mods?.all) || 0 : 0);
/** Does an `only` list match attack `w`? ([] = always; no attack = only unscoped ones count). */
export const onlyMatches = (only, w) => !only?.length || (!!w && only.some(k => has(attackKeywords(w), k)));

/**
 * An always-on modifier from macros (`all` covers attack, defense, skill and resist), plus the scoped ones
 * (`only`) that match attack `w`, plus the fight's situations (c.situations, set by applySituations).
 */
export function macroMod(c, stat, w = null) {
    let v = modOf(c?.homebrew?.mods, stat);
    for (const x of c?.homebrew?.scoped || []) if (w && onlyMatches(x.only, w)) v += modOf(x.mods, stat);
    for (const x of c?.situations || []) if (onlyMatches(x.only, w)) v += modOf(x.mods, stat);
    v += modOf(c?.fatigue?.mods, stat); // low-FP effects (rules.fatigue)
    return v;
}

/**
 * The level of ability / attack `w` of `c` as formulas see it ({LEVEL}): its sheet value plus the always-on macro
 * `mods.skill` (and `all`) that apply to it. Passing conditions, situations and fatigue are left out.
 */
export function levelOf(c, w) {
    let v = Number(w?.skill) || 0;
    v += modOf(c?.homebrew?.mods, 'skill');
    for (const x of c?.homebrew?.scoped || []) if (w && onlyMatches(x.only, w)) v += modOf(x.mods, 'skill');
    return v;
}

/** Damage dice from scoped macros that match attack `w`. */
export const scopedDice = (c, w) => (c?.homebrew?.scoped || []).filter(x => w && onlyMatches(x.only, w)).flatMap(x => x.damageDice || []);

/** The attack fields that apply to weapon / ability `w` of a combatant (macros written on it, or with a matching `only`). */
export function attackFieldsFor(fx, w, sameName) {
    const out = {};
    for (const x of fx?.attackFx || []) {
        const mine = x.from && sameName(x.from, w.name);
        if (!(mine || (x.only.length && onlyMatches(x.only, w)))) continue;
        for (const [k, v] of Object.entries(x.fields)) out[k] = k === 'push' && out.push ? [...out.push, ...v] : v;
    }
    return out;
}

/** Short text of a combatant's macros for the LLM / log, e.g. "haste (actions ×2), immunity cold". */
export function macroSummary(c) {
    return (c?.homebrew?.list || []).map(x => `${x.name}${x.args.length ? ` ${x.args.join(' ')}` : ''}${x.text ? ` (${x.text})` : ''}`).join(', ');
}

export { formulaVars };

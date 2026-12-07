import { norm, firstNumber } from '../core/text.js';
import { statNames } from './system.js';
import { startHeld, weaponKey } from './lookup.js';
import { combatantMacros, attackFieldsFor, isRow, macroArgs, typeKeywordMap, macroEffects, macroTable } from './homebrew.js';
import { loadAmmo } from './ammo.js';
import { formulaVars, evalFormula } from '../core/formula.js';
import { startPosture } from './posture.js';
import { startInHand } from './held.js';
import { locationList } from './locations.js';

const escRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Matches the defense names of the pack (active defenses); nothing when the pack has none. */
const defenseRx = (pack) => {
    const names = pack?.defense?.names || [];
    return names.length ? new RegExp(`\\b(${names.map(escRx).join('|')})\\b`, 'i') : /(?!)/;
};
const WEAPON_GROUP_RX = /\b(attack|melee|ranged|weapon)/i;

export function slug(s) {
    return String(s || '').toLowerCase().replace(/\(you\)/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'x';
}

/** "Reach 1", "Reach C,1", "reach 1-2" → largest number (C counts as 0, minimum 1). */
export function parseReach(text) {
    const m = /reach\s*:?\s*([c\d][c\d,\s-]*)/i.exec(text || '');
    if (!m) return null;
    const nums = m[1].split(/[,\s-]+/).filter(Boolean).map(t => (t.toLowerCase() === 'c' ? 0 : Number(t))).filter(Number.isFinite);
    return nums.length ? Math.max(1, ...nums) : null;
}

/** "Range 150/200" → 200, "range 50" → 50. */
export function parseRange(text) {
    const m = /(?:range|rng)\s*:?\s*x?(\d+)(?:\s*\/\s*x?(\d+))?/i.exec(text || '');
    return m ? Number(m[2] || m[1]) : null;
}

/** "Shots 1(2)", "shots 1 reload 2" → { shots: 1, reload: 2 } (turns to reload, at least 1); null without shots. */
export function parseShots(text) {
    const m = /\bshots?\s*:?\s*(\d+)\s*(?:\(\s*(\d+)\s*\))?/i.exec(text || '');
    if (!m || !(Number(m[1]) > 0)) return null;
    const r = /\breload\s*:?\s*(\d+)/i.exec(text || '');
    return { shots: Number(m[1]), reload: Math.max(1, Number(m[2] || r?.[1] || 1)) };
}

/** Best damage entry for an attack, by name overlap. */
export function linkDamage(attack, damages) {
    const a = norm(attack.name);
    if (!a) return null;
    const aw = new Set(a.split(' ').filter(w => w.length > 2));
    let best = null, score = 0;
    for (const d of damages) {
        const dn = norm(d.name);
        let sc = 0;
        if (dn === a) sc = 100;
        else if (dn && (dn.includes(a) || a.includes(dn))) sc = 50;
        else sc = dn.split(' ').filter(w => aw.has(w)).length * 10;
        if (sc > score) { score = sc; best = d; }
    }
    return best;
}

/** Hit points, Move, speed, DR and armor class from whatever fields the sheet source provides. */
export function readStats(ch, rules) {
    const a = ch.attributes || ch.stats || {};
    return {
        hp: firstNumber(ch.hp, ch.HP, ch.maxHp, a.hp, a.HP) ?? rules.defaultHp,
        move: firstNumber(ch.move, ch.Move, a.move, a.Move) ?? rules.defaultMove,
        speed: firstNumber(ch.speed, ch.Speed, a.speed, a.Speed) ?? 0,
        dr: Math.max(0, Math.trunc(firstNumber(ch.dr, ch.DR, a.dr, a.DR) ?? 0)),
        fp: firstNumber(ch.fp, ch.FP, ch.maxFp, a.fp, a.FP) ?? 0,
        ac: firstNumber(ch.ac, ch.AC, ch.armorClass, a.ac, a.AC) ?? null,
    };
}

/** Every attribute on the sheet (`attrs`, plus rollables in the Attributes group), under the sheet's own names. */
export function readAttrs(ch) {
    const out = {};
    const src = ch.attrs || ch.attributes || {};
    for (const [k, v] of Object.entries(src)) if (Number.isFinite(Number(v)) && v !== null && v !== '') out[k] = Number(v);
    const rollables = Array.isArray(ch.rollables) ? ch.rollables : [];
    for (const r of rollables) {
        if (!/attribute/i.test(String(r.group || ''))) continue;
        if (out[r.name] === undefined && Number.isFinite(Number(r.target))) out[r.name] = Number(r.target);
    }
    // sources without attrs or an Attributes group: rollables named like an attribute
    for (const names of Object.values(statNames())) {
        for (const k of names) {
            if (Object.keys(out).some(x => x.toLowerCase() === k.toLowerCase())) continue;
            const r = rollables.find(x => String(x.name).toLowerCase() === k.toLowerCase());
            if (r && Number.isFinite(Number(r.target))) out[k] = Number(r.target);
        }
    }
    return out;
}

/** Each attribute role (strength, agility…) → { stats: score, statNames: the sheet's name for it }. */
export function readRoles(attrs, pack) {
    const names = statNames(pack);
    const stats = {}, labels = {};
    for (const role of Object.keys(names)) {
        const key = names[role].map(n => Object.keys(attrs).find(k => k.toLowerCase() === n.toLowerCase())).find(Boolean);
        if (key !== undefined) { stats[role] = attrs[key]; labels[role] = key; }
    }
    return { stats, statNames: labels };
}

const num = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

/**
 * One attack option. Inventory weapons and abilities (spells, psionics, powers…) share this shape;
 * abilities carry `ability` (their kind) and `cost` (FP per use).
 * Explicit ranged / range / reach on the entry win over guessing from its text.
 */
function attackOption(r, dmg, rules) {
    // what the sheet's notes say (reach, range, RoF…); never its name: a name never does anything
    const text = `${r.group || ''} ${r.note || ''}`;
    const ranged = typeof r.ranged === 'boolean' ? r.ranged : r.ability && ['ranged', 'melee'].includes(r.use) ? r.use === 'ranged' : (/\branged\b/i.test(text) || parseRange(text) !== null);
    const w = {
        name: String(r.name),
        skill: Number(r.target),
        ranged,
        reach: ranged ? null : (num(r.reach) ?? parseReach(text) ?? 1),
        range: ranged ? (num(r.range) ?? parseRange(text) ?? rules.defaultRangedRange) : null,
        // n 0 = flat damage (no dice)
        damage: dmg ? { n: Number.isFinite(Number(dmg.n)) && dmg.n !== null && dmg.n !== '' ? Math.max(0, Number(dmg.n)) : 1, sides: Number(dmg.sides) || 6, add: Number(dmg.add) || 0, type: String(dmg.type || ''), mult: Number(dmg.mult) || 1,
            // dice of other sizes added to the roll (1d8 + 2d6)
            ...(Array.isArray(dmg.more) && dmg.more.some(m => Number(m.n) > 0) ? { more: dmg.more.filter(m => Number(m.n) > 0).map(m => ({ n: Math.floor(Number(m.n)), sides: Number(m.sides) || 6 })) } : {}) } : null,
        tags: `${r.note || ''} ${dmg?.note || ''}`.trim(), // the sheet's words for it (stat text: "finesse", "light"…), read by pack damage rules
        // the defenses that work against it (an ability's own list; [] = the pack decides)
        defendWith: (Array.isArray(r.defendWith) ? r.defendWith : String(r.defendWith || '').split(/[,;/]+/)).map(x => String(x).trim().toLowerCase()).filter(Boolean),
    };
    // the inventory item it comes from (NPC Book Character Sheet item blocks)
    if (String(r.item ?? '').trim()) w.item = String(r.item).trim();
    // the sheet skill it is rolled with (by name: what an effect's costSkill / severSkill matches)
    if (String(r.skillName || '').trim()) w.skillName = String(r.skillName).trim();
    // an unarmed attack (the sheet's rules unarmedAttacks): always ready, never held
    if (r.unarmed === true) w.unarmed = true;
    // mixed pools (pack dice.kinds): the row's own dice counts ({ ability: 2, proficiency: 1 }) and variables ({ SKILL: 2 })
    if (r.pool && typeof r.pool === 'object') w.pool = { ...r.pool };
    if (r.poolVars && typeof r.poolVars === 'object') w.poolVars = { ...r.poolVars };
    // an item attack set to always hit (no roll, no defense), or to hit direct (rolled, but no defense)
    if (!r.ability && ['auto', 'direct'].includes(r.hits)) w.hits = r.hits;
    // ammo of a type (the sheet's Consumes set to an ammo type): what it is loaded with now, and what it can load
    const typed = !r.ability && Array.isArray(r.ammo) ? r.ammo.find(a => a && String(a.type || '').trim()) : null;
    if (typed) {
        w.ammo = {
            type: String(typed.type).trim(), per: Math.max(0, Number(typed.per ?? 1) || 0), item: String(typed.item || '').trim(),
            choices: (Array.isArray(typed.choices) ? typed.choices : []).filter(x => x && String(x.item || '').trim()).map(x => ({
                item: String(x.item).trim(), mod: Number(x.mod) || 0, dmg: Number(x.dmg) || 0, ...(Array.isArray(x.macros) && x.macros.length ? { macros: x.macros } : {}) })),
        };
        // the sheet's numbers already hold the loaded one's modifiers
        const cur = w.ammo.choices.find(x => norm(x.item) === norm(w.ammo.item));
        w.ammo.applied = cur ? { mod: cur.mod, dmg: cur.dmg } : { mod: 0, dmg: 0 };
        w.ammo.start = w.ammo.item;
    }
    // what one item attack uses up: its ammo (an inventory item, e.g. arrows) and resource pools (Consumes blocks)
    if (!r.ability) {
        const uses = [
            ...(Array.isArray(r.ammo) ? r.ammo : []).filter(a => a && String(a.item || '').trim()).map(a => ({ resource: String(a.item).trim(), cost: Math.max(0, Number(a.per ?? 1) || 0), ammo: true })),
            ...(Array.isArray(r.costs) ? r.costs.map(x => ({ resource: String(x?.pool || x?.resource || '').trim(), cost: Math.max(0, Number(x?.per ?? x?.cost) || 0) }))
                : Number(r.cost) > 0 ? [{ resource: String(r.resource || '').trim(), cost: Number(r.cost) }] : []),
            // its own charges: one a use
            ...(r.charges && String(r.charges.pool || '').trim() ? [{ resource: String(r.charges.pool).trim(), cost: 1 }] : []),
        ].filter(u => u.cost > 0);
        if (uses.length) w.uses = uses;
    }
    // rate of fire, recoil, accuracy and armor divisor from the sheet's text ("RoF 3", "RoF 3x9", "Rcl 2", "Acc 2", "2d cut (2)")
    const wtext = `${r.note || ''} ${dmg?.note || ''}`;
    const rof = /\brof\s*:?\s*(\d+)(?:\s*[x×]\s*(\d+))?/i.exec(wtext);
    if (rof) { w.rof = Math.max(1, Number(rof[1])); if (rof[2]) w.pellets = Math.max(1, Number(rof[2])); }
    const rcl = /\brcl\s*:?\s*(\d+)/i.exec(wtext); if (rcl) w.recoil = Math.max(1, Number(rcl[1]));
    const acc = /\bacc\s*:?\s*(\d+)/i.exec(wtext); if (acc) w.acc = Number(acc[1]);
    const div = Number(dmg?.div) > 0 ? Number(dmg.div) : (() => { const m = /\(\s*(\d+(?:\.\d+)?)\s*\)/.exec(`${dmg?.note || ''}`); return m ? Number(m[1]) : null; })();
    if (div && w.damage) w.damage.div = div;
    // shots before reloading (the sheet's text: "shots 1(2)")
    const sh = !r.ability && ranged ? parseShots(`${r.note || ''} ${dmg?.note || ''}`) : null;
    if (sh) { w.shots = sh.shots; w.reload = sh.reload; w.loaded = sh.shots; }
    else if (!r.ability && Number(r.shots) > 0) { w.shots = Number(r.shots); w.reload = Math.max(1, Number(r.reload) || 1); w.loaded = r.loaded !== undefined ? Number(r.loaded) : w.shots; }
    if (r.ability) {
        w.ability = String(r.ability);
        if (Number(r.tier) > 0) w.tier = Number(r.tier);
        // turns to cast (2+: concentrate, it goes off on the last) · hits 'auto': no roll, no defense, no resistance;
        // 'direct': rolled, no defense
        w.castTime = Math.max(0, Math.floor(Number(r.castTime) || 0));
        w.hits = ['auto', 'direct'].includes(r.hits) ? r.hits : 'roll';
        w.cost = Math.max(0, Number(r.cost) || 0);
        // how it reaches (when the source leaves it out: from its range) and who it is aimed at; what it does comes from
        // its effects only (damage effects, conditions, heal…)
        w.use = ['ranged', 'melee'].includes(r.use) ? r.use : (ranged ? 'ranged' : 'melee');
        w.aim = ['enemy', 'ally', 'self', 'any'].includes(r.aim) ? r.aim : 'enemy';
        w.resist = String(r.resist || '');
        w.resource = String(r.resource || '');
        // a DC: the target saves with `resist` against it, and the user of the ability doesn't roll
        w.dc = r.dc === null || r.dc === undefined || r.dc === '' || !Number.isFinite(Number(r.dc)) ? null : Number(r.dc);
        w.save = r.save === 'half' ? 'half' : 'none';
        if (r.effect) w.effect = String(r.effect);
        // [+] Charges: one cast gives this many charges ({LEVEL}, {N} the extra power), each at its own target
        if (String(r.targets ?? '').trim()) w.multi = String(r.targets).trim();
        // [+] Can target anywhere (the sheet's rules allow it): aimed at a spot on the line, a number of yards away
        if (r.anywhere === true) w.anywhere = true;
        // [+] Item in its cost (the sheet's rules allow material costs): inventory items used up by each cast
        const mats = (Array.isArray(r.materials) ? r.materials : []).filter(m => m && String(m.item || '').trim() && Number(m.qty ?? 1) > 0);
        if (mats.length) w.uses = mats.map(m => ({ resource: String(m.item).trim(), cost: Number(m.qty ?? 1), ammo: true }));
    }
    return w;
}

/** Weapons and abilities (attack linked to damage), defenses and skills from a Roll Dice source character. */
export function readSheet(ch, rules, pack = null) {
    const DEF_RX = defenseRx(pack);
    const combat = Array.isArray(ch.combat) ? ch.combat : [];
    const rollables = Array.isArray(ch.rollables) ? ch.rollables : [];
    const damages = combat.filter(r => r && r.kind === 'damage');
    const checks = combat.filter(r => r && r.kind !== 'damage' && Number.isFinite(Number(r.target)));
    // the sheet says which defense it is (def: the sheet rules' defense key); other sources: by the pack's defense names
    const isDef = (r) => !!String(r.def ?? '').trim() || DEF_RX.test(`${r.name} ${r.group || ''}`);

    // the item a defense comes from (a parry with a sword, a shield's block): counting hands, it must be in hand
    let defenses = checks.filter(isDef).map(r => ({ name: String(r.name), value: Number(r.target), ...(String(r.item ?? '').trim() ? { item: String(r.item).trim() } : {}), ...(String(r.def ?? '').trim() ? { def: String(r.def).trim().toLowerCase() } : {}) }));
    if (!defenses.length) {
        defenses = rollables.filter(r => DEF_RX.test(r.name) && Number.isFinite(Number(r.target)))
            .map(r => ({ name: String(r.name), value: Number(r.target) }));
    }

    // ability damage only links to ability attacks, weapon damage only to weapons
    const weaponDamages = damages.filter(d => !d.ability);
    const abilityDamages = damages.filter(d => d.ability);

    const weapons = [];
    for (const r of checks.filter(r => !isDef(r))) {
        if (r.ability) {
            if (r.attack === false) continue; // utility ability: a plain roll (kept in skills)
            weapons.push(attackOption(r, linkDamage(r, abilityDamages), rules));
            continue;
        }
        const dmg = linkDamage(r, weaponDamages);
        if (!dmg && !WEAPON_GROUP_RX.test(r.group || '')) continue; // a plain skill, not an attack
        if (dmg?.item && !r.item) continue; // a skill named like an item ("Bow"): the item's own attack entry is the weapon
        weapons.push(attackOption(r, dmg, rules));
    }

    const skills = [...rollables, ...checks]
        .filter(r => Number.isFinite(Number(r.target)))
        .map(r => ({ name: String(r.name), value: Number(r.target) }));

    // spells, psionics, powers… the character has (attacks and utility ones): what free-form actions may draw on
    const powers = [...new Set([...rollables, ...checks].filter(r => r?.ability || /abilit|spell|power|psion|magic/i.test(String(r?.group || '')))
        .map(r => String(r.name)))];

    return { weapons, defenses, skills, powers };
}

/**
 * The NPC Book id of a Roll Dice character. Roll Dice prefixes each key with its source ("<source id>:<key>"),
 * and the character-sheet source's key is the NPC Book instance id (or 'user').
 */
/** Start values from the sheet's `current` (below max only; the max stays). */
export function applyCurrent(c, cur, { hpSet = false } = {}) {
    if (!cur || typeof cur !== 'object') return;
    c.hadCurrent = true; // the sheet has something stored: written back even when the fight ends at full
    const n = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.floor(Number(v)));
    // overfill (home-brew: health it ate): above its max too
    if (!hpSet && n(cur.hp) !== null) c.hp = c.homebrew?.overfill ? n(cur.hp) : Math.min(c.maxHp, n(cur.hp));
    const R = cur.resources && typeof cur.resources === 'object' ? cur.resources : {};
    for (const [name, v] of Object.entries(R)) {
        if (n(v) === null) continue;
        if (String(c.fpName || '').toLowerCase() === name.toLowerCase()) { c.fp = Math.min(c.maxFp, n(v)); continue; }
        const p = (c.pools || []).find(x => x.name.toLowerCase() === name.toLowerCase() && !x.kind);
        if (p) p.cur = Math.min(p.max, n(v));
    }
}

export function npcId(ch) {
    const key = String(ch?.key ?? '');
    const src = String(ch?.sourceId ?? '');
    if (src && key.startsWith(`${src}:`)) return key.slice(src.length + 1);
    const at = key.indexOf(':');
    return at >= 0 ? key.slice(at + 1) : key;
}

/**
 * Build a combatant.
 * @param {object} ch Roll Dice source character
 * side is the team ('player' = your party and allies, 'enemy'); role says which part of it: 'party' | 'ally' | 'enemy'.
 * @param {{id:string, side:'player'|'enemy', role?:string, controller:'user'|'llm', pos:number, hp?:number, move?:number, dr?:number, ac?:number}} opts
 * @param {object} [pack] the fight's game system pack (which defenses to read, attribute names)
 */
export function buildCombatant(ch, opts, rules, pack = null) {
    const stats = readStats(ch, rules);
    const sheet = readSheet(ch, rules, pack);
    const attrs = readAttrs(ch);
    const hp = firstNumber(opts.hp) ?? stats.hp;
    // resources abilities spend: the first is fp / maxFp, the others are pools
    const res = Array.isArray(ch.resources) ? ch.resources.filter(x => x && String(x.name || '').trim()) : [];
    const fpOpt = firstNumber(opts.fp);
    const first = res[0] ? { name: String(res[0].name), max: fpOpt ?? (Number(res[0].max) || 0) } : null;
    const macros = Array.isArray(ch.macros) ? ch.macros : [];
    // home-brew macros ({{haste}}, {{immunity cold}}…): what they do comes from the rules' macro definitions
    const homebrew = combatantMacros(ch, rules, formulaVars({ hp, maxHp: hp, fp: first ? first.max : fpOpt ?? stats.fp, maxFp: first ? first.max : fpOpt ?? stats.fp }));
    const extraTurns = homebrew.actions;
    const c = {
        id: opts.id,
        key: ch.key || '',
        npcId: npcId(ch),
        name: String(ch.name || opts.id).replace(/ \(you\)$/, ''),
        race: String(ch.race || ''), // its race, from the character sheet ('' without one): the stage 'summoned' reads it
        level: Number(ch.level) || 0, // its level, from the character sheet (0 without one): the fight variables (fightVars)
        side: opts.side,
        role: opts.role || (opts.side === 'enemy' ? 'enemy' : opts.controller === 'user' ? 'party' : 'ally'),
        controller: opts.controller,
        hp,
        maxHp: hp,
        hpName: String(ch.hpName || ''), // what the sheet's rules call health (a Consumes block that spends it names it)
        missingStat: rules.missingStat, // what a stat its sheet doesn't have counts as (the rules')
        move: firstNumber(opts.move) ?? stats.move,
        speed: stats.speed,
        dr: firstNumber(opts.dr) ?? stats.dr,
        fp: first ? first.max : fpOpt ?? stats.fp,
        maxFp: first ? first.max : fpOpt ?? stats.fp,
        fpName: first ? first.name : 'FP',
        pools: res.slice(1).map(x => ({ name: String(x.name), cur: Number(x.max) || 0, max: Number(x.max) || 0 })),
        extraTurns,
        actionsTimes: homebrew.actionsTimes,
        macros,
        homebrew,
        ac: firstNumber(opts.ac) ?? stats.ac,
        attrs,
        ...readRoles(attrs, pack),
        conditions: [],
        disarmed: [],
        defUsed: {},        // defenses used since its turn started, by kind
        attacksBy: {},      // attacks made this turn, by weapon
        charging: null,     // an ability being cast over several turns: { weapon, target, location, done, turn }
        pos: Number(opts.pos) || 0,
        status: 'ok',
        size: Number(opts.size ?? ch.size) || 1,
        aimed: false,
        // rules.postures: the one picked in the setup, else the character's own (the sheet's posture), else the default
        posture: startPosture(rules, opts.posture, ch.posture),
        ...sheet,
    };
    // what was left after its last fight (NPC Book Character Sheet `current`: { hp, resources: { name: n } }): it starts
    // the fight with that, not full (a fight-setup HP override wins)
    applyCurrent(c, ch.current, { hpSet: firstNumber(opts.hp) !== null && firstNumber(opts.hp) !== undefined });
    // a temporary combatant (the temporary effect, on a summon's sheet): it is gone after that many rounds
    if (homebrew.temporary > 0) { c.leavesIn = homebrew.temporary; c.leaveAs = homebrew.temporaryEnd || 'vanish'; }
    // rules.attrDefaults: a stat its sheet doesn't have (a creature without a sheet's Limb Health) is worked out here
    for (const [k, f] of Object.entries(rules?.attrDefaults || {})) {
        if (Object.keys(c.attrs || {}).some(x => x.toLowerCase() === k.toLowerCase())) continue;
        const v = evalFormula(f, formulaVars(c));
        if (v !== null) c.attrs = { ...(c.attrs || {}), [k]: Math.floor(v) };
    }
    // attack fields of home-brew macros (area, push, scale…) on the attacks they are written on
    const same = (from, name) => { const a = weaponKey(from), b = weaponKey(name); return !!a && !!b && (a === b || b.startsWith(a) || a.startsWith(b)); };
    for (const w of c.weapons) { const hb = attackFieldsFor(homebrew, w, same); if (Object.keys(hb).length) w.hb = hb; }
    // shots from an effect (reload): a ranged weapon whose text gave none is empty after them, and reloads at the cost
    // the effect's reload field says (bow: the minor action, crossbow: the primary)
    for (const w of c.weapons.filter(x => !x.ability && x.ranged && !x.shots && Number(x.hb?.shots) > 0)) { w.shots = Number(w.hb.shots); w.reload = 1; w.loaded = w.shots; }
    // reach effects: yards added to a melee attack's reach
    for (const w of c.weapons.filter(x => x.hb?.reachBonus && !x.ranged)) { const n = Math.floor(evalFormula(w.hb.reachBonus, formulaVars(c)) ?? 0); if (n > 0) w.reach = (Number(w.reach) || 1) + n; }
    // an attack's keywords (homebrew `only`, immunities, situations…): the effects and {{macros}} written on it, on its
    // ability or on its item. Never its name or notes words.
    for (const w of c.weapons) {
        const kw = [];
        for (const m of Array.isArray(ch.macros) ? ch.macros : []) {
            if (!m?.from || m.row === 'trait' || !isRow(m.from, w)) continue;
            // a damage effect's dice and type are not the attack's keywords: each damage part is matched on its own type
            const deals = (homebrew.dealEffects || []).includes(String(m.name || '').toLowerCase());
            kw.push(String(m.name || '').toLowerCase(), ...(deals ? [] : macroArgs(m).map(x => String(x).toLowerCase())));
        }
        if (kw.length) w.keywords = [...new Set(kw.filter(Boolean))];
    }
    // ammo types: what each ammo item does on this weapon's shot (its effects, as if written on the attack), then load
    // the one picked on the sheet; with none (no ammo of that type carried) a weapon that takes shots starts unloaded
    const table = macroTable(rules?.macros);
    for (const w of c.weapons.filter(x => x.ammo)) {
        const A = w.ammo;
        A.hbBase = w.hb ? structuredClone(w.hb) : {};
        A.kwBase = [...(w.keywords || [])];
        A.fx = {};
        for (const x of A.choices.filter(y => y.macros)) {
            const fx = macroEffects(x.macros.map(m => ({ ...m, from: w.name, row: 'attack' })), table, formulaVars(c));
            const deals = fx.dealEffects || [];
            A.fx[norm(x.item)] = {
                fields: attackFieldsFor(fx, w, same),
                scoped: fx.scoped || [],
                keywords: x.macros.flatMap(m => [String(m.name || '').toLowerCase(), ...(deals.includes(String(m.name || '').toLowerCase()) ? [] : macroArgs(m).map(y => String(y).toLowerCase()))]).filter(Boolean),
            };
        }
        loadAmmo(w, A.item);
        if (!A.item && w.shots) w.loaded = 0;
    }
    // the keywords each damage type brings (the rules' damage-type effects: cut → physical)
    const typeWords = typeKeywordMap(rules);
    for (const w of c.weapons) w.typeWords = typeWords;
    // abilities usable as a defense (macro asDefense: a blocking spell…)
    for (const w of c.weapons.filter(x => x.ability && x.hb?.asDefense)) c.defenses.push({ name: w.name, value: w.skill, ability: w.name, against: w.hb.asDefense.against, perTurn: w.hb.asDefense.perTurn });
    // worn armor with what it covers (NPC Book Character Sheet: [{ name, dr, covers: [] }]), for armor by location
    // a covers list with "all" (the sheet's slot for a piece worn everywhere) counts everywhere, like no list
    c.armor = (Array.isArray(ch.armor) ? ch.armor : []).filter(x => x && Number.isFinite(Number(x.dr))).map(x => {
        const covers = (Array.isArray(x.covers) ? x.covers : []).map(y => String(y).toLowerCase().trim()).filter(Boolean);
        return { name: String(x.name || ''), dr: Number(x.dr), covers: covers.includes('all') ? [] : covers };
    });
    // temporary resource boosts from macros (blessings and rituals done before the fight)
    for (const [name, add] of Object.entries(homebrew.pools || {})) {
        if (!add) continue;
        const n = name.toLowerCase();
        const other = c.pools.find(p => p.name.toLowerCase() === n);
        if (other) { other.cur += add; other.max += add; } else if (n === String(c.fpName).toLowerCase() || n === 'fp') { c.fp += add; c.maxFp += add; }
    }
    // inventory ammo and item charges become resources of their own, used up during the fight
    for (const p of itemPools(ch)) {
        const n = p.name.toLowerCase();
        if (n === String(c.fpName).toLowerCase() || c.pools.some(x => x.name.toLowerCase() === n)) continue;
        c.pools.push(p);
    }
    // The ancients!: scrolls become 2-use, wands gain 2x usage
    if (homebrew.scrollUsesMult > 1 || homebrew.wandUsesMult > 1) {
        const scaled = new Set();
        const scalePool = (p, mult) => {
            if (!p || !(p.max > 0) || !(mult > 1)) return;
            const k = String(p.name || '').toLowerCase();
            if (scaled.has(k)) return;
            p.cur *= mult; p.max *= mult; scaled.add(k);
        };
        for (const w of c.weapons) {
            if (!w.resource) continue;
            const kw = (w.keywords || []).map(x => String(x).toLowerCase());
            const label = `${w.name || ''} ${w.item || ''}`;
            const mult = (kw.includes('scroll') || /\bscroll\b/i.test(label)) ? homebrew.scrollUsesMult
                : (kw.includes('wand') || /\bwand\b/i.test(label)) ? homebrew.wandUsesMult : 1;
            if (!(mult > 1)) continue;
            const rk = String(w.resource).toLowerCase();
            scalePool((c.pools || []).find(x => String(x.name || '').toLowerCase() === rk), mult);
        }
        for (const p of c.pools || []) {
            if (p.kind !== 'charges') continue;
            const label = `${p.name || ''} ${p.item || ''}`;
            if (/\bscroll\b/i.test(label)) scalePool(p, homebrew.scrollUsesMult);
            else if (/\bwand\b/i.test(label)) scalePool(p, homebrew.wandUsesMult);
        }
    }
    // rules conditions that are on by themselves while their formula is true (conditions[].while)
    c.autoConditions = structuredClone((rules?.conditions || []).filter(x => x.while));
    c.wounds = {};       // hit location → { injury, state: 'crippled' | 'severed' }
    // an effect's `missing` locations (a missing arm, leg or eye): gone from the start (no bleeding: long healed);
    // `from`: the trait that says so (a regrown limb takes it off the sheet)
    for (const n of homebrew.missing || []) c.wounds[n] = { injury: 0, state: 'severed', missing: true, ...(homebrew.missingFrom?.[n] ? { from: homebrew.missingFrom[n] } : {}) };
    // what it can hold and how many hands each takes (NPC Book Character Sheet: holdable [{ name, hands }])
    c.itemHands = {}; c.itemNames = {};
    c.handLabels = { primary: String(ch.hands?.primary || '').trim() || 'primary hand', off: String(ch.hands?.off || '').trim() || 'off-hand' };
    for (const x of Array.isArray(ch.holdable) ? ch.holdable : []) {
        const n = String(x?.name || '').trim();
        if (!n) continue;
        c.itemHands[norm(n)] = Number(x.hands) === 2 ? 2 : 1;
        c.itemNames[norm(n)] = n;
    }
    // each item's tags (engine/vars.js {WORN_<tag>} / {HELD_<tag>}): the effects written on the item itself, names and arguments
    c.itemTags = {};
    for (const m of Array.isArray(ch.macros) ? ch.macros : []) {
        if (m?.row !== 'item' || !String(m.from || '').trim()) continue;
        const k = norm(m.from);
        c.itemTags[k] = [...new Set([...(c.itemTags[k] || []), String(m.name || '').toLowerCase(), ...macroArgs(m).map(x => String(x).toLowerCase())].filter(Boolean))];
    }
    // an item tagged unarmed (knuckles): its attacks count as unarmed ones (the "unarmed" attack keyword)
    for (const w of c.weapons || []) if (w.item && (c.itemTags[norm(w.item)] || []).includes('unarmed')) w.unarmed = true;
    // what is put away (NPC Book Character Sheet: stowed [item names], only when its rules define an equipFlag, e.g. in the
    // pack rather than sheathed): readying one of them costs economy.costs.ready_stowed when the rules set that
    c.stowed = (Array.isArray(ch.stowed) ? ch.stowed : []).map(n => norm(n)).filter(Boolean);
    // what is in hand: the fight setup's pick, else the sheet's Equipment tab (held { primary, off }), else its best weapons
    c.held = startHeld(rules, c);
    // (a setup pick with both hands empty: empty hands)
    const asked = opts.held?.set || (opts.held && (opts.held.primary || opts.held.off)) ? opts.held : ch.held;
    startInHand(rules, c, asked && typeof asked === 'object' ? asked : null);
    // hands that can hold nothing (home-brew noHold): empty, whatever was asked
    if (c.homebrew?.noHold) { c.held = []; if (c.inHand) c.inHand = { primary: '', off: '' }; }
    if (c.inHand) c.startHand = { ...c.inHand };
    const locs = locationList({ rules }, c);
    const legs = locs.filter(l => (l.groups || []).includes('leg') || /\bleg\b|foreleg|hind leg/i.test(l.name || ''));
    c.legCount = legs.length || 2;
    return c;
}

/**
 * Ammo and item charges on a Roll Dice character's combat entries, as resources:
 * [{ name, cur, max, kind: 'ammo' | 'charges', item? }]. Ammo is the inventory item an attack uses (e.g. "Arrows",
 * shared by every weapon that shoots it); charges are an item's own pool, named as the ability's resource
 * ("Charges (Magic wand)"). Unlimited charges are kept with max 0 (not tracked), so they are never paid from FP.
 */
export function itemPools(ch) {
    const out = [];
    const add = (name, cur, max, kind, item = '') => {
        const n = String(name || '').trim();
        if (!n) return;
        const had = out.find(p => p.name.toLowerCase() === n.toLowerCase());
        if (had) { had.cur = Math.max(had.cur, cur); had.max = Math.max(had.max, max); return; }
        out.push({ name: n, cur, max, kind, ...(item ? { item } : {}) });
    };
    for (const r of Array.isArray(ch?.combat) ? ch.combat : []) {
        if (!r || r.kind === 'damage') continue;
        for (const a of Array.isArray(r.ammo) ? r.ammo : []) {
            const left = Math.max(0, Math.floor(Number(a?.left) || 0));
            add(a?.item, left, left, 'ammo');
            // an ammo type: every carried item of it can be loaded, so each is a pool
            for (const x of Array.isArray(a?.choices) ? a.choices : []) { const n = Math.max(0, Math.floor(Number(x?.left) || 0)); add(x?.item, n, n, 'ammo'); }
        }
        // an item attack's own charges (a sheet attack block's [+] Uses / charges): one per use
        if (!r.ability && r.charges && typeof r.charges === 'object' && String(r.charges.pool || '').trim()) {
            const left = Math.max(0, Number(r.charges.left) || 0);
            const max = Math.max(left, Number(r.charges.max) || 0);
            if (!out.some(p => p.name.toLowerCase() === String(r.charges.pool).trim().toLowerCase())) {
                out.push({ name: String(r.charges.pool).trim(), cur: left, max, start: left, kind: 'charges', item: String(r.item || '').trim(), attack: String(r.name || ''), recharge: String(r.charges.recharge || '') });
            }
        }
        // an ability's material cost: the inventory items it uses up (tracked even when none is carried: then it can't be cast)
        if (r.ability) for (const m of Array.isArray(r.materials) ? r.materials : []) {
            const left = Math.max(0, Math.floor(Number(m?.left) || 0));
            add(m?.item, left, Math.max(left, 1), 'ammo');
        }
        if (r.ability && r.charges && typeof r.charges === 'object') {
            const left = r.charges.left === null || r.charges.left === undefined || r.charges.left === '' ? null : Math.max(0, Number(r.charges.left) || 0);
            const max = Number(r.charges.max) > 0 ? Number(r.charges.max) : 0;
            const name = String(r.resource || '').trim() || `${String(r.charges.pool || 'Charges').trim()}${r.item ? ` (${String(r.item).trim()})` : ''}`;
            if (left === null) add(name, 0, 0, 'charges', String(r.item || '').trim());
            else add(name, left, Math.max(left, max), 'charges', String(r.item || '').trim());
        }
    }
    return out;
}

/** Give each entry an id; repeats of a name get #1, #2… */
export function assignIds(entries) {
    const counts = {};
    for (const e of entries) counts[slug(e.name)] = (counts[slug(e.name)] || 0) + (e.count || 1);
    const seen = {};
    const out = [];
    for (const e of entries) {
        const base = slug(e.name);
        for (let i = 0; i < (e.count || 1); i++) {
            seen[base] = (seen[base] || 0) + 1;
            out.push({ ...e, id: counts[base] > 1 ? `${base}#${seen[base]}` : base });
        }
    }
    return out;
}

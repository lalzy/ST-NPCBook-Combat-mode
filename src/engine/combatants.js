import { norm, firstNumber } from '../core/text.js';
import { ROLES, statNames } from './system.js';

const RANGED_RX = /\b(bows?|crossbows?|slings?|guns?|pistols?|rifles?|muskets?|blasters?|thrown|throwing|javelins?|darts?|ranged|spit)\b/i;
const DEFAULT_DEFENSES = ['dodge', 'parry', 'block'];
const escRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Matches the defense names of the pack (active defenses); nothing when the pack has none. */
const defenseRx = (pack) => {
    const names = pack?.defense ? pack.defense.names : DEFAULT_DEFENSES;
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
        move: firstNumber(ch.move, ch.Move, ch.basicMove, a.move, a.Move, a['Basic Move']) ?? rules.defaultMove,
        speed: firstNumber(ch.speed, ch.basicSpeed, a.speed, a['Basic Speed']) ?? 0,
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
    // older sources: only rollables named like an attribute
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
    for (const role of ROLES) {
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
    const text = `${r.name} ${r.group || ''} ${r.note || ''} ${dmg?.name || ''}`;
    const ranged = typeof r.ranged === 'boolean' ? r.ranged : RANGED_RX.test(text);
    const w = {
        name: String(r.name),
        skill: Number(r.target),
        ranged,
        reach: ranged ? null : (num(r.reach) ?? parseReach(text) ?? 1),
        range: ranged ? (num(r.range) ?? parseRange(text) ?? rules.defaultRangedRange) : null,
        damage: dmg ? { n: Number(dmg.n) || 1, sides: Number(dmg.sides) || 6, add: Number(dmg.add) || 0, type: String(dmg.type || ''), mult: Number(dmg.mult) || 1 } : null,
    };
    if (r.ability) {
        w.ability = String(r.ability);
        w.cost = Math.max(0, Number(r.cost) || 0);
        // what it does (NPC Book Character Sheet 1.2+); older sheets: ranged/melee damage
        w.use = ['ranged', 'melee', 'utility'].includes(r.use) ? r.use : (ranged ? 'ranged' : 'melee');
        w.fx = ['damage', 'heal', 'fp', 'buff', 'debuff', 'stun', 'disarm', 'none'].includes(r.fx) ? r.fx : 'damage';
        w.aim = ['enemy', 'ally', 'self', 'any'].includes(r.aim) ? r.aim : (['heal', 'fp', 'buff'].includes(w.fx) ? 'ally' : 'enemy');
        w.resist = String(r.resist || '');
        if (['buff', 'debuff'].includes(w.fx)) { w.stat = String(r.stat || 'all'); w.mod = Number(r.mod) || 0; }
        if (['buff', 'debuff', 'stun'].includes(w.fx)) w.duration = Math.max(1, Number(r.duration) || (w.fx === 'stun' ? 1 : 3));
        if (r.amount && Number.isFinite(Number(r.amount.n))) w.amount = { n: Number(r.amount.n), sides: Number(r.amount.sides) || 6, add: Number(r.amount.add) || 0 };
        if (r.effect) w.effect = String(r.effect);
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
    const isDef = (r) => DEF_RX.test(`${r.name} ${r.group || ''}`);

    let defenses = checks.filter(isDef).map(r => ({ name: String(r.name), value: Number(r.target) }));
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
            weapons.push(attackOption(r, !r.fx || r.fx === 'damage' ? linkDamage(r, abilityDamages) : null, rules));
            continue;
        }
        const dmg = linkDamage(r, weaponDamages);
        if (!dmg && !WEAPON_GROUP_RX.test(r.group || '')) continue; // a plain skill, not an attack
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
    return {
        id: opts.id,
        key: ch.key || '',
        npcId: npcId(ch),
        name: String(ch.name || opts.id).replace(/ \(you\)$/, ''),
        side: opts.side,
        role: opts.role || (opts.side === 'enemy' ? 'enemy' : opts.controller === 'user' ? 'party' : 'ally'),
        controller: opts.controller,
        hp,
        maxHp: hp,
        move: firstNumber(opts.move) ?? stats.move,
        speed: stats.speed,
        dr: firstNumber(opts.dr) ?? stats.dr,
        fp: firstNumber(opts.fp) ?? stats.fp,
        maxFp: firstNumber(opts.fp) ?? stats.fp,
        ac: firstNumber(opts.ac) ?? stats.ac,
        attrs,
        ...readRoles(attrs, pack),
        conditions: [],
        disarmed: [],
        pos: Number(opts.pos) || 0,
        status: 'ok',
        aimed: false,
        ...sheet,
    };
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

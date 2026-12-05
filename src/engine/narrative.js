/**
 * Free-form ("narrative") actions: "I demand it surrender", "I tie it up with my rope".
 *
 * Common-sense rulings shared by most tabletop games, in our own words:
 *  - the actor rolls a skill if the sheet has a fitting one, else a plain attribute;
 *  - the situation adds or takes away a few points (how hurt the target is, who's stronger,
 *    who's outnumbered, whether its friends are falling, whether it can fight back at all);
 *  - a target that is still able to resist gets a resistance roll and must beat the actor's margin;
 *  - the effect only happens if the actor wins.
 * Every modifier is listed and editable before the roll. The LLM may suggest one extra modifier (clamped).
 * Pure: no DOM.
 */
import { byId, log, active, helpless } from './state.js';
import { dist, opponents, allies } from './geometry.js';
import { check as rollCheck, describeRoll, packOf, needsText, roleOf } from './system.js';
import { attrValue, attrName, attrRoll, condMod, isStunned, addCondition, disarm } from './effects.js';
import { checkOver, attack, runQueue } from './resolve.js';
import { knockedDown } from './wounds.js';
import { evalFormula } from '../core/formula.js';

/** The attribute roles a fight's pack names (its own list). */
export const attrRoles = (pack) => (pack?.stats && typeof pack.stats === 'object' ? Object.keys(pack.stats).filter(r => (pack.stats[r] || []).length) : []);
/** The fight's pack caps: the most the situation adds up to, and the most an LLM judgement may add (either way). */
export const capsOf = (check) => ({ situation: Number(check?.caps?.situation) || 0, judge: Number(check?.caps?.judge) || 0 });

/**
 * How a free-form action is resolved (engine modes):
 *  attack    → an improvised weapon through the normal attack → defense → damage path
 *  contest   → the actor's roll, then the target resists and must beat the margin
 *  check     → a plain roll against the actor's skill or attribute, no resistance
 *  narrative → no roll: it just happens, and the LLM narrates it
 */
export const MODES = {
    attack: 'Improvised attack (attack roll, target defends, damage)',
    contest: 'Contest (you roll, the target resists)',
    check: 'Plain check (one roll, nobody resists)',
    narrative: 'No roll (it just happens; the LLM narrates)',
};

/** The fight's free-form rules (rules.narrative: intents, effects, improvised weapons…). */
export const narrativeOf = (st) => st.rules.narrative;
const rxOf = (src) => (src ? new RegExp(src, 'i') : null);
/** One intent by id, or the fallback one (no words). */
export function intentOf(N, id) {
    return N.intents.find(x => x.id === id) || N.intents.find(x => !x.match) || N.intents[N.intents.length - 1];
}
export const fallbackIntent = (N) => (N.intents.find(x => !x.match) || N.intents[N.intents.length - 1]).id;
export const attackIntent = (N) => N.intents.find(x => x.mode === 'attack')?.id || null;

/** Best guess at the intent from the player's words (the rules' intents, in order). Throwing / swinging an object counts as the attack intent. */
export function guessIntent(text, N) {
    const t = String(text || '');
    const I = N.improvised;
    for (const x of N.intents) {
        if (x.match && rxOf(x.match).test(t)) return x.id;
        if (x.mode === 'attack' && rxOf(I.objects)?.test(t) && /\b(at|into|over|on)\b/i.test(t) && rxOf(I.hitWords)?.test(t)) return x.id;
    }
    return fallbackIntent(N);
}

// ── what a character can even attempt ─────────────────────────────────

/**
 * Why the actor can't even attempt this, or '' if they can. The engine only rules out what it can tell from the
 * sheet: supernatural feats (the rules' `supernatural` words) without any spell or power on it, and objects nobody can
 * lift (`immovable`). The LLM judge checks the rest.
 */
export function feasibility(a, text, object = '', N) {
    if (!a) return '';
    const t = `${text || ''} ${object || ''}`;
    const sup = rxOf(N.supernatural);
    if (sup && Array.isArray(a.powers) && !a.powers.length && sup.test(t)) {
        return `${a.id} has no spells, psionics or powers on the sheet: "${sup.exec(t)[0]}" is impossible for them`;
    }
    if (!N.immovable) return '';
    // the object itself, or "throw / lift / grab … <thing>" in the words (not "slam him into the wall")
    const imm = rxOf(N.immovable);
    const said = new RegExp(`${N.liftVerbs || ''}${N.immovable.replace(/^\\b/, '')}`, 'i');
    const big = imm.exec(object || '') || said.exec(text || '');
    if (big) return `nobody can lift or throw a ${big[big.length - 1].toLowerCase()}`;
    return '';
}

// ── improvised weapons ────────────────────────────────────────────────

/** An improvised weapon from the player's words. Damage and range come from the rules' sizes and the strength bonus. */
export function improvisedWeapon(a, text, { size, ranged, object, type } = {}, N) {
    const I = N.improvised;
    const t = String(text || '');
    const obj = object || (rxOf(I.objects)?.exec(t)?.[1] || 'object').toLowerCase();
    const sz = I.sizes[size] ? size : ((I.sizeOrder || Object.keys(I.sizes)).find(k => I.sizes[k]?.match && (rxOf(I.sizes[k].match).test(obj) || rxOf(I.sizes[k].match).test(t))) || I.defaultSize);
    const thrown = typeof ranged === 'boolean' ? ranged : !!rxOf(I.throwWords)?.test(t);
    const dtype = I.types[type] !== undefined ? type : (Object.entries(I.types).find(([, m]) => m && rxOf(m).test(`${obj} ${t}`))?.[0] || I.defaultType);
    return buildImprovised(a, { object: obj, size: sz, ranged: thrown, type: dtype }, N);
}

/** Damage and range for an improvised weapon, clamped to the rules' limits. */
export function buildImprovised(a, { object, size, ranged, type, n, add }, N) {
    const I = N.improvised;
    const sizeId = I.sizes[size] ? size : I.defaultSize;
    const S = I.sizes[sizeId];
    const ST = attrValue(a, I.strength);
    const bonus = clamp(Math.trunc(evalFormula(I.bonus, { ST }) ?? 0), I.bonusMin, I.bonusMax);
    const dice = clamp(Math.trunc(Number(n ?? S.n)) || 1, 1, I.maxDice);
    const plus = clamp(Math.trunc(Number(add ?? S.add + bonus)) || 0, I.addMin, I.addMax);
    const t = I.types[type] !== undefined ? type : I.defaultType;
    return {
        object: String(object || 'object').slice(0, 40), size: sizeId, ranged: !!ranged, type: t,
        reach: 1, range: ranged ? Math.max(I.minRange, Math.round(ST * S.throwRange)) : null,
        damage: { n: dice, sides: Math.max(1, Math.trunc(Number(S.sides)) || 6), add: plus, type: t, mult: 1 },
    };
}

/** Why `a` can't use an object of this size ('' = it can): the size's `need` (a formula on {ST}) is not met. */
export function sizeBlocked(a, size, N, pack = null) {
    const I = N.improvised;
    const S = I.sizes[size];
    if (!S?.need) return '';
    if (evalFormula(S.need, { ST: attrValue(a, I.strength) })) return '';
    const stat = attrName(a, I.strength, pack);
    return `${a.id} is not strong enough for a ${size} object (it needs ${String(S.need).replace(/\{ST\}/g, stat)}; ${stat} ${attrValue(a, I.strength)})`;
}

const damageText = (d) => `${d.n}d${d.sides || 6}${d.add ? (d.add > 0 ? `+${d.add}` : d.add) : ''} ${d.type}`;
export const weaponText = (w) => `${w.ranged ? 'thrown' : 'swung'} ${w.object} · ${damageText(w.damage)} · ${w.ranged ? `range ${w.range} yd` : 'reach 1'}`;

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const hpFrac = (c) => (c.maxHp > 0 ? c.hp / c.maxHp : 1);
const out = (c) => c && ['down', 'dead', 'fled', 'surrendered', 'bound'].includes(c.status);

/**
 * Skills and attributes the actor could roll: [{ name, value, kind, role? }].
 * Attribute values are what the fight's pack rolls with (the score, or its modifier in d20-style packs).
 */
export function rollOptions(c, st = null) {
    const pack = st ? packOf(st) : null;
    const seen = new Set();
    const list = attrRoles(pack).map(r => ({ name: attrName(c, r, pack), value: st ? attrRoll(st, c, r) : attrValue(c, r), kind: 'attribute', role: r }))
        .filter(x => !seen.has(x.name.toLowerCase()) && seen.add(x.name.toLowerCase())); // one stat may fill two roles
    for (const s of c.skills || []) {
        if (seen.has(s.name.toLowerCase())) continue;
        seen.add(s.name.toLowerCase());
        list.push({ name: s.name, value: s.value, kind: 'skill' });
    }
    return list;
}

const statRoll = (st, c, role) => ({ name: attrName(c, role, packOf(st)), value: attrRoll(st, c, role), kind: 'attribute', role });
const skillNamed = (c, names) => {
    for (const want of names) {
        const hit = (c.skills || []).find(s => s.name.toLowerCase() === want.toLowerCase() || s.name.toLowerCase().startsWith(want.toLowerCase()));
        if (hit) return { name: hit.name, value: hit.value, kind: 'skill' };
    }
    return null;
};

function pickRoll(st, c, intent, weapon = null) {
    const N = narrativeOf(st);
    if (weapon) return skillNamed(c, N.improvised.skills[weapon.ranged ? 'thrown' : 'swung'] || []) || statRoll(st, c, N.improvised.stat);
    const x = intentOf(N, intent);
    const hit = skillNamed(c, x.skills);
    if (hit) return hit;
    if (x.weaponSkill) {
        const w = (c.weapons || []).filter(w => !w.ability).reduce((b, w) => (!b || w.skill > b.skill ? w : b), null);
        if (w) return { name: w.name, value: w.skill, kind: 'skill' };
    }
    return statRoll(st, c, x.stat);
}

/** The target's resistance: the best of the intent's `resist` roles (none: no resistance). */
function resistance(st, t, intent) {
    const roles = intentOf(narrativeOf(st), intent).resist || [];
    if (!roles.length) return null;
    const best = roles.reduce((b, r) => (b === null || attrValue(t, r) > attrValue(t, b) ? r : b), null);
    return statRoll(st, t, best);
}

/** The situation, as a list of labelled modifiers: the intent's `situation` list, read from the rules. */
function situation(st, a, t, intent, text) {
    const m = [];
    const add = (label, value) => { if (value) m.push({ label, value, on: true }); };
    if (!t) return m;
    const N = narrativeOf(st);
    const f = hpFrac(t);
    for (const s of intentOf(N, intent).situation || []) {
        switch (s.kind) {
            case 'targetHurt': {
                const band = (N.targetHurt || []).find(b => f >= Number(b.atLeast));
                if (band) add(`${t.id} ${band.text} (${t.hp}/${t.maxHp} HP)`, Number(band.mod) || 0);
                break;
            }
            case 'compare': {
                const av = attrValue(a, s.role), tv = attrValue(t, s.role);
                add(`${attrName(a, s.role, packOf(st))} ${av} vs ${tv}${av > tv ? ` (${a.id} is stronger)` : av < tv ? ` (${t.id} is stronger)` : ''}`, clamp(Math.trunc((av - tv) / (Number(s.div) || 1)), -s.max, s.max));
                break;
            }
            case 'actorHurt': if (hpFrac(a) < Number(s.below)) add(`${a.id} ${s.text}`, Number(s.mod) || 0); break;
            case 'outnumbered': {
                const mine = opponents(st, t).length; // the actor's side, as seen by the target
                const theirs = allies(st, t).length + 1;
                add(mine > theirs ? `${t.id}'s side is outnumbered (${theirs} vs ${mine})` : `${t.id}'s side has more fighters (${theirs} vs ${mine})`, clamp(mine - theirs, -s.max, s.max));
                break;
            }
            case 'fallen': {
                const fallen = st.combatants.filter(c => c.side === t.side && c.id !== t.id && out(c)).length;
                add(`${fallen} of ${t.id}'s side already fell, fled or gave up`, clamp(fallen, 0, s.max));
                break;
            }
            case 'stunned': if (isStunned(t)) add(`${t.id} is stunned`, Number(s.mod) || 0); break;
            case 'nearDeath': if (f < Number(s.below)) add(`${t.id} is near death and weak (${t.hp}/${t.maxHp} HP)`, Number(s.mod) || 0); break;
            case 'words': if (s.match && rxOf(s.match).test(text)) add(s.text, Number(s.mod) || 0); break;
            default: break;
        }
    }
    return m;
}

/**
 * Work out the check for a free-form action. Nothing is rolled or changed here.
 * @returns {object} check: { text, intent, actor, target, roll:{name,value,kind}, mods:[{label,value,on}], resist:{name,value}|null, effect, auto, blocked, notes:[] }
 */
export function proposeCheck(st, actorId, targetId, text, intent = null, mode = null, weaponOpts = null) {
    const N = narrativeOf(st);
    if (!intent) intent = guessIntent(text, N);
    const a = byId(st, actorId);
    const t = targetId ? byId(st, targetId) : null;
    const x = intentOf(N, intent);
    intent = x.id;
    const m = MODES[mode] ? mode : x.mode;
    if (m === 'attack') return proposeAttack(st, a, t, String(text || '').trim(), intent, weaponOpts);
    if (x.mode === 'attack') return proposeCheck(st, actorId, targetId, text, fallbackIntent(N), m);
    const check = { text: String(text || '').trim(), intent, mode: m, actor: actorId, target: t?.id || null, roll: a ? pickRoll(st, a, intent) : null, mods: [], resist: null, effect: m === 'check' && x.mode !== 'check' ? 'none' : x.effect, auto: m === 'narrative', blocked: '', notes: [], caps: { ...packOf(st).caps } };
    if (!a) { check.blocked = 'No actor'; return check; }
    const why = feasibility(a, check.text, '', N);
    if (why) { check.blocked = `Impossible: ${why}`; check.impossible = true; return check; }
    if (m === 'narrative') { check.effect = 'none'; check.notes.push('No roll: it simply happens, and the LLM narrates it.'); return check; }
    if (x.effect !== 'none' && !t) { check.blocked = 'Pick a target'; return check; }
    if (t && x.melee && dist(a, t) > 1) check.blocked = `${t.id} is ${dist(a, t)} yd away: get within 1 yd first`;
    if (x.effect === 'kill' && t) {
        if (!helpless(t)) check.blocked = `${t.id} is ${t.status === 'ok' ? 'still fighting: attack it instead' : t.status}`;
        else { check.auto = true; check.resist = null; check.notes.push(`${t.id} is ${t.status} and helpless: no roll needed`); }
        return check;
    }
    if (t && x.effect !== 'none' && t.status !== 'ok') {
        if (x.effect === 'bind' && ['down', 'surrendered'].includes(t.status)) { check.auto = true; check.notes.push(`${t.id} is ${t.status} and can't resist: no roll needed`); }
        else check.blocked = `${t.id} is ${t.status}`;
    }
    check.mods = situation(st, a, t, intent, check.text);
    // a skill roll counts the modifiers scoped to that skill too (macro `skills`: Silver-tongued on Persuasion)
    const cond = condMod(a, 'skill', check.roll?.kind === 'skill' && check.roll.name ? { skillName: check.roll.name } : null);
    if (cond) check.mods.push({ label: 'Conditions on the actor', value: cond, on: true });
    if (t && t.status === 'ok' && m === 'contest') check.resist = resistance(st, t, intent);
    if (t && t.side === a.side && check.resist) { check.resist = null; check.notes.push(`${t.id} is on your side and won't resist`); }
    return check;
}

/** An improvised attack: the attack roll, then the target's own defense, then damage, through the normal attack path. */
function proposeAttack(st, a, t, text, intent, weaponOpts) {
    const N = narrativeOf(st);
    const weapon = a ? (weaponOpts ? buildImprovised(a, { ...weaponOpts, n: weaponOpts.n ?? weaponOpts.damage?.n, add: weaponOpts.add ?? weaponOpts.damage?.add }, N) : improvisedWeapon(a, text, {}, N)) : null;
    const check = { text, intent: attackIntent(N) || intent, mode: 'attack', actor: a?.id || null, target: t?.id || null, roll: a ? pickRoll(st, a, intent, weapon) : null, mods: [], resist: null, effect: 'damage', auto: false, blocked: '', notes: [], weapon, caps: { ...packOf(st).caps } };
    if (!a) { check.blocked = 'No actor'; return check; }
    const why = feasibility(a, text, weapon?.object, N);
    if (why) { check.blocked = `Impossible: ${why}`; check.impossible = true; return check; }
    const weak = sizeBlocked(a, weapon.size, N, packOf(st));
    if (weak) { check.blocked = `Impossible: ${weak}`; check.impossible = true; return check; }
    if (!t) { check.blocked = 'Pick a target'; return check; }
    if (t.status !== 'ok') check.blocked = `${t.id} is ${t.status}`;
    else if (t.side === a.side) check.notes.push(`${t.id} is on your side`);
    const d = dist(a, t);
    if (!check.blocked && !weapon.ranged && d > 1) check.blocked = `${t.id} is ${d} yd away: get within 1 yd, or throw it`;
    if (!check.blocked && weapon.ranged && d > weapon.range) check.blocked = `${t.id} is ${d} yd away; you can throw a ${weapon.size} object about ${weapon.range} yd`;
    check.mods.push({ label: `Improvised weapon (not made for fighting, ${weapon.size})`, value: Number(N.improvised.sizes[weapon.size].penalty) || 0, on: true });
    const L = N.improvised.longThrow;
    if (L && weapon.ranged && d > L.from) check.mods.push({ label: `Long throw (${d} yd)`, value: -Math.min(L.max, Math.floor((d - L.from) / L.per) + 1), on: true });
    if (isStunned(t)) check.notes.push(`${t.id} is stunned: its defense is worse`);
    check.notes.push(packOf(st).defense.model === 'passive' ? `The roll must reach ${t.id}'s ${packOf(st).defense.passiveName}, as for any attack` : `${t.id} defends as against any attack`);
    return check;
}

/** Sum of the situation (clamped) and the other modifiers that are switched on. */
export function checkTarget(check) {
    const on = (check.mods || []).filter(m => m.on);
    const lim = capsOf(check).situation;
    const sit = clamp(on.filter(m => !m.free).reduce((n, m) => n + (Number(m.value) || 0), 0), -lim, lim);
    const free = on.filter(m => m.free).reduce((n, m) => n + (Number(m.value) || 0), 0);
    return (Number(check.roll?.value) || 0) + sit + free;
}

/** Add the LLM's judgement: its skill / resistance / intent picks, and one modifier clamped to the pack's judge cap. */
export function applyJudgement(st, check, j) {
    const a = byId(st, check.actor);
    if (j.possible === false) {
        return { ...check, blocked: `Impossible: ${j.why || `${a?.id || 'the actor'} doesn't have what this takes`}`, impossible: true, mods: (check.mods || []).filter(m => !m.llm) };
    }
    let next = check;
    const N = narrativeOf(st);
    const mode = MODES[j.mode] ? j.mode : null;
    const intent = N.intents.some(x => x.id === j.intent) ? j.intent : check.intent;
    if (mode === 'attack') {
        const w = a ? improvisedWeapon(a, check.text, { size: j.size, ranged: j.thrown, object: j.object, type: j.type }, N) : null;
        next = proposeCheck(st, check.actor, check.target, check.text, attackIntent(N), 'attack', w);
    } else if ((mode && mode !== check.mode) || intent !== check.intent) {
        next = proposeCheck(st, check.actor, check.target, check.text, intentOf(N, intent).mode === 'attack' ? fallbackIntent(N) : intent, mode);
    }
    next.mods = [...next.mods.filter(m => !m.llm), ...(check.mods || []).filter(m => m.free && !m.llm)];
    if (j.skill && a) {
        const want = String(j.skill).toLowerCase();
        const role = roleOf(want, packOf(st));
        const opt = rollOptions(a, st).find(o => o.name.toLowerCase() === want || (role && o.role === role));
        if (opt) next.roll = opt;
        else next.notes = [...next.notes, `The LLM suggested "${j.skill}", which isn't on ${a.id}'s sheet: kept ${next.roll?.name}`];
    }
    const t = next.target ? byId(st, next.target) : null;
    if (t && j.resist && next.mode === 'contest') {
        if (/^none$/i.test(j.resist)) next.resist = null;
        else if (roleOf(j.resist, packOf(st))) next.resist = statRoll(st, t, roleOf(j.resist, packOf(st)));
    }
    const raw = Math.trunc(Number(j.modifier) || 0);
    const jl = capsOf(next).judge;
    const mod = clamp(raw, -jl, jl);
    if (mod) next.mods.push({ label: `LLM judgement${j.why ? `: ${j.why}` : ''}${raw !== mod ? ` (asked ${raw > 0 ? '+' : ''}${raw}, capped)` : ''}`, value: mod, on: true, free: true, llm: true });
    else if (j.why) next.notes = [...next.notes, `LLM: ${j.why}`];
    return next;
}

/** Roll it and apply the effect. Logs every number so the LLM can narrate it next turn. */
export function narrativeAction(st, check) {
    const a = byId(st, check.actor);
    if (st.phase !== 'player' || st.pending || !active(a) || check.blocked) return null;
    const t = check.target ? byId(st, check.target) : null;
    const N = narrativeOf(st);
    const said = check.text ? `"${check.text}"` : intentOf(N, check.intent).label;
    const sign = (n) => (n >= 0 ? `+${n}` : `${n}`);
    const total = checkTarget(check);
    if (check.mode === 'narrative') {
        log(st, `${a.id}: ${said}${t ? ` (to ${t.id})` : ''} · no roll, it simply happens (the LLM narrates it)`);
        a.acted = true;
        return true;
    }
    if (check.mode === 'attack') {
        const w = check.weapon;
        const mods = (check.mods || []).filter(m => m.on && m.value).map(m => `${sign(Number(m.value))} ${m.label}`).join('; ');
        log(st, `${a.id} tries: ${said} (on ${t.id}) · improvised attack, ${weaponText(w)} · ${check.roll.name} ${check.roll.value}${mods ? ` (${mods})` : ''} → ${packOf(st).test === 'under' ? needsText(st, total) : `rolls ${total >= 0 ? '+' : ''}${total}`}`);
        attack(st, a, t, { name: `improvised ${w.object}`, skill: total, ranged: w.ranged, reach: w.reach, range: w.range, damage: { ...w.damage }, improvised: true }, 0);
        a.acted = true;
        runQueue(st);
        checkOver(st);
        return true;
    }
    const modsText = (check.mods || []).filter(m => m.on && m.value).map(m => `${sign(Number(m.value))} ${m.label}`).join('; ');
    log(st, `${a.id} tries: ${said}${t ? ` (on ${t.id})` : ''} · ${check.roll.name} ${check.roll.value}${modsText ? ` (${modsText})` : ''} → ${needsText(st, total)}`);
    let won;
    if (check.auto) { won = true; log(st, `${t.id} can't resist: automatic success`); }
    else {
        const r = rollCheck(st, total);
        log(st, `${a.id} ${check.roll.name} (free-form): ${describeRoll(r)}`);
        won = r.success;
        if (won && t && check.resist) {
            const rr = rollCheck(st, check.resist.value + condMod(t, 'resist'));
            const held = rr.success && rr.margin >= r.margin;
            log(st, `${t.id} resists with ${check.resist.name}: ${describeRoll(rr)} → ${held ? 'holds out' : 'gives way'}`);
            won = !held;
        }
    }
    if (!won) { log(st, `${a.id}'s attempt fails.`); a.acted = true; return false; }
    switch (check.effect) {
        case 'surrender': t.status = 'surrendered'; log(st, `${t.id} surrenders.`); break;
        case 'bind': t.status = 'bound'; log(st, `${t.id} is tied up and out of the fight.`); break;
        case 'knockdown': addCondition(st, t, { ...N.effects.knockdown.condition, source: a.id }); log(st, `${t.id} is knocked down and loses its next action.`); knockedDown(st, t); break;
        case 'disarm': { const w = disarm(t); log(st, w ? `${t.id} drops ${w.name}.` : `${t.id} has no weapon to lose.`); break; }
        case 'kill': t.status = 'dead'; log(st, `${t.id} is dead.`); break;
        case 'distract': { const C = N.effects.distract.condition; addCondition(st, t, { ...C, source: a.id }); log(st, `${t.id} is ${C.name}: ${C.mod > 0 ? '+' : ''}${C.mod} ${C.stat} for ${C.turns} turn(s).`); break; }
        default: log(st, `${a.id} succeeds. (No automatic effect: the LLM narrates what happens.)`);
    }
    a.acted = true;
    checkOver(st);
    return true;
}

/** Short prompt asking the LLM to judge a free-form action. */
export function judgePrompt(st, check) {
    const a = byId(st, check.actor);
    const t = check.target ? byId(st, check.target) : null;
    const pack = packOf(st);
    const sv = (v) => (pack.test === 'over' ? `${v >= 0 ? '+' : ''}${v}` : `${v}`);
    const opts = rollOptions(a, st).map(o => `${o.name} ${sv(o.value)}`).join(', ');
    const tStats = t ? [...new Set(attrRoles(pack).map(r => `${attrName(t, r, pack)} ${attrValue(t, r)}`))].join(' ') : '';
    const lim = capsOf(check).judge;
    const N = narrativeOf(st);
    return [
        'Judge one free-form action in a turn-based fight, using common-sense tabletop rulings. The engine rolls the dice; you only pick what is rolled and one situational modifier.',
        `[Scene] ${st.scene || st.title}`,
        `[Actor] ${a.id} (${a.name}) · HP ${a.hp}/${a.maxHp} · can roll: ${opts}`,
        `[Actor's means] weapons: ${(a.weapons || []).filter(w => !w.ability).map(w => w.name).join(', ') || 'none'} · spells / powers: ${(a.powers || []).join(', ') || 'none'}${a.attrs?.lift !== undefined ? ` · can lift ${a.attrs.lift}` : ''}`,
        t ? `[Target] ${t.id} (${t.name}) · ${t.side === a.side ? 'same side' : 'opponent'} · ${t.status} · HP ${t.hp}/${t.maxHp} · ${dist(a, t)} yd away · ${tStats}` : '[Target] none',
        `[Action] ${check.text}`,
        `[The engine already counts] ${(check.mods || []).filter(m => !m.llm).map(m => `${m.value > 0 ? '+' : ''}${m.value} ${m.label}`).join('; ') || 'nothing'}`,
        'First decide if the actor can even attempt this. They need the means: a spell, power, item or trait from their sheet, or what an ordinary person in this scene could do. Magic, summoning, powers or gear they don\'t have, objects far too heavy for them, or effects far beyond their means are IMPOSSIBLE: answer POSSIBLE: no, say why, and leave the other lines as none. An instant kill is never just a big attack.',
        `Reply with exactly these lines and nothing else:`,
        'POSSIBLE: yes or no',
        'MODE: attack (hurting the target with an improvised weapon: thrown rock, swung chair… the target then defends as usual and takes damage), contest (the target resists: threats, grabs, shoves, tricks), check (one roll nobody resists: climbing, spotting, patching up) or narrative (no roll needed: trivial or pure flavour)',
        `INTENT: one of ${N.intents.map(x => x.id).join(', ')}`,
        `ROLL: the skill or attribute ${a.id} rolls, from the "can roll" list (for an attack: a throwing / weapon skill, else ${a ? attrName(a, N.improvised.stat, pack) : N.improvised.stat})`,
        `RESIST: for a contest, the attribute ${t ? t.id : 'the target'} resists with (${[...new Set(attrRoles(pack).map(r => attrName(t || a, r, pack)))].join(', ')}); otherwise none`,
        'OBJECT: for an attack, the object used (e.g. rock); otherwise none',
        'THROWN: for an attack, yes if thrown, no if swung',
        `SIZE: for an attack, one of ${Object.keys(N.improvised.sizes).join(', ')}`,
        `TYPE: for an attack, the damage type: ${Object.keys(N.improvised.types).join(', ')}`,
        `MODIFIER: one whole number from -${lim} to +${lim} for anything the engine doesn't already count (0 if nothing)`,
        'WHY: one short sentence',
    ].join('\n');
}

/** Read the judge's reply. Missing lines stay undefined. */
export function parseJudgement(text) {
    const get = (k) => new RegExp(`^\\s*[*_-]*\\s*${k}\\s*[*_]*\\s*:\\s*(.+)$`, 'im').exec(String(text || ''))?.[1]?.replace(/[*_`[\]]/g, '').trim();
    const word = (k) => get(k)?.toLowerCase().split(/[\s,.(]/)[0];
    const mod = get('modifier');
    const obj = get('object');
    const thrown = word('thrown');
    return {
        possible: word('possible') === undefined ? undefined : !/^(no|n|false|impossible)$/.test(word('possible')),
        mode: word('mode'), intent: word('intent'), skill: get('roll') || get('skill'), resist: get('resist'),
        object: obj && !/^none$/i.test(obj) ? obj.slice(0, 40) : undefined,
        thrown: thrown === undefined ? undefined : /^(yes|y|true|thrown)$/.test(thrown),
        size: word('size'), type: word('type'),
        modifier: mod !== undefined ? Number((/[-+]?\d+/.exec(mod) || [0])[0]) : 0, why: get('why'),
    };
}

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

/** Attribute roles (each sheet names them its own way: ST / Str, DX / Dex…). */
export const ATTRS = ['strength', 'agility', 'mind', 'health', 'will', 'perception'];
/** The attribute roles a fight's pack names (its own list, custom ones included); the common six without one. */
export const attrRoles = (pack) => {
    const own = pack?.stats && typeof pack.stats === 'object' ? Object.keys(pack.stats).filter(r => (pack.stats[r] || []).length) : [];
    return own.length ? own : ATTRS;
};
// Defaults; the fight's game system pack sets its own (pack.caps)
export const LLM_MOD_LIMIT = 4;    // the most an LLM judgement may add or take away
export const SITUATION_LIMIT = 6;  // the most the situation modifiers may add up to, either way
export const capsOf = (check) => ({ situation: check?.caps?.situation ?? SITUATION_LIMIT, judge: check?.caps?.judge ?? LLM_MOD_LIMIT });

/**
 * How a free-form action is resolved:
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

/** What the player is trying to do. mode: how it resolves; skills: sheet skills to look for first; stat: fallback attribute. */
export const INTENTS = {
    improvised: {
        label: 'Attack with something at hand (throw a rock, swing a chair…)', effect: 'damage', mode: 'attack',
        words: /\b(throw|hurl|toss|fling|pelt|lob|smash (?:a|the|my) |swing (?:a|the|my) |hit (?:it|him|her|them) with|club|bash (?:it|him|her|them) with|pick up (?:a|the|some) )/i,
        skills: [], stat: 'agility', resist: 'none', melee: false,
    },
    surrender: {
        label: 'Demand surrender / intimidate', effect: 'surrender', mode: 'contest',
        words: /\b(surrender|yield|give up|lay down|drop (?:your|its|his|her|their) (?:weapon|arms)|intimidat|threaten|menac|scare|frighten|cow|demand)/i,
        skills: ['Intimidation', 'Intimidate', 'Leadership'], stat: 'will', resist: 'will', melee: false,
    },
    persuade: {
        label: 'Talk down / persuade', effect: 'surrender', mode: 'contest',
        words: /\b(persuad|convince|talk (?:it|him|her|them) down|negotiat|reason with|bargain|bribe|calm|plead|parley|offer)/i,
        skills: ['Persuasion', 'Diplomacy', 'Negotiation', 'Deception'], stat: 'mind', resist: 'will', melee: false,
    },
    restrain: {
        label: 'Restrain / tie up', effect: 'bind', mode: 'contest',
        words: /\b(tie|bind|rope|restrain|shackle|manacle|cuff|pin|hold (?:it|him|her|them) down|grapple|wrestle|subdue|capture)/i,
        skills: ['Grappling', 'Wrestling', 'Ropes', 'Binding'], stat: 'agility', resist: 'best of strength/agility', melee: true,
    },
    shove: {
        label: 'Shove / trip / knock down', effect: 'knockdown', mode: 'contest',
        words: /\b(shove|push|trip|knock (?:it|him|her|them)? ?(?:down|over)|tackle|slam|kick (?:its|his|her|their) legs|sweep)/i,
        skills: ['Athletics', 'Grappling', 'Wrestling', 'Brawling'], stat: 'strength', resist: 'best of strength/agility', melee: true,
    },
    disarm: {
        label: 'Disarm / snatch a weapon', effect: 'disarm', mode: 'contest',
        words: /\b(disarm|knock (?:the|its|his|her|their) (?:weapon|sword|blade|axe|bow|spear)|snatch|wrest|grab (?:the|its|his|her|their) (?:weapon|sword|blade|axe|bow|spear))/i,
        skills: [], stat: 'agility', resist: 'best of strength/agility', melee: true, weaponSkill: true,
    },
    feint: {
        label: 'Distract / feint / taunt', effect: 'distract', mode: 'contest',
        words: /\b(feint|distract|taunt|trick|fool|bluff|throw (?:sand|dirt|dust)|blind|confuse|mock|goad)/i,
        skills: ['Deception', 'Tactics', 'Performance', 'Sleight of Hand'], stat: 'mind', resist: 'mind', melee: false,
    },
    finish: {
        label: 'Finish off a helpless foe', effect: 'kill', mode: 'check',
        words: /\b(finish (?:it|him|her|them|the \w+) off|coup de gr[aâ]ce|slit (?:its|his|her|their) throat|behead|execute|kill (?:it|him|her|them|the \w+)|final blow|put (?:it|him|her|them) out of (?:its|his|her|their) misery|stab (?:the |its |his |her )?(?:downed|unconscious|fallen|helpless|bound))/i,
        skills: [], stat: 'agility', resist: 'none', melee: true,
    },
    other: {
        label: 'Something else (the LLM narrates the result)', effect: 'none', mode: 'check',
        words: null, skills: [], stat: 'agility', resist: 'none', melee: false,
    },
};

export const EFFECTS = {
    damage: 'the target takes damage',
    surrender: 'the target surrenders',
    bind: 'the target is tied up / restrained (out of the fight)',
    knockdown: 'the target is knocked down (loses its next action)',
    disarm: 'the target drops its weapon',
    distract: 'the target is distracted (-2 to defend for 1 turn)',
    kill: 'the target is killed',
    none: 'no automatic effect: the LLM narrates what happens',
};

/** Best guess at the intent from the player's words. Throwing / swinging an object beats the other words. */
export function guessIntent(text) {
    const t = String(text || '');
    if (INTENTS.finish.words.test(t)) return 'finish';
    if (INTENTS.improvised.words.test(t) || OBJECT_RX.test(t) && /\b(at|into|over|on)\b/i.test(t) && /\b(throw|hurl|toss|fling|swing|smash|hit|bash|strike|club|brain)/i.test(t)) return 'improvised';
    for (const [id, x] of Object.entries(INTENTS)) if (id !== 'improvised' && id !== 'finish' && x.words && x.words.test(t)) return id;
    return 'other';
}

// ── improvised weapons ────────────────────────────────────────────────

/** Object sizes. Damage before the strength bonus; range for throwing as a share of ST (yards). */
export const SIZES = {
    small: { label: 'small (rock, bottle, mug)', n: 1, add: -2, throwRange: 2, penalty: -2 },
    medium: { label: 'medium (stick, torch, chair leg)', n: 1, add: 0, throwRange: 1, penalty: -2 },
    large: { label: 'large (chair, plank, stool)', n: 1, add: 2, throwRange: 0.5, penalty: -3 },
    heavy: { label: 'heavy (table, barrel, log)', n: 2, add: 0, throwRange: 0.25, penalty: -4 },
};
export const DAMAGE_TYPES = { blunt: 1, sharp: 1, piercing: 1, fire: 1 }; // the game system decides whether types change damage
const OBJECT_RX = /\b(rock|stone|pebble|brick|bottle|mug|cup|tankard|plate|jar|pot|stick|branch|torch|club|chair|stool|plank|board|bench|table|barrel|crate|log|shard|glass|knife|candlestick|lantern|shovel|pitchfork|stake|rope|sand|dirt)\b/i;
const SIZE_WORDS = [
    ['heavy', /\b(table|barrel|crate|log|anvil|bench|boulder)\b/i],
    ['large', /\b(chair|stool|plank|board|shovel|pitchfork|door)\b/i],
    ['medium', /\b(stick|branch|torch|club|chair leg|candlestick|lantern|poker|pipe)\b/i],
    ['small', /\b(rock|stone|pebble|brick|bottle|mug|cup|tankard|plate|jar|pot|shard|glass|knife|dagger|coin)\b/i],
];

// ── what a character can even attempt ─────────────────────────────────

/** Supernatural feats: only for a character with spells, psionics or powers on the sheet. */
const SUPERNATURAL_RX = /\b(spells?|magic\w*|cast(?:s|ing)?|conjur\w*|summon\w*|teleport\w*|portal|black[- ]?hole|wormhole|telekine\w*|psychic\w*|psionic\w*|curses?|hex(?:es)?|enchant\w*|fireball|lightning bolt|stop(?:s|ping)? time|time stop|disintegrat\w*|resurrect\w*|wish(?:es)?|levitat\w*|mind control\w*|transform(?:s|ing)? into|shapeshift\w*|annihilat\w*|vaporiz\w*|obliterat\w*)\b/i;
/** Things nobody picks up, swings or throws. */
const IMMOVABLE_RX = /\b(mountain|hill|cliff|house|building|castle|tower|wall|fortress|ship|boat|wagon|cart|carriage|tree|statue|monolith|boulder|planet|moon|sun|star|island|city|bridge|horse)s?\b/i;

/**
 * Why the actor can't even attempt this, or '' if they can. The engine only rules out what it can tell from the
 * sheet: supernatural feats without any spell or power on it, and objects nobody can lift. The LLM judge checks the rest.
 */
export function feasibility(a, text, object = '') {
    if (!a) return '';
    const t = `${text || ''} ${object || ''}`;
    if (Array.isArray(a.powers) && !a.powers.length && SUPERNATURAL_RX.test(t)) {
        return `${a.id} has no spells, psionics or powers on the sheet: "${SUPERNATURAL_RX.exec(t)[0]}" is impossible for them`;
    }
    // the object itself, or "throw / lift / grab … <thing>" in the words (not "slam him into the wall")
    const said = new RegExp(`\\b(?:throw|throws|hurl|hurls|toss|tosses|fling|flings|lift|lifts|pick up|picks up|swing|swings|heave|heaves|grab|grabs|rip|rips|tear|tears)\\s+(?:up\\s+)?(?:a|an|the|that|this|some|my|his|her|its|their)?\\s*(?:\\w+\\s+){0,2}?${IMMOVABLE_RX.source.replace(/^\\b/, '')}`, 'i');
    const big = IMMOVABLE_RX.exec(object || '') || said.exec(text || '');
    if (big) return `nobody can lift or throw a ${big[big.length - 1].toLowerCase()}`;
    return '';
}

/** An improvised weapon from the player's words. The engine sets damage and range from size and ST. */
export function improvisedWeapon(a, text, { size, ranged, object, type } = {}) {
    const t = String(text || '');
    const obj = object || (OBJECT_RX.exec(t)?.[1] || 'object').toLowerCase();
    const sz = SIZES[size] ? size : (SIZE_WORDS.find(([, rx]) => rx.test(obj) || rx.test(t))?.[0] || 'small');
    const thrown = typeof ranged === 'boolean' ? ranged : /\b(throw|hurl|toss|fling|pelt|lob)/i.test(t);
    const dtype = DAMAGE_TYPES[type] ? type : /\b(shard|glass|knife|dagger|blade|broken bottle)\b/i.test(obj + ' ' + t) ? 'sharp' : /\b(stake|pitchfork|spike|nail)\b/i.test(obj + ' ' + t) ? 'piercing' : /\b(torch|fire|burning|lantern)\b/i.test(obj + ' ' + t) ? 'fire' : 'blunt';
    return buildImprovised(a, { object: obj, size: sz, ranged: thrown, type: dtype });
}

/** Damage and range for an improvised weapon, clamped to sane values. */
export function buildImprovised(a, { object, size, ranged, type, n, add }) {
    const S = SIZES[size] || SIZES.small;
    const ST = attrValue(a, 'strength');
    const stBonus = clamp(Math.trunc((ST - 10) / 2), -2, 3);
    const dice = clamp(Math.trunc(Number(n ?? S.n)) || 1, 1, 3);
    const plus = clamp(Math.trunc(Number(add ?? S.add + stBonus)) || 0, -4, 4);
    const t = DAMAGE_TYPES[type] ? type : 'blunt';
    return {
        object: String(object || 'object').slice(0, 40), size: SIZES[size] ? size : 'small', ranged: !!ranged, type: t,
        reach: 1, range: ranged ? Math.max(2, Math.round(ST * S.throwRange)) : null,
        damage: { n: dice, add: plus, type: t, mult: DAMAGE_TYPES[t] },
    };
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

function pickRoll(st, c, intent, weapon = null) {
    const x = INTENTS[intent];
    if (weapon) {
        const want = weapon.ranged ? ['Throwing', 'Thrown'] : ['Improvised', 'Brawling', 'Unarmed', 'Melee'];
        const hit = (c.skills || []).find(s => want.some(w => s.name.toLowerCase().startsWith(w.toLowerCase())));
        return hit ? { name: hit.name, value: hit.value, kind: 'skill' } : statRoll(st, c, 'agility');
    }
    const skills = c.skills || [];
    for (const want of x.skills) {
        const hit = skills.find(s => s.name.toLowerCase() === want.toLowerCase() || s.name.toLowerCase().startsWith(want.toLowerCase()));
        if (hit) return { name: hit.name, value: hit.value, kind: 'skill' };
    }
    if (x.weaponSkill) {
        const w = (c.weapons || []).filter(w => !w.ability).reduce((b, w) => (!b || w.skill > b.skill ? w : b), null);
        if (w) return { name: w.name, value: w.skill, kind: 'skill' };
    }
    return statRoll(st, c, x.stat);
}

function resistance(st, t, intent) {
    const r = INTENTS[intent].resist;
    if (r === 'none') return null;
    if (r === 'best of strength/agility') {
        const s = attrValue(t, 'strength'), d = attrValue(t, 'agility');
        return statRoll(st, t, s >= d ? 'strength' : 'agility');
    }
    return statRoll(st, t, r);
}

/** The situation, as a list of labelled modifiers. */
function situation(st, a, t, intent, text) {
    const m = [];
    const add = (label, value) => { if (value) m.push({ label, value, on: true }); };
    if (!t) return m;
    const f = hpFrac(t);
    const social = intent === 'surrender' || intent === 'persuade';
    if (social) {
        add(f >= 0.75 ? `${t.id} is barely hurt (${t.hp}/${t.maxHp} HP)` : f >= 0.5 ? `${t.id} is lightly hurt (${t.hp}/${t.maxHp} HP)` : f >= 0.25 ? `${t.id} is badly hurt (${t.hp}/${t.maxHp} HP)` : `${t.id} is near death (${t.hp}/${t.maxHp} HP)`,
            f >= 0.75 ? -3 : f >= 0.5 ? -1 : f >= 0.25 ? 1 : 3);
        if (intent === 'surrender') {
            const diff = attrValue(a, 'strength') - attrValue(t, 'strength');
            const S = attrName(a, 'strength', packOf(st));
            add(diff > 0 ? `${a.id} is much stronger (${S} ${attrValue(a, 'strength')} vs ${attrValue(t, 'strength')})` : `${t.id} is stronger (${S} ${attrValue(t, 'strength')} vs ${attrValue(a, 'strength')})`, clamp(Math.trunc(diff / 2), -3, 3));
            if (hpFrac(a) < 0.5) add(`${a.id} is hurt and less frightening`, -1);
        }
        const mine = opponents(st, t).length; // the actor's side, as seen by the target
        const theirs = allies(st, t).length + 1;
        add(mine > theirs ? `${t.id}'s side is outnumbered (${theirs} vs ${mine})` : `${t.id}'s side has more fighters (${theirs} vs ${mine})`, clamp(mine - theirs, -3, 3));
        const fallen = st.combatants.filter(c => c.side === t.side && c.id !== t.id && out(c)).length;
        add(`${fallen} of ${t.id}'s side already fell, fled or gave up`, clamp(fallen, 0, 2));
        if (isStunned(t)) add(`${t.id} is stunned`, 1);
    } else {
        if (isStunned(t)) add(`${t.id} is stunned`, intent === 'restrain' ? 3 : 2);
        if (intent === 'restrain' && f < 0.25) add(`${t.id} is near death and weak (${t.hp}/${t.maxHp} HP)`, 2);
        if (intent === 'restrain' && /\b(rope|cord|chain|manacle|shackle|net)/i.test(text)) add('Has something to tie with', 1);
        if (intent === 'shove') add(`${attrName(a, 'strength', packOf(st))} ${attrValue(a, 'strength')} vs ${attrValue(t, 'strength')}`, clamp(Math.trunc((attrValue(a, 'strength') - attrValue(t, 'strength')) / 2), -3, 3));
    }
    return m;
}

/**
 * Work out the check for a free-form action. Nothing is rolled or changed here.
 * @returns {object} check: { text, intent, actor, target, roll:{name,value,kind}, mods:[{label,value,on}], resist:{name,value}|null, effect, auto, blocked, notes:[] }
 */
export function proposeCheck(st, actorId, targetId, text, intent = guessIntent(text), mode = null, weaponOpts = null) {
    const a = byId(st, actorId);
    const t = targetId ? byId(st, targetId) : null;
    const x = INTENTS[intent] || INTENTS.other;
    const m = MODES[mode] ? mode : x.mode;
    if (m === 'attack') return proposeAttack(st, a, t, String(text || '').trim(), intent, weaponOpts);
    if (intent === 'improvised') return proposeCheck(st, actorId, targetId, text, 'other', m);
    const check = { text: String(text || '').trim(), intent, mode: m, actor: actorId, target: t?.id || null, roll: a ? pickRoll(st, a, intent) : null, mods: [], resist: null, effect: m === 'check' && x.mode !== 'check' ? 'none' : x.effect, auto: m === 'narrative', blocked: '', notes: [], caps: { ...packOf(st).caps } };
    if (!a) { check.blocked = 'No actor'; return check; }
    const why = feasibility(a, check.text);
    if (why) { check.blocked = `Impossible: ${why}`; check.impossible = true; return check; }
    if (m === 'narrative') { check.effect = 'none'; check.notes.push('No roll: it simply happens, and the LLM narrates it.'); return check; }
    if (x.effect !== 'none' && !t) { check.blocked = 'Pick a target'; return check; }
    if (t && x.melee && dist(a, t) > 1) check.blocked = `${t.id} is ${dist(a, t)} yd away: get within 1 yd first`;
    if (intent === 'finish' && t) {
        if (!helpless(t)) check.blocked = `${t.id} is ${t.status === 'ok' ? 'still fighting: attack it instead' : t.status}`;
        else { check.auto = true; check.resist = null; check.notes.push(`${t.id} is ${t.status} and helpless: no roll needed`); }
        return check;
    }
    if (t && x.effect !== 'none' && t.status !== 'ok') {
        if (intent === 'restrain' && ['down', 'surrendered'].includes(t.status)) { check.auto = true; check.notes.push(`${t.id} is ${t.status} and can't resist: no roll needed`); }
        else check.blocked = `${t.id} is ${t.status}`;
    }
    check.mods = situation(st, a, t, intent, check.text);
    const cond = condMod(a, 'skill');
    if (cond) check.mods.push({ label: 'Conditions on the actor', value: cond, on: true });
    if (t && t.status === 'ok' && m === 'contest') check.resist = resistance(st, t, intent);
    if (t && t.side === a.side && check.resist) { check.resist = null; check.notes.push(`${t.id} is on your side and won't resist`); }
    return check;
}

/** An improvised attack: the attack roll, then the target's own defense, then damage, through the normal attack path. */
function proposeAttack(st, a, t, text, intent, weaponOpts) {
    const weapon = a ? (weaponOpts ? buildImprovised(a, { ...weaponOpts, n: weaponOpts.n ?? weaponOpts.damage?.n, add: weaponOpts.add ?? weaponOpts.damage?.add }) : improvisedWeapon(a, text)) : null;
    const check = { text, intent: 'improvised', mode: 'attack', actor: a?.id || null, target: t?.id || null, roll: a ? pickRoll(st, a, intent, weapon) : null, mods: [], resist: null, effect: 'damage', auto: false, blocked: '', notes: [], weapon, caps: { ...packOf(st).caps } };
    if (!a) { check.blocked = 'No actor'; return check; }
    const why = feasibility(a, text, weapon?.object);
    if (why) { check.blocked = `Impossible: ${why}`; check.impossible = true; return check; }
    if (!t) { check.blocked = 'Pick a target'; return check; }
    if (t.status !== 'ok') check.blocked = `${t.id} is ${t.status}`;
    else if (t.side === a.side) check.notes.push(`${t.id} is on your side`);
    const d = dist(a, t);
    if (!check.blocked && !weapon.ranged && d > 1) check.blocked = `${t.id} is ${d} yd away: get within 1 yd, or throw it`;
    if (!check.blocked && weapon.ranged && d > weapon.range) check.blocked = `${t.id} is ${d} yd away; you can throw a ${weapon.size} object about ${weapon.range} yd`;
    check.mods.push({ label: `Improvised weapon (not made for fighting, ${weapon.size})`, value: SIZES[weapon.size].penalty, on: true });
    if (weapon.ranged && d > 10) check.mods.push({ label: `Long throw (${d} yd)`, value: -Math.min(4, Math.floor((d - 10) / 5) + 1), on: true });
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
    const mode = MODES[j.mode] ? j.mode : null;
    const intent = INTENTS[j.intent] ? j.intent : check.intent;
    if (mode === 'attack') {
        const w = a ? improvisedWeapon(a, check.text, { size: j.size, ranged: j.thrown, object: j.object, type: j.type }) : null;
        next = proposeCheck(st, check.actor, check.target, check.text, 'improvised', 'attack', w);
    } else if ((mode && mode !== check.mode) || intent !== check.intent) {
        next = proposeCheck(st, check.actor, check.target, check.text, intent === 'improvised' ? 'other' : intent, mode);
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
    const said = check.text ? `"${check.text}"` : INTENTS[check.intent]?.label;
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
        case 'knockdown': addCondition(st, t, { name: 'knocked down', kind: 'stun', turns: 1, source: a.id }); log(st, `${t.id} is knocked down and loses its next action.`); knockedDown(st, t); break;
        case 'disarm': { const w = disarm(t); log(st, w ? `${t.id} drops ${w.name}.` : `${t.id} has no weapon to lose.`); break; }
        case 'kill': t.status = 'dead'; log(st, `${t.id} is dead.`); break;
        case 'distract': addCondition(st, t, { name: 'distracted', kind: 'debuff', stat: 'defense', mod: -2, turns: 1, source: a.id }); log(st, `${t.id} is distracted: -2 to defend this turn.`); break;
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
        `INTENT: one of ${Object.keys(INTENTS).join(', ')}`,
        `ROLL: the skill or attribute ${a.id} rolls, from the "can roll" list (for an attack: a throwing / weapon skill, else ${a ? attrName(a, 'agility', pack) : 'agility'})`,
        `RESIST: for a contest, the attribute ${t ? t.id : 'the target'} resists with (${[...new Set(attrRoles(pack).map(r => attrName(t || a, r, pack)))].join(', ')}); otherwise none`,
        'OBJECT: for an attack, the object used (e.g. rock); otherwise none',
        'THROWN: for an attack, yes if thrown, no if swung',
        `SIZE: for an attack, one of ${Object.keys(SIZES).join(', ')}`,
        `TYPE: for an attack, the damage type: ${Object.keys(DAMAGE_TYPES).join(', ')}`,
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

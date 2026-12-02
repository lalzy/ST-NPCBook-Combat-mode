// The "Core rules" built-in: the default Combat rules (for anyone not making their own system), and the core effects
// that come with it in the effects library. Plays with Roll Dice's "Core d100" pack and the character sheet's
// "Core rules" (Body / Mind / Personality, Health, Limb Health, Fatigue).
//
// A turn: one primary and one minor action (a primary can be spent as a second minor). A minor moves 5 yards.
// Who starts: the side with the highest single Body + Mind (the sheet's Initiative), then the sides take turns.
// An attack rolls d100 at or under its skill minus the target's Defense (from armor: 0, 10, 15, 20).
// 01: critical (double damage; on an aimed limb it is severed). 100: fumble (no minor action next turn).
// Aimed: arm or leg -20 (the damage counts against the limb's Health and the main Health), head -40 (double damage).
// Limb Health = Health / 3: at 0 an arm drops what it holds, a leg leaves you rooted. One hit of twice the limb's
// Health (or a critical aimed there) severs it (Severed limb: bleeds 2 a turn until a tourniquet or a spell). 0 Health or less: dead.
// Bleeding X: X Health a turn until First Aid (the first-aid effect) stops it.
// Fatigue goes up as you pay for things (shown counting up: countUp); past the max (over-exerting) you pass
// out. An ally next to you (1 yard) wakes you with a primary action; a hit wakes you at -20. You wake fully tired.
// Flee: at 30 yards from every enemy you get away, and the fight ends (ran away).
// Reactions (core effects, asked in a pop-up): block (a shield in hand, Shield roll), parry (melee weapon skills, a melee
// weapon in hand), dodge (Athletics), counter-spell. One reaction per hit or cast. A critical can't be stopped.
// Reloading: a weapon with the reload effect has one shot, then reloads at its cost (bow: minor, crossbow: primary).

import { STANDARD_ACTIONS } from './constants.js';

// Limb Health: the sheet's (Health / 3, changed by traits such as Undead), else worked out the same way (attrDefaults)
const LIMB = '{A_LIMBHEALTH}';
const arm = (name) => ({
  name, roll: '', mod: -20, groups: ['arm', 'arms', 'limb', 'limbs'], holds: 1,
  cripple: LIMB, track: 'total', sever: `2 * ${LIMB}`, severTrack: 'hit', severOnCrit: true,
  onCripple: { drop: true, text: `${name} crippled: drops what it holds` },
  onSever: { condition: ['Severed limb'], text: `${name} severed` },
});
const leg = (name) => ({
  name, roll: '', mod: -20, groups: ['leg', 'legs', 'limb', 'limbs'],
  cripple: LIMB, track: 'total', sever: `2 * ${LIMB}`, severTrack: 'hit', severOnCrit: true,
  onCripple: { condition: ['Crippled leg'], text: `${name} crippled: can't move` },
  onSever: { condition: ['Crippled leg', 'Severed limb'], text: `${name} severed` },
});
const bleeding = (n) => ({ name: `Bleeding ${n}`, turns: 0, stacks: true, perTurn: { hp: `-${n}` }, text: `loses ${n} Health a turn until First Aid stops it` });

export const CORE_RULES = {
  name: 'Core rules',
  // Fatigue is shown as what was gained (0 = fresh, the max = spent; past it = over-exerted)
  countUp: ['Fatigue'],
  attrDefaults: { LimbHealth: 'floor({HPMAX} / 3)' },
  minDamage: 0,
  downAtHp: '0',
  deathAtHp: '0',
  initiative: { mode: 'side', stat: 'speed', ties: 'side' },
  economy: {
    kinds: [{ name: 'primary', per: 1 }, { name: 'minor', per: 1 }],
    extra: 'primary',
    costs: {
      attack: 'primary', ability: 'primary', skill: 'primary', maneuver: 'primary', aim: 'primary', wake: 'primary',
      move_toward: 'minor', move_away: 'minor', flee: 'minor', ready: 'primary', reload: 'minor', posture: 'minor',
      none: 'free', surrender: 'free',
    },
    uses: { minor: ['primary'] },
  },
  // the whole action list (nothing is built in): Weapon, Ability, Move, Flee, Surrender, Wake, Swap held, Reload
  actions: [
    ...STANDARD_ACTIONS.map(a => ({ ...a, aliases: [...a.aliases] })),
    { id: 'wake', label: 'Wake', effect: 'wake', aliases: ['wake', 'wakes', 'rouse', 'shake awake', 'revive'] },
    // only what is in hand attacks: taking another weapon in hand is its own action (a primary one)
    { id: 'swap', label: 'Swap held', effect: 'ready', aliases: ['swap', 'swap held', 'switch weapon', 'draw', 'unsheathe', 'ready', 'readies', 'take up'] },
    // an empty weapon (the reload effect) can't shoot until reloaded; what reloading costs is the weapon's own (bow: minor)
    { id: 'reload', label: 'Reload', effect: 'reload', aliases: ['reload', 'reloads', 'nock', 'load'] },
  ],
  hitLocations: {
    random: '',
    default: 'torso',
    armor: 'total',
    uncovered: 'all',
    list: [
      { name: 'torso', roll: '', mod: 0, groups: ['body', 'chest'] },
      { name: 'head', roll: '', mod: -40, groups: ['face', 'neck'], multOther: 2 },
      arm('left arm'), arm('right arm'),
      leg('left leg'), leg('right leg'),
    ],
  },
  stun: { defense: 0, recover: { stat: '', mod: '' } },
  fatigue: {
    min: '-{FPMAX}',
    hpPerFp: 0,
    effects: [{ below: '-1', status: 'down', text: 'over-exerted: passes out' }],
    wake: { reach: 1, fp: '0', onHit: true, hitCondition: 'Woken' },
  },
  postures: {
    default: 'Standing',
    knockdown: 'Prone',
    list: [
      { name: 'Standing', words: ['stand', 'stand up', 'get up', 'rise', 'leaning', 'walking', 'running'], text: 'normal' },
      { name: 'Prone', words: ['prone', 'lie down', 'lying down', 'go prone', 'drop prone', 'knocked down'], text: '+20 to attacks against it; standing up takes the minor action',
        mods: { attacked: '20' } },
    ],
    moves: [
      { from: '*', to: 'Prone', cost: 'free' },
      { from: 'Prone', to: 'Standing', cost: 'minor' },
      { from: '*', to: '*', cost: 'minor' },
    ],
  },
  conditions: [
    { name: 'Bound', turns: 0, noActions: true, noDefense: true, stuck: true, text: "can't act, defend or move until freed" },
    { name: 'Rooted', turns: 2, stuck: true, mods: { move: '-{MOVE}' }, text: "can't move" },
    { name: 'Crippled leg', turns: 0, stuck: true, mods: { move: '-{MOVE}' }, text: "a crippled leg: can't move" },
    { name: 'Blinded', turns: 0, mods: { attack: '-40', skill: '-40' }, text: 'random target and hit location' },
    { name: 'Stunned', turns: 1, mods: { actions_primary: '-1' }, text: 'loses its next primary action' },
    { name: 'Fumbled', turns: 1, mods: { actions_minor: '-1' }, text: 'loses its next minor action' },
    { name: 'Silenced', turns: 2, text: "can't cast spells", on: [{ name: 'Silenced', at: 'declare', who: 'self', only: ['spell'], effect: { cancel: true }, text: "can't cast while silenced" }] },
    { name: 'Berserk', turns: 0, fixed: true, until: 'dead', mods: { attack: '10' }, text: 'only attacks or moves toward its target, until that target is dead' },
    { name: 'Woken', turns: 1, mods: { all: '-20' }, text: 'woken sharply by a hit: -20 to all rolls' },
    bleeding(1), bleeding(2), bleeding(3),
    // a severed limb (dismembered): Bleeding 2 that stacks, for good, until a tourniquet or a spell stops it
    { name: 'Severed limb', turns: 0, stacks: true, perTurn: { hp: '-2' }, text: 'bleeds 2 Health a turn until a tourniquet or a spell stops it' },
  ],
  // 100 on an attack or spell roll: a fumble (no minor action next turn)
  hooks: [
    { name: 'Fumble', at: 'roll', who: 'self', if: '{ROLL} >= 100', effect: { condition: 'Fumbled', conditionOn: 'self' }, text: 'fumbles' },
  ],
  // one reaction per incoming hit or cast (a block, a parry or a dodge: not all three), asked or not
  reactions: { stages: ['hit', 'cast'], ask: true, perEvent: 1, list: [] },
  actionForms: {
    attack: { fields: ['target', 'weapon'], optional: ['location', 'mod'], labels: { weapon: 'Weapon' } },
    ability: { fields: ['target', 'weapon'], optional: ['location', 'mod'], labels: { weapon: 'Ability' } },
    skill: { fields: ['target', 'weapon'], optional: ['mod'] },
    maneuver: { fields: ['target', 'weapon'], optional: ['mod'] },
    move_toward: { fields: ['yards'], optional: [] },
    posture: { fields: ['posture'], optional: [] },
    wake: { fields: ['target'], optional: [] },
    flee: { fields: [], optional: [] },
    surrender: { fields: [], optional: [] },
    none: { fields: [], optional: [] },
  },
  held: { weapons: 2, hands: 2, free: ['unarmed', 'punch', 'kick'], offHand: '' },
  // flee: 30 yards from every enemy gets away, and that ends the fight (ran away)
  escapeDistance: 30,
  fleeEndsFight: true,
  // a combatant killed in the fight leaves a fresh corpse (animate-corpse reads it; the corpse effect changes it)
  corpseState: 'fresh',
  defaultRangedRange: 30,
  defaultMove: 5,
  defaultHp: 10,
};

// A reaction can't stop a critical (a 01): {ROLL} is the attack's die.
const NOT_CRIT = '{ROLL} > 1';

/** The core effects: shipped in the effects library (added once; edit or delete them like your own). */
// Conditions the core effects bring with them (an effect's own `conditions`: no rules needed for them)
const C = {
  burning: { name: 'Burning', turns: 2, perTurn: { hp: '-1d3' }, text: 'on fire: 1d3 a turn for 2 turns' },
  chilled: { name: 'Chilled', turns: 1, mods: { actions_minor: '-1', move: '-{MOVE}' }, text: 'numb with cold: no minor action next turn' },
  poisoned: { name: 'Poisoned', turns: 3, perTurn: { hp: '-1', fp: '-1' }, text: '1 damage and 1 Fatigue a turn for 3 turns' },
  rotting: { name: 'Rotting', turns: 3, perTurn: { hp: '-1' }, mods: { all: '-5' }, text: 'necrotic rot: 1 a turn and -5 to all rolls for 3 turns' },
  smitten: { name: 'Smitten', turns: 2, perTurn: { hp: '-1d3' }, text: 'holy fire: 1d3 a turn for 2 turns' },
  sundered: { name: 'Sundered', turns: 0, mods: { defense: '-5', dr: '-1' }, text: 'armor damaged: -5 Defense for the rest of the fight' },
  shielded: { name: 'Shielded', turns: 3, blocksHits: '1', text: 'blocks the next 1 incoming hit, then dissipates (up to 3 turns)' },
  armored: { name: 'Armored', turns: 3, mods: { defense: '10', dr: '2' }, text: '+10 Defense for 3 turns' },
  hasted: { name: 'Hasted', turns: 3, mods: { actions_primary: '1' }, text: 'an extra primary action each turn for 3 turns' },
  slowed: { name: 'Slowed', turns: 3, mods: { actions_minor: '-1', move: '-floor({MOVE} / 2)' }, text: 'no minor action and half move for 3 turns' },
  blessed: { name: 'Blessed', turns: 3, mods: { all: '10' }, text: '+10 to all rolls for 3 turns' },
  cursed: { name: 'Cursed', turns: 3, mods: { all: '-10' }, text: '-10 to all rolls for 3 turns' },
  inspired: { name: 'Inspired', turns: 1, mods: { all: '5' }, text: '+5 to all rolls while near the aura' },
  frightened: { name: 'Frightened', turns: 2, fixed: true, fixedOn: 'source', behavior: 'flee', resist: { stat: 'Personality' }, text: "only gets away from the one it fears: no attacking, no going toward anyone (resisted with Personality)" },
  charmed: { name: 'Charmed', turns: 3, fixed: true, fixedOn: 'source', behavior: 'spare', resist: { stat: 'Personality' }, text: "won't attack or harm the charmer (resisted with Personality)" },
  taunted: { name: 'Taunted', turns: 2, fixed: true, fixedOn: 'source', resist: { stat: 'Mind' }, text: 'must attack or move toward the taunter (resisted with Mind)' },
  asleep: { name: 'Asleep', turns: 3, noActions: true, noDefense: true, endOnDamage: true, resist: { stat: 'Mind' }, text: "can't act or defend until hurt, at most 3 turns (resisted with Mind)" },
  paralyzed: { name: 'Paralyzed', turns: 1, noActions: true, noDefense: true, stuck: true, resist: { stat: 'Body' }, text: "can't act, defend or move for 1 turn (resisted with Body)" },
  grappled: { name: 'Grappled', turns: 2, stuck: true, mods: { attack: '-20' }, resist: { stat: 'Body' }, text: "held: can't move, -20 to attacks for 2 turns (resisted with Body)" },
  confused: { name: 'Confused', turns: 2, confused: true, resist: { stat: 'Mind' }, text: 'attacks anyone at random for 2 turns (resisted with Mind)' },
  invisible: { name: 'Invisible', turns: 3, mods: { attacked: '-40' }, text: '-40 to attacks against it for 3 turns' },
  dark: { name: 'In darkness', turns: 2, mods: { attack: '-20', skill: '-20' }, text: '-20 to attacks and skills for 2 turns' },
  // a short blinding (powder, a flash): Blinded for 2 turns only
  // the next reaction it would make (block, parry, dodge, counter-spell) is refused, then it is gone
  guardBroken: { name: 'Guard Broken', turns: 1, blocksReactions: '1', text: "its next reaction (block, parry, dodge, counter-spell) fails: it can't react to the next attack or spell" },
  dazzled: { name: 'Dazzled', turns: 2, mods: { attack: '-40', skill: '-40' }, text: 'blinded for 2 turns: -40, random target and hit location' },
  // weapon coatings (an item's ability used on oneself): attack fields on the weapon in the primary hand while they last
  envenomed: { name: 'Envenomed weapon', turns: 0, weapon: { only: ['physical'], hits: 1, condition: ['Poisoned'] },
    text: 'venom on the weapon in hand: its next hit Poisons (then it is used up; lasts the fight)' },
  fireOiled: { name: 'Burning weapon', turns: 3, weapon: { only: ['melee'], deals: [{ dice: '1d4', type: 'fire' }], condition: ['Burning'] },
    text: 'burning oil on the weapon in hand: its hits do +1d4 fire and set the one hit Burning, 3 turns' },
  holyOiled: { name: 'Blessed weapon', turns: 3, weapon: { only: ['physical'], deals: [{ dice: '1d4', type: 'holy' }] },
    text: 'holy oil on the weapon in hand: its hits do +1d4 holy, 3 turns' },
  // shapeshifts (Primal Magic): one form at a time; no spells while in it (a beast can't cast)
  crowForm: { name: 'Crow form', turns: 5, mods: { move: '10', defense: '20', attack: '-20' },
    on: [{ name: 'Crow form', at: 'declare', who: 'self', only: ['spell'], effect: { cancel: true }, text: "can't cast in crow form" }],
    text: 'a crow: +10 Move, +20 Defense, -20 to attacks, no spells, 5 turns' },
  bearForm: { name: 'Bear form', turns: 5, absorb: '10', mods: { attack: '10', damage: '3', defense: '5' },
    on: [{ name: 'Bear form', at: 'declare', who: 'self', only: ['spell'], effect: { cancel: true }, text: "can't cast in bear form" }],
    text: 'a bear: 10 temporary health, +10 to attacks, +3 damage, +5 Defense, no spells, 5 turns' },
  silverOiled: { name: 'Silvered weapon', turns: 3, weapon: { only: ['physical'], deals: [{ dice: '1d4', type: 'arcane' }] },
    text: 'silver oil on the weapon in hand: its hits do +1d4 arcane (it harms the Immaterial), 3 turns' },
};
const MAGIC = ['Crow form', 'Bear form', 'Guard Broken', 'Hasted', 'Slowed', 'Blessed', 'Cursed', 'Shielded', 'Armored', 'Invisible', 'Frightened', 'Charmed', 'Taunted', 'Asleep', 'Paralyzed', 'Confused', 'Silenced', 'In darkness', 'Inspired'];
const HARMFUL = ['Guard Broken', 'Bleeding*', 'Burning', 'Chilled', 'Poisoned', 'Rotting', 'Smitten', 'Slowed', 'Cursed', 'Frightened', 'Charmed', 'Taunted', 'Asleep', 'Paralyzed', 'Confused', 'Blinded', 'Dazzled', 'Stunned', 'Silenced', 'Rooted', 'Grappled', 'Fumbled', 'Woken', 'In darkness'];

/** The Core rules' damage types (each a damage-type effect: damage-cut, damage-cold…). */
const DAMAGE_TYPES = ['cut', 'pierce', 'blunt', 'fire', 'cold', 'shock', 'poison', 'arcane', 'necrotic', 'holy'];
/** The physical ones: their hits have the keyword "physical" (what an immaterial foe ignores). */
const PHYSICAL = ['cut', 'pierce', 'blunt'];

/** The core effects: shipped in the effects library (added once; edit or delete them like your own). */
export const CORE_EFFECTS = [
  // ── reactions ──
  // a shield's block: uses a round and Fatigue each are its params (a buckler: block 2 1; a tower shield: block 4 2)
  { name: 'block', params: ['uses', 'fatigue'], defaults: { uses: '3', fatigue: '2' }, ui: { fields: { uses: 'number', fatigue: 'number' } },
    text: 'shield: block a melee or ranged hit with a Shield roll (untrained: Body), only while the shield is in hand (reaction, {fatigue} Fatigue, {uses} a round)',
    on: [{ name: 'Block', at: 'hit', who: 'self', only: ['melee', 'ranged'], if: NOT_CRIT, reaction: true, held: true, pay: { Fatigue: '{fatigue}' }, perTurn: '{uses}', roll: { stat: 'Shield', fallback: 'Body' }, effect: { cancel: true }, text: 'blocks with the shield' }] },
  // parry: the melee weapon skills grant it (Blades, Axes and Maces, Polearms); only with a melee weapon in hand
  { name: 'parry', text: 'parry a melee hit with a roll of the melee weapon in hand (reaction, 1 Fatigue, once a round)',
    on: [{ name: 'Parry', at: 'hit', who: 'self', only: ['melee'], if: NOT_CRIT, reaction: true, pay: { Fatigue: '1' }, perTurn: 1, roll: { stat: 'weapon' }, effect: { cancel: true }, text: 'parries' }] },
  // dodge: the Athletics skill grants it
  { name: 'dodge', text: 'dodge a hit with an Athletics roll (reaction, 1 Fatigue, once a round)',
    on: [{ name: 'Dodge', at: 'hit', who: 'self', if: NOT_CRIT, reaction: true, pay: { Fatigue: '1' }, perTurn: 1, roll: { stat: 'Athletics', fallback: 'Body' }, effect: { cancel: true }, text: 'dodges' }] },
  { name: 'counter-spell', text: "cancel an enemy's spell with this spell's own roll (reaction, 3 Fatigue, once a round)",
    on: [{ name: 'Counter-spell', at: 'cast', who: 'enemy', only: ['spell'], reaction: true, pay: { Fatigue: '3' }, perTurn: 1, roll: { stat: 'row' }, effect: { cancel: true }, text: 'counters the spell' }] },
  // ── actions (traits, items: always on) ──
  { name: 'extra-primary', text: 'an additional primary action each turn', mods: { actions_primary: '1' } },
  { name: 'minor-to-primary', text: 'its minor action is a primary action', mods: { actions_minor: '-1', actions_primary: '1' } },
  { name: 'extra-minor', text: 'an additional minor action each turn', mods: { actions_minor: '1' } },
  { name: 'double-spells', text: 'casting spells takes a minor action instead of a primary action', only: ['spell'], actionCost: 'minor' },
  // ── damage (on an attack, weapon or spell): several add up, each with its own damage type ──
  { name: 'damage', params: ['dice', 'type'], defaults: { dice: '1d6', type: '' }, text: 'deals {dice} {type} damage (a roll such as 1d8+2, or a static number)',
    deals: [{ dice: '{dice}', type: '{type}' }], ui: { fields: { dice: 'dice', type: 'damageType' }, uses: ['successRoll'] } },
  // ── damage types: what a damage effect's type names, and what immune / resist / weak match ──
  ...DAMAGE_TYPES.map(t => ({ name: `damage-${t}`, kind: 'damage-type', damageType: t, text: `${t} damage`, ...(PHYSICAL.includes(t) ? { keywords: ['physical'] } : {}) })),
  // ── on an attack, weapon or spell: what a hit does ──
  { name: 'blast', params: ['yd'], defaults: { yd: '2' }, ui: { fields: { yd: 'number' } }, text: 'hits everyone within {yd} yards of where it lands', area: { radius: '{YD}', falloff: '1', hits: 'all' } },
  { name: 'armor-pierce', params: ['amount'], defaults: { amount: '10' }, ui: { fields: { amount: 'number' } }, text: 'ignores {amount} of the armor (Defense)', armorPierce: '{AMOUNT}' },
  { name: 'sunder', text: 'damages armor: the one hit has -5 Defense for the rest of the fight', condition: 'Sundered', conditions: [C.sundered] },
  { name: 'knockdown', text: 'the one hit falls prone', knockdown: true },
  { name: 'push', params: ['yd'], defaults: { yd: '2' }, ui: { fields: { yd: 'number' } }, text: 'the one hit is pushed {yd} yards away', push: [{ yards: '{YD}' }] },
  { name: 'drain', text: 'heals the attacker by the damage it does',
    on: [{ name: 'Drain', at: 'damaged', who: 'other', if: '{INJURY} > 0', effect: { hp: '{INJURY}' }, text: 'drains life' }] },
  { name: 'cleave', text: 'taking an enemy down carries on into the next enemy (a free attack, once a turn)',
    on: [{ name: 'Cleave', at: 'down', who: 'other', perTurn: 1, effect: { strike: { target: 'next' } }, text: 'cleaves on' }] },
  { name: 'reach', params: ['yd'], defaults: { yd: '1' }, ui: { fields: { yd: 'number' } }, text: 'reaches {yd} yards farther in melee', reachBonus: '{YD}' },
  { name: 'disarm', text: 'the one hit drops the weapon in its primary hand', disarm: true },
  { name: 'bleed', params: ['n'], defaults: { n: '1' }, ui: { fields: { n: 'number' } }, text: 'the one hit is Bleeding {n}', condition: 'Bleeding {n}' },
  { name: 'bind', aliases: ['root'], text: 'the one hit is Rooted for 2 rounds', condition: 'Rooted' },
  { name: 'stun', text: 'the one hit loses its next primary action', condition: 'Stunned' },
  { name: 'blind', text: 'the one hit is Blinded (-40)', condition: 'Blinded' },
  { name: 'dazzle', text: 'the one hit is Dazzled: blinded (-40) for 2 turns', condition: 'Dazzled', conditions: [C.dazzled] },
  { name: 'silence', text: "the one hit can't cast spells for 2 rounds", condition: 'Silenced' },
  { name: 'break-guard', text: "the one hit can't use its next reaction (block, parry, dodge, counter-spell), 1 turn", condition: 'Guard Broken', conditions: [C.guardBroken] },
  { name: 'tie-up', text: 'the one hit is Bound', condition: 'Bound' },
  // ── ongoing damage (a condition on the one hit) ──
  { name: 'burn', text: 'sets the one hit on fire (1d3 a turn, 2 turns)', condition: 'Burning', conditions: [C.burning] },
  { name: 'chill', text: 'chills the one hit (no minor action, no move next turn)', condition: 'Chilled', conditions: [C.chilled] },
  { name: 'poison', text: 'poisons the one hit (1 damage and 1 Fatigue a turn, 3 turns)', condition: 'Poisoned', conditions: [C.poisoned] },
  { name: 'rot', text: 'necrotic rot on the one hit (1 a turn, -5 to all rolls, 3 turns)', condition: 'Rotting', conditions: [C.rotting] },
  { name: 'smite', text: 'holy fire on the one hit (1d3 a turn, 2 turns)', condition: 'Smitten', conditions: [C.smitten] },
  // ── control (a condition on the one hit; most can be resisted) ──
  { name: 'fear', text: 'the one hit is Frightened of the user: only gets away, 2 turns', condition: 'Frightened', conditions: [C.frightened] },
  { name: 'charm', text: "the one hit is Charmed: won't harm the user, 3 turns", condition: 'Charmed', conditions: [C.charmed] },
  { name: 'taunt', text: 'the one hit is Taunted: must attack the user, 2 turns', condition: 'Taunted', conditions: [C.taunted] },
  { name: 'sleep', text: 'the one hit falls Asleep until hurt (at most 3 turns)', condition: 'Asleep', conditions: [C.asleep] },
  { name: 'paralyze', text: 'the one hit is Paralyzed for 1 turn', condition: 'Paralyzed', conditions: [C.paralyzed] },
  { name: 'grapple', text: "the one hit is Grappled: can't move, -20 to attacks, 2 turns", condition: 'Grappled', conditions: [C.grappled] },
  { name: 'confuse', text: 'the one hit is Confused: attacks anyone at random, 2 turns', condition: 'Confused', conditions: [C.confused] },
  // ── protection and support (on a spell or item ability: the one it is used on) ──
  { name: 'shield', text: 'blocks the next 1 incoming hit, then dissipates (up to 3 turns)', condition: 'Shielded', conditions: [C.shielded] },
  { name: 'armor-buff', text: '+10 Defense for 3 turns', condition: 'Armored', conditions: [C.armored] },
  { name: 'haste', text: 'an extra primary action each turn for 3 turns', condition: 'Hasted', conditions: [C.hasted] },
  { name: 'slow', text: 'no minor action and half move for 3 turns', condition: 'Slowed', conditions: [C.slowed] },
  { name: 'bless', text: '+10 to all rolls for 3 turns', condition: 'Blessed', conditions: [C.blessed] },
  { name: 'curse', text: '-10 to all rolls for 3 turns', condition: 'Cursed', conditions: [C.cursed] },
  { name: 'invisible', text: '-40 to attacks against the one it is used on, 3 turns', condition: 'Invisible', conditions: [C.invisible] },
  { name: 'reveal', text: 'ends Invisible on the one it is used on', ends: ['Invisible'] },
  // a lasting hazard where an area attack lands (Blizzard): whoever is inside at the end of a round takes {dice} of its
  // damage type and its conditions again
  { name: 'zone', params: ['yd', 'turns', 'dice'], defaults: { yd: '2', turns: '3', dice: '1d6' }, ui: { fields: { yd: 'number', turns: 'number', dice: 'dice' } },
    text: 'leaves a hazard {yd} yards around where it lands for {turns} rounds: whoever is inside at the end of a round takes {dice} of its damage type and its conditions',
    zone: { radius: '{YD}', turns: '{TURNS}', dice: '{dice}' } },
  { name: 'darkness', params: ['yd'], defaults: { yd: '3' }, ui: { fields: { yd: 'number' } }, text: 'everyone within {yd} yards is In darkness (-20 to attacks and skills, 2 turns)',
    area: { radius: '{YD}', falloff: '1', hits: 'all' }, condition: 'In darkness', conditions: [C.dark] },
  { name: 'heal', params: ['dice'], defaults: { dice: '1d6' }, ui: { fields: { dice: 'dice' }, uses: ['successRoll', 'target'] }, text: 'heals {dice} Health', heal: '{dice}' },
  { name: 'rest', params: ['amount'], defaults: { amount: '5' }, ui: { fields: { amount: 'number' }, uses: ['successRoll', 'target'] }, text: 'takes {amount} Fatigue off', restore: { Fatigue: '{AMOUNT}' } },
  { name: 'revive', ui: { fields: {}, uses: ['successRoll', 'target'] }, text: 'wakes someone who is down (passed out, or hurt but above 0 Health)', revive: true },
  { name: 'dispel', text: 'ends every magic effect on the one it is used on', ends: MAGIC },
  { name: 'cleanse', text: 'ends every harmful condition on the one it is used on (not a severed limb)', ends: HARMFUL },
  { name: 'summon', params: ['what', 'count', 'turns'], defaults: { count: '1', turns: '0' }, ui: { fields: { what: 'text', count: 'number', turns: 'number' } }, text: 'brings in {count} {what} (from the Bestiary) on the user\'s side, for {turns} rounds (0: until the fight ends or its own temporary runs out)',
    on: [{ name: 'Summon', at: 'cast', who: 'self', effect: { summon: { name: '{what}', count: '{COUNT}', turns: '{TURNS}' } } }] },
  { name: 'temporary', params: ['turns', 'end'], defaults: { turns: '3', end: 'vanish' }, ui: { fields: { turns: 'number', end: 'text' } }, text: 'exists for {turns} rounds, then is gone ({end}: vanish = desummoned, die = dies)', temporary: '{TURNS}', temporaryEnd: '{end}' },
  // raising the dead: the one it is used on must be a corpse that can still be raised; what rises depends on its state
  { name: 'animate-corpse', params: ['fresh', 'decayed'], defaults: { fresh: 'Zombie', decayed: 'Skeleton' }, ui: { fields: { fresh: 'text', decayed: 'text' } },
    text: 'a corpse rises on the user\'s side until it is killed: a fresh corpse as a {fresh}, a decayed one as a {decayed} (Bestiary creatures); a destroyed corpse can\'t rise, and a corpse rises again once the one it became is killed',
    animate: [{ state: 'fresh', name: '{fresh}' }, { state: 'decayed', name: '{decayed}' }] },
  { name: 'corpse', params: ['state'], defaults: { state: 'destroyed' }, ui: { fields: { state: 'text' } },
    text: 'the corpse of the one it kills is {state} (destroyed: burned to ash, shattered; it can never be raised)', corpse: '{state}' },
  { name: 'teleport', params: ['yd'], defaults: { yd: '10' }, ui: { fields: { yd: 'number' } }, text: 'the user moves {yd} yards away from its nearest enemy', blink: '{YD}' },
  // ── traits (always on) ──
  { name: 'resist', params: ['type', 'mult'], defaults: { mult: '0.5' }, ui: { fields: { type: 'damageType', mult: 'number' } }, text: 'takes x{mult} from {type}', damageTaken: [{ match: '{type}', mult: '{MULT}' }] },
  { name: 'weak', params: ['type', 'mult'], defaults: { mult: '2' }, ui: { fields: { type: 'damageType', mult: 'number' } }, text: 'takes x{mult} from {type}', damageTaken: [{ match: '{type}', mult: '{MULT}' }] },
  { name: 'immune', params: ['type'], ui: { fields: { type: 'damageType' } }, text: 'nothing {type} affects it (no damage, no effect)', immune: ['{type}'] },
  { name: 'no-condition', params: ['what'], ui: { fields: { what: 'condition' } }, text: 'never gets {what}', immuneConditions: ['{what}'] },
  { name: 'immaterial', text: 'immaterial: physical damage (cut, pierce, blunt) does nothing to it, and it can deal none itself (only magic and other non-physical damage)',
    immune: ['physical'], cantDeal: ['physical'] },
  { name: 'bloodless', text: "can't bleed (no Bleeding, no bleeding severed limb)", immuneConditions: ['Bleeding*', 'Severed limb'] },
  { name: 'berserk', text: 'when anyone starts bleeding, goes Berserk on them until they are dead',
    on: [{ name: 'Berserk', at: 'condition', who: 'any', only: ['Bleeding*', 'Severed limb'], effect: { condition: 'Berserk', conditionOn: 'self', fixate: 'subject' } }] },
  { name: 'regeneration', params: ['amount'], defaults: { amount: '1' }, ui: { fields: { amount: 'number' } }, text: 'heals {amount} Health at the start of each of its turns',
    on: [{ name: 'Regeneration', at: 'turnStart', who: 'self', if: '{HP} < {HPMAX}', effect: { hp: '{AMOUNT}' } }] },
  { name: 'guardian', text: "enemies can't get past it: their attacks and single-target spells at an ally behind it (farther along the line) go at it instead; allies in front of it are not covered", guards: true },
  { name: 'duelist', params: ['bonus'], defaults: { bonus: '5' }, ui: { fields: { bonus: 'number' } }, text: '+{bonus} Defense while one hand is empty (a one-handed weapon, nothing in the off-hand)',
    while: '{HANDS_USED} <= 1', mods: { defense: '{BONUS}' } },
  { name: 'quick-draw', text: 'taking another weapon in hand (Swap held) is a minor action', only: ['ready'], actionCost: 'minor' },
  { name: 'marksman', params: ['amount'], defaults: { amount: '10' }, ui: { fields: { amount: 'number' } }, text: 'aimed attacks: {amount} off the hit location penalty (arm -10, head -30)', mods: { aimed: '{AMOUNT}' } },
  { name: 'focus', params: ['skill'], ui: { fields: { skill: 'text' } }, text: 'abilities rolled with {skill} cost 1 less (never below 1)',
    costSkill: '{skill}', abilityCost: 'max(min({COST}, 1), {COST} - 1)' },
  { name: 'second-wind', params: ['amount'], defaults: { amount: '1' }, ui: { fields: { amount: 'number' } }, text: 'gets {amount} Fatigue back at the start of each of its turns',
    on: [{ name: 'Second wind', at: 'turnStart', who: 'self', if: '{FPUSED} > 0', effect: { pools: { Fatigue: '{AMOUNT}' } } }] },
  { name: 'reflect', text: 'whoever hurts it takes half that damage back',
    on: [{ name: 'Reflect', at: 'damaged', who: 'self', if: '{INJURY} > 1', effect: { hurt: 'floor({INJURY} / 2)' }, text: 'reflects the blow' }] },
  { name: 'aura', params: ['what', 'yd'], defaults: { what: 'Inspired', yd: '2' }, ui: { fields: { what: 'condition', yd: 'number' } }, text: 'allies within {yd} yards are {what} (Inspired: +5 to all rolls) at the start of its turn',
    conditions: [C.inspired], on: [{ name: 'Aura', at: 'turnStart', who: 'self', effect: { aura: { radius: '{YD}', condition: '{what}', hits: 'allies' } } }] },
  // ── ending conditions: on an ability (First Aid, a healing spell) or an item's ability (bandages). The tourniquet is for spells only ──
  { name: 'first-aid', text: 'stops bleeding (not a severed limb)', ends: ['Bleeding*'] },
  // ── weapons: reloading, and coatings (an oil or a venom, an item ability used on oneself) ──
  // (its param is not named "cost": that is a built-in variable)
  { name: 'reload', params: ['action'], defaults: { action: 'minor' }, ui: { fields: { action: 'text' } },
    text: 'one shot, then it has to be reloaded: reloading costs the {action} action', shots: '1', reload: { cost: '{action}' } },
  { name: 'fast-reload', text: 'reloading costs one action less (crossbow: minor instead of primary, bow: no action)', reloadDown: '1' },
  { name: 'venom-coat', text: 'venom on the weapon in hand: its next hit Poisons (lasts the fight)', condition: 'Envenomed weapon', conditions: [C.envenomed, C.poisoned] },
  { name: 'fire-oil', text: 'burning oil on the weapon in hand: +1d4 fire and Burning on its hits, 3 turns', condition: 'Burning weapon', conditions: [C.fireOiled, C.burning] },
  { name: 'dismember', params: ['weapon', 'factor'], defaults: { weapon: '', factor: '0.5' }, ui: { fields: { weapon: 'skill', factor: 'number' } },
    text: 'a cutting hit with a {weapon} weapon severs a limb at {factor}× the usual injury', severSkill: '{weapon}', severMult: '{FACTOR}', severTypes: ['cut'] },
  { name: 'crow-form', text: 'turns into a crow: +10 Move, +20 Defense, -20 to attacks, no spells, 5 turns (ends Bear form)', condition: 'Crow form', conditions: [C.crowForm], ends: ['Bear form'] },
  { name: 'bear-form', text: 'turns into a bear: 10 temporary health, +10 to attacks, +3 damage, +5 Defense, no spells, 5 turns (ends Crow form)', condition: 'Bear form', conditions: [C.bearForm], ends: ['Crow form'] },
  { name: 'silver-oil', text: 'silver oil on the weapon in hand: +1d4 arcane on its hits, 3 turns', condition: 'Silvered weapon', conditions: [C.silverOiled] },
  { name: 'holy-oil', text: 'holy oil on the weapon in hand: +1d4 holy on its hits, 3 turns', condition: 'Blessed weapon', conditions: [C.holyOiled] },
  { name: 'tourniquet', text: 'stops the bleeding of one severed limb', ends: ['Severed limb'], endsMax: 1 },
  { name: 'cure', params: ['what'], ui: { fields: { what: 'condition' } }, text: 'ends {what} on the one it is used on', ends: ['{what}'] },
];
// effects that help whoever they land on: an ability that picks one first aims at an ally (ui.aim)
const ALLY_AIMED = ['heal', 'rest', 'revive', 'cure', 'regeneration', 'resist', 'immune', 'no-condition', 'shield', 'haste', 'armor-buff', 'invisible', 'first-aid', 'temporary'];
for (const e of CORE_EFFECTS) if (ALLY_AIMED.includes(e.name)) e.ui = { fields: {}, uses: [], ...(e.ui || {}), aim: 'ally' };

// the Core rules bring the core effects: they go in this template's effects library (each template has its own)
CORE_RULES.effects = CORE_EFFECTS;

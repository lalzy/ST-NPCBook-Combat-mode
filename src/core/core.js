// The "Core rules" built-in: the default Combat rules (for anyone not making their own system), and the core effects
// that come with it in the effects library. Plays with Roll Dice's "Core d100" pack and the character sheet's
// "Core rules" (Vigor / Acuity / Guile, Health, Limb Health, Fatigue).
//
// A turn: one primary and one minor action (a primary can be spent as a second minor). A minor moves 5 yards.
// Turn order: each combatant rolls 1d6 + its Initiative (the sheet's Vigor + Acuity) and acts in that order; the LLM plans
// its characters' turns in one call and the engine plays them out in the order rolled.
// An attack rolls d100 at or under its skill minus the target's Defense (from armor: 0, 10, 15, 20).
// 01: critical (double damage; on an aimed limb it is severed). 100: fumble (no minor action next turn).
// Aimed: arm or leg -20 (the damage counts against the limb's Health and the main Health), head -40 (double damage).
// Limb Health = Health / 3: at 0 an arm drops what it holds, a leg leaves you rooted. One hit of twice the limb's
// Health (or a critical aimed there) severs it (Severed limb: bleeds 2 a turn until a tourniquet or a spell). 0 Health or less: dead.
// The head is severed the same way (decapitation): dead, unless the race fights on without it (Skeleton, Lich).
// Bleeding X: X Health a turn until First Aid (the first-aid effect) stops it.
// Fatigue goes up as you pay for things (shown counting up: countUp); past the max (over-exerting) you pass
// out. An ally next to you (1 yard) wakes you with a primary action; a hit wakes you at -20. You wake fully tired.
// Flee: at 30 yards from every enemy you get away; the fight ends (ran away) once the user has nobody left in it or
// the last of a side got away.
// Reactions (core effects, asked in a pop-up): block (a shield in hand, Shield roll), parry (the Duelist trait, a melee
// weapon in hand), dodge (Athletics), counter-spell. One reaction per hit or cast. A critical can't be stopped. A
// reaction rolls at most 88% (reactions.value: skill 5 stays 5, 99 becomes 88), its modifiers (fatigue…) under that cap.
// Armor hinders spells: the heaviest piece worn takes 10 (light), 20 (medium) or 40 (heavy) off a spell's roll.
// Reloading: a weapon with the reload effect has one shot, then reloads at its cost (bow: minor, crossbow: primary).

import { STANDARD_ACTIONS } from './constants.js';
import { NARRATIVE } from './narrativeRules.js';

// Limb Health: the sheet's (Health / 3, changed by traits such as Undead), else worked out the same way (attrDefaults)
const LIMB = '{A_LIMBHEALTH}';
const arm = (name) => ({
  name, roll: '', mod: -20, groups: ['arm', 'arms', 'limb', 'limbs'], holds: 1,
  cripple: LIMB, track: 'total', sever: `2 * ${LIMB}`, severTrack: 'hit', severOnCrit: true,
  onCripple: { drop: true, text: `${name} crippled: drops what it holds` },
  onSever: { condition: ['Severed limb'], text: `${name} severed`, trait: 'Missing Arm' },
});
// a head (decapitation): severed like a limb (twice its Limb Health in one hit, or an aimed critical hit), and the one
// who loses it is dead. Never crippled
const head = (mod = -40) => ({
  name: 'head', roll: '', mod, groups: ['face', 'neck'], multOther: 2,
  sever: `2 * ${LIMB}`, severTrack: 'hit', severOnCrit: true,
  onSever: { dead: true, text: 'head cut off: decapitated' },
});
const leg = (name) => ({
  name, roll: '', mod: -20, groups: ['leg', 'legs', 'limb', 'limbs'],
  cripple: LIMB, track: 'total', sever: `2 * ${LIMB}`, severTrack: 'hit', severOnCrit: true,
  onCripple: { condition: ['Crippled leg'], text: `${name} crippled: can't move` },
  onSever: { condition: ['Crippled leg', 'Severed limb'], text: `${name} severed`, trait: 'Missing Leg' },
});
// a modifier on every roll (attacks, skills, resists, reactions), not on the Defense number (armor, not a roll)
const rolls = (n) => ({ attack: n, skill: n, resist: n, reaction: n });
// block/parry/dodge: d100 ≤ 0.9 × skill × (1 + bonus / 100) + penalty (bonus: the positive modifiers, penalty: the negative ones)
const DEFENSE_CURVE = '0.9 * {SKILL} * (1 + {BONUS} / 100) + {PENALTY}';
// the heaviest armor worn: light -10, medium -20, heavy -40 to spells (no stacking); Armored caster takes 10 less
// what the dead raised by necromancy roll at, at least (the casting level, a little under a summon's: Caretaker and
// Necromancer add the rest)
const RAISED_SKILLS = 'floor({LEVEL} * 0.8)';
const ARMOR_SPELL = 'min(0, 10 * {FX_ARMORED_CASTER} - max(40 * min(1, {WORN_HEAVY}), 20 * min(1, {WORN_MEDIUM}), 10 * min(1, {WORN_LIGHT})))';
const bleeding = (n) => ({ name: `Bleeding ${n}`, turns: 0, stacks: true, perTurn: { hp: `-${n}` }, text: `loses ${n} Health a turn until First Aid stops it` });

// Improvised weapons (free-form "I throw a rock at it"): the object's size decides what it takes and what it deals. A small
// object needs Vigor over 2, a medium one over 6, a large one over 12 ({ST} is Vigor). The attack rolls Vigor (no skill, no
// size penalty); Vigor adds no damage: small 1d3, medium 1d6, large 1d6+4. Damage types are the Core ones.
const IMPROVISED = {
  ...NARRATIVE.improvised,
  sizes: {
    small: { ...NARRATIVE.improvised.sizes.small, n: 1, sides: 3, add: 0, penalty: 0, need: '{ST} > 2' },
    medium: { ...NARRATIVE.improvised.sizes.medium, n: 1, sides: 6, add: 0, penalty: 0, need: '{ST} > 6' },
    large: { ...NARRATIVE.improvised.sizes.large, label: 'large (chair, plank, table, barrel)', n: 1, sides: 6, add: 4, penalty: 0, need: '{ST} > 12',
      match: '\\b(chair|stool|plank|board|shovel|pitchfork|door|table|barrel|crate|log|anvil|bench|boulder)\\b' },
  },
  sizeOrder: ['large', 'medium', 'small'],
  types: { cut: '\\b(shard|glass|knife|dagger|blade|broken bottle)\\b', pierce: '\\b(stake|pitchfork|spike|nail)\\b', fire: '\\b(torch|fire|burning|lantern)\\b', blunt: '' },
  bonus: '0',
  stat: 'strength',
  skills: { thrown: [], swung: [] },
};

export const CORE_RULES = {
  name: 'Core rules',
  narrative: { improvised: IMPROVISED },
  // Fatigue is shown as what was gained (0 = fresh, the max = spent; past it = over-exerted)
  countUp: ['Fatigue'],
  attrDefaults: { LimbHealth: 'floor({HPMAX} / 3)' },
  minDamage: 0,
  downAtHp: '0',
  deathAtHp: '0',
  // each combatant: 1d6 + its Initiative, highest first (ties: the player's side first)
  initiative: { mode: 'roll', stat: 'speed', ties: 'side', dice: '1d6' },
  // a hidden ambush: every ambusher rolls Stealth as the fight starts; made, it starts Hidden
  ambushHidden: { roll: { stat: 'Stealth' }, condition: 'Hidden' },
  economy: {
    kinds: [{ name: 'primary', per: 1 }, { name: 'minor', per: 1 }],
    extra: 'primary',
    costs: {
      attack: 'primary', ability: 'primary', skill: 'primary', maneuver: 'primary', aim: 'primary', wake: 'primary',
      move_toward: 'minor', move_away: 'minor', flee: 'minor', ready: 'primary', reload: 'minor', posture: 'minor',
      none: 'free', surrender: 'free', revert: 'free', break_free: 'primary',
    },
    uses: { minor: ['primary'] },
  },
  // the whole action list (nothing is built in): Weapon, Spell, Move, Flee, Surrender, Ability, Wake, Swap held, Reload, Cancel transformation
  actions: [
    // abilities apart: Spell (cast: spells only) and Ability (every other kind: a prayer, a power, a natural attack); each
    // is offered only to one that has an ability of its kinds
    ...STANDARD_ACTIONS.map(a => (a.id === 'cast'
      ? { ...a, label: 'Spell', kinds: ['spell'], aliases: ['cast', 'spell', 'concentrate', 'keep casting', 'conjure', 'channel', 'heal', 'bless', 'curse', 'chant', 'blast', 'zap', 'unleash', 'hurl'] }
      : { ...a, aliases: [...a.aliases] })),
    { id: 'ability', label: 'Ability', effect: 'ability', notKinds: ['spell'], aliases: ['ability', 'use ability', 'invoke', 'pray', 'breathe'] },
    { id: 'wake', label: 'Wake', effect: 'wake', aliases: ['wake', 'wakes', 'rouse', 'shake awake', 'revive'] },
    // only what is in hand attacks: taking another weapon in hand is its own action (a primary one)
    { id: 'swap', label: 'Swap held', effect: 'ready', aliases: ['swap', 'swap held', 'switch weapon', 'draw', 'unsheathe', 'ready', 'readies', 'take up'] },
    // an empty weapon (the reload effect) can't shoot until reloaded; what reloading costs is the weapon's own (bow: minor)
    { id: 'reload', label: 'Reload', effect: 'reload', aliases: ['reload', 'reloads', 'nock', 'load'] },
    // a transformed character (Bear form…) changes back to its own race, at no cost
    { id: 'revert', label: 'Cancel transformation', effect: 'revert', aliases: ['cancel transformation', 'revert', 'change back', 'turn back', 'resume own form'] },
    // out of a hold (Pinned): costs the primary action
    { id: 'break_free', label: 'Break free', effect: 'break_free', aliases: ['break free', 'break out', 'wriggle free', 'escape the hold', 'throw off', 'struggle free'] },
  ],
  hitLocations: {
    random: '',
    default: 'torso',
    armor: 'total',
    uncovered: 'all',
    list: [
      { name: 'torso', roll: '', mod: 0, groups: ['body', 'chest'] },
      head(),
      arm('left arm'), arm('right arm'),
      leg('left leg'), leg('right leg'),
    ],
  },
  // creatures without arms (the races with noArms: wolf, bear, dragon…): no arm to aim at, nothing held to drop.
  // A combatant uses it through the `body` effect (the character sheet's beast races carry `body beast`)
  bodies: {
    beast: {
      random: '',
      default: 'torso',
      armor: 'total',
      uncovered: 'all',
      list: [
        { name: 'torso', roll: '', mod: 0, groups: ['body', 'chest'] },
        head(),
        leg('left foreleg'), leg('right foreleg'),
        leg('left hind leg'), leg('right hind leg'),
      ],
    },
    // a maw (The Last Supper's ascension): no limbs and no eyes, only one gigantic mouth; nothing to aim at but it
    maw: {
      random: '',
      default: 'maw',
      armor: 'total',
      uncovered: 'all',
      list: [
        { name: 'maw', roll: '', mod: 0, groups: ['body', 'torso', 'mouth', 'head'] },
      ],
    },
    // a hydra: a body and its heads (the heads effect makes them: head 1…head N). It dies only when every head is
    // gone (the heads effect's lifeLocations); a head comes off once the injury it took adds up to twice its Limb
    // Health (all hits on that head count, not one hit: a normal weapon can cut one off)
    hydra: {
      random: '',
      default: 'torso',
      armor: 'total',
      uncovered: 'all',
      list: [
        { name: 'torso', roll: '', mod: 0, groups: ['body', 'chest'] },
        { name: 'head', roll: '', mod: -20, groups: ['heads', 'neck'], copies: 3, cripple: '', sever: `2 * ${LIMB}`, severTrack: 'total', track: 'total', severOnCrit: true, onSever: { text: 'a head is cut off' } },
        leg('left leg'), leg('right leg'),
      ],
    },
  },
  stun: { defense: 0, recover: { stat: '', mod: '' } },
  // sustained effects (summons, an ability with the sustained effect) end when the one keeping them up dies
  sustain: { ends: 'dead' },
  fatigue: {
    min: '-{FPMAX}',
    hpPerFp: 0,
    // tiredness counts: 50% of the max Fatigue gained -15 to rolls, 75% -30, 90% -50 (the bands add up); spells are
    // never slowed by it (fatigue.exempt)
    effects: [
      { below: '{FPMAX} * 0.5', mods: rolls('-15'), text: 'tired (50% Fatigue): -15 to rolls' },
      { below: '{FPMAX} * 0.25', mods: rolls('-15'), text: 'worn out (75% Fatigue): -30 to rolls' },
      { below: '{FPMAX} * 0.1', mods: rolls('-20'), text: 'spent (90% Fatigue): -50 to rolls' },
      { below: '-1', status: 'down', text: 'over-exerted: passes out' },
    ],
    exempt: ['spell'],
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
    { name: 'Berserk', turns: 0, fixed: true, until: 'dead', mods: { attack: '10', damage: '3' }, text: '+10 to attacks and +3 damage; only attacks or moves toward its target (an ally too), until that target is dead, even once it stops bleeding' },
    { name: 'Woken', turns: 1, mods: { all: '-20' }, text: 'woken sharply by a hit: -20 to all rolls' },
    bleeding(1), bleeding(2), bleeding(3),
    // a severed limb (dismembered): Bleeding 2 that stacks, for good, until a tourniquet or a spell stops it
    { name: 'Severed limb', turns: 0, stacks: true, perTurn: { hp: '-2' }, text: 'bleeds 2 Health a turn until a tourniquet or a spell stops it' },
    // the Insanity table's "does nothing" and a lost turn
    { name: 'Lost to madness', turns: 1, text: 'lost in its madness this turn' },
  ],
  // 100 on an attack or spell roll: a fumble (no minor action next turn)
  hooks: [
    { name: 'Fumble', at: 'roll', who: 'self', if: '{ROLL} >= 100', effect: { condition: 'Fumbled', conditionOn: 'self' }, text: 'fumbles' },
    // armor hinders spells: the heaviest piece worn (ARMOR_SPELL), on every spell's roll
    { name: 'Armor hinders the spell', at: 'roll', who: 'self', only: ['spell'], if: `${ARMOR_SPELL} < 0`, effect: { mod: ARMOR_SPELL }, text: 'armor hinders the spell' },
    // a spell its caster makes no roll for (a heal, a blessing, a save the target makes): the same penalty is its chance
    // to fail (heavy armor: 40% it fizzles, the Fatigue spent); Armored caster takes 10 off it like on a roll
    { name: 'Armor spoils the spell', at: 'cast', who: 'self', only: ['spell'], if: `min({NOROLL} > 0, ${ARMOR_SPELL} < 0)`, effect: { chance: `-(${ARMOR_SPELL})`, cancel: true }, text: 'the armor spoils the spell' },
  ],
  // one reaction per incoming hit or cast (a block, a parry or a dodge: not all three), asked or not
  // 'moved': reactions to someone coming into reach (Bridge-cover)
  // an opportunity attack (CORE-RULES-2.md): an enemy steps out of the square in front of it (from 1 yard to more) while it
  // holds a melee weapon: it may strike at it, once a round. Fast batter's own (its effect) strikes every time, unasked
  reactions: { stages: ['hit', 'cast', 'moved'], ask: true, perEvent: 1, value: DEFENSE_CURVE,
    list: [{ name: 'Opportunity attack', at: 'moved', who: 'enemy', only: ['melee'], perTurn: 1, if: 'min({DIST_BEFORE} <= 1, {DIST} > 1, {HELD_MELEE} > 0, {FX_FAST_BATTER} < 1)', effect: { strike: { only: ['melee'] } }, text: 'strikes as it leaves' }] },
  actionForms: {
    attack: { fields: ['target', 'weapon'], optional: ['location', 'mod'], labels: { weapon: 'Weapon' } },
    ability: { fields: ['target', 'weapon'], optional: ['location', 'mod'], labels: { weapon: 'Ability' } },
    skill: { fields: ['target', 'weapon'], optional: ['mod'] },
    maneuver: { fields: ['target', 'weapon'], optional: ['mod'] },
    move_toward: { fields: ['yards'], optional: [] },
    posture: { fields: ['posture'], optional: [] },
    wake: { fields: ['target'], optional: [] },
    flee: { fields: [], optional: [] },
    break_free: { fields: [], optional: [] },
    surrender: { fields: [], optional: [] },
    none: { fields: [], optional: [] },
  },
  // unarmed attacks need a free hand (no kicks in these rules): a bow in both hands leaves none
  // the off-hand weapon (dual wielding) does half damage
  held: { weapons: 2, hands: 2, free: ['unarmed', 'punch', 'kick'], offHand: '', offHandDamage: '0.5', unarmedNeedsHand: true },
  // flee: 30 yards from every enemy gets away; that ends the fight (ran away) once the user has nobody left in it, or
  // the last of its side got away
  escapeDistance: 30,
  fleeEndsFight: true,
  // a combatant killed in the fight leaves a fresh corpse (animate-corpse reads it; the corpse effect changes it)
  corpseState: 'fresh',
  // where the fight is: picked in the setup, or named by the story LLM's "combat" block ({TERRAIN_INSIDE}: Claustrophobic)
  terrains: {
    list: [
      { name: 'outside', text: 'out in the open: fields, forests, streets, under the sky', words: ['outdoors', 'open', 'outdoor'] },
      { name: 'inside', text: 'indoors or underground: rooms, halls, caves, tunnels', words: ['indoors', 'interior', 'indoor', 'underground', 'cave'] },
    ],
    default: 'outside',
  },
  // consent (Discarding the body on someone else): with NPC Book Relationships' disposition mode on, a disposition
  // toward the one asking of more than this agrees
  consent: { disposition: 90 },
  // not living (a kill that counts as a living being's: the stage 'resolved' {KILLS_LIVING}, The Ritual): these effects
  nonLiving: ['undead', 'construct', 'wall', 'non-living'],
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
  frightened: { name: 'Frightened', turns: 2, fixed: true, fixedOn: 'source', behavior: 'flee', resist: { stat: 'Guile' }, text: "only gets away from the one it fears: no attacking, no going toward anyone (resisted with Guile)" },
  charmed: { name: 'Charmed', turns: 3, fixed: true, fixedOn: 'source', behavior: 'spare', resist: { stat: 'Guile' }, text: "won't attack or harm the charmer (resisted with Guile)" },
  taunted: { name: 'Taunted', turns: 2, fixed: true, fixedOn: 'source', resist: { stat: 'Acuity' }, text: 'must attack or move toward the taunter (resisted with Acuity)' },
  asleep: { name: 'Asleep', turns: 3, noActions: true, noDefense: true, endOnDamage: true, resist: { stat: 'Acuity' }, text: "can't act or defend until hurt, at most 3 turns (resisted with Acuity)" },
  paralyzed: { name: 'Paralyzed', turns: 1, noActions: true, noDefense: true, stuck: true, resist: { stat: 'Vigor' }, text: "can't act, defend or move for 1 turn (resisted with Vigor)" },
  grappled: { name: 'Grappled', turns: 2, stuck: true, mods: { attack: '-20' }, resist: { stat: 'Vigor' }, text: "held: can't move, -20 to attacks for 2 turns (resisted with Vigor)" },
  confused: { name: 'Confused', turns: 2, confused: true, resist: { stat: 'Acuity' }, text: 'attacks anyone at random for 2 turns (resisted with Acuity)' },
  // unseen: whoever it attacks can't defend or react to it unless that one has Sees invisible (or Reveal ends it)
  invisible: { name: 'Invisible', turns: 3, mods: { attacked: '-40' }, unseen: { seenWith: ['Sees invisible'] }, text: '-40 to attacks against it for 3 turns; whoever it attacks can\'t defend or react unless it sees the invisible' },
  seesInvisible: { name: 'Sees invisible', turns: 3, text: 'sees the invisible for 3 turns: it can defend against them and attack them as it would anyone' },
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
  // a spellsword's channelled school (Channel Fire to weapon…): +1d6 of the school's damage on the melee weapon's hits, 3 turns
  ...Object.fromEntries(['fire', 'cold', 'shock', 'arcane', 'holy'].map(t => [`channel_${t}`, { name: `Channelled ${t}`, turns: 3, weapon: { only: ['melee'], deals: [{ dice: '1d6', type: t }] },
    text: `${t} channelled into the weapon in hand: its melee hits do +1d6 ${t}, 3 turns` }])),
  // a feint (Magic trick): no block, parry or dodge for a turn
  feinted: { name: 'Feinted', turns: 1, noReactions: ['block', 'parry', 'dodge'], text: "fooled by a feint: it can't block, parry or dodge for a turn" },
  holyOiled: { name: 'Blessed weapon', turns: 3, weapon: { only: ['physical'], deals: [{ dice: '1d4', type: 'holy' }] },
    text: 'holy oil on the weapon in hand: its hits do +1d4 holy, 3 turns' },
  // transformations: the caster IS that race for 5 turns (the character sheet's races library: its stats, traits,
  // skills and natural attacks; none of the caster's own traits, abilities or items). Health and Fatigue carry over as a
  // share; Cancel transformation (revert) changes back at no cost. One form at a time
  crowForm: { name: 'Crow form', turns: 5, race: 'Bird', text: 'a crow (the Bird race) for 5 turns' },
  bearForm: { name: 'Bear form', turns: 5, race: 'Bear', text: 'a bear (the Bear race) for 5 turns' },
  shadeForm: { name: 'Shade form', turns: 5, race: 'Ghost', text: 'a shade (the Ghost race) for 5 turns' },
  // fire on a regenerating creature (seared-by): its regeneration stops until the end of its next turn
  seared: { name: 'Seared', turns: 1, text: 'seared: its regeneration stops until the end of its next turn' },
  // ── conditions of the audit additions (CORE-RULES-2.md) ──
  wraithForm: { name: 'Wraith form', turns: 5, race: 'Wraith', text: 'a wraith (the Wraith race) for 5 turns' },
  shieldHooked: { name: 'Shield hooked', turns: 2, noReactions: ['block'], resist: { stat: 'Shield', fallback: 'Vigor' }, text: "its shield is hooked aside: it can't block for 2 turns (resisted with Shield)" },
  pinned: { name: 'Pinned', turns: 0, stuck: true, mods: { attack: '-20', skill: '-20', move: '-{MOVE}' }, breakFree: true, text: "pinned down: can't move, -20 to attacks and skills until it breaks free (Break free: its primary action)" },
  // unseen: whoever it attacks rolls Perception to spot it; missed, it can't defend or react to that attack
  hidden: { name: 'Hidden', turns: 2, mods: { attacked: '-40' }, unseen: { spot: { stat: 'Perception' } }, text: 'hidden: -40 to attacks against it until it attacks (2 turns); whoever it attacks must make a Perception roll to defend or react',
    on: [{ name: 'Leaves hiding', at: 'hit', who: 'other', effect: { endCondition: 'Hidden' }, text: 'comes out of hiding' }] },
  prayed: { name: 'Prayer', turns: 0, uses: 1, only: ['skill-holy-magic'], mods: { damage_dice: '1' }, text: 'a prayer answered: its next holy spell has one more die' },
  granted: { name: 'Granted success', turns: 1, uses: 1, only: ['skill-necrotic-magic'], mods: { cast_time: '-9' }, text: 'its next necrotic spell is cast at once (this turn)' },
  commanded: { name: 'Commanded', turns: 1, mods: { actions_minor: '1' }, text: 'an extra minor action on its next turn' },
  distracted: { name: 'Distracted', turns: 1, mods: { actions_primary: '-1', actions_minor: '-1' }, resist: { stat: 'Acuity' }, text: 'distracted: loses its next turn (resisted with Acuity)' },
  fed: { name: 'Fed', turns: 0, absorb: '2d6', text: 'a meal of flesh: temporary health' },
  stitched: { name: 'Stitched', turns: 0, absorb: '2d6', text: 'patched up in the field: temporary health' },
  charmedAnimal: { name: 'Charmed animal', turns: 0, turncoat: true, resist: { stat: 'Acuity' }, text: 'charmed: fights for the charmer for the rest of the fight (resisted with Acuity)' },
  // ── conditions of the third batch (CORE-RULES-2.md) ──
  rottingFlesh: { name: 'Rotting flesh', turns: 3, resist: { stat: 'Vigor' }, onExpire: { die: 'decayed', rise: 'Skeleton', skills: RAISED_SKILLS },
    text: 'its flesh rots away: in 3 turns it dies and rises as a skeleton for the one who cursed it (resisted with Vigor; Cleanse cures it)' },
  // slain outright (instant: it runs its course the moment it lands): a fresh corpse that rises as a zombie
  lifeEnded: { name: 'Life ended', turns: 0, instant: true, onExpire: { die: 'fresh', rise: 'Zombie', skills: RAISED_SKILLS },
    text: 'its life ends at once: it dies and rises as a zombie for the one who cast it' },
  // batch 14: The Ritual done (Progression's milestone answers the signal): a lich for good, its own rows kept, fully refreshed
  lichdom: { name: 'Lichdom', turns: 0, race: 'Lich', irreversible: true, keepOwn: true, refresh: true,
    text: 'its flesh torn away, a lich (the Lich race) for good: it keeps its own traits, abilities and items, fully refreshed' },
  // batch 14: Blessed Virgin's calling answered (the celestial patron won over; Progression's milestone answers the signal): a celestial for good
  ascension: { name: 'Ascension', turns: 0, race: 'Celestial', irreversible: true, keepOwn: true, refresh: true,
    text: 'raised up by its patron, a celestial (the Celestial race) for good: it keeps its own traits, abilities and items, fully refreshed' },
  // the War God's Trial passed (it died for it: refresh raises it again) and Mail order bride! delivered
  // its wounds stay: a severed limb stays severed even though it rose from its own death
  incarnation: { name: 'War-god incarnation', turns: 0, race: 'War God Incarnate', irreversible: true, keepOwn: true, refresh: true, keepWounds: true,
    text: 'judged worthy by the war god: the war god incarnate (the War God Incarnate race) for good: it keeps its own traits, abilities and items, fully refreshed' },
  nested: { name: 'Nested', turns: 0, mods: { defense: '10' }, text: 'a smaller doll from the split shell: +10 Defense for the rest of the fight' },
  dollhood: { name: 'Dollhood', turns: 0, race: 'Russian Doll', irreversible: true, keepOwn: true, refresh: true,
    text: 'a Russian doll (the Russian Doll race) for good: it keeps its own traits, abilities and items, fully refreshed' },
  // the Peacekeeper's trial (CORE-RULES-2.md): a golem when the hold lasts 10 turns, part golem when it breaks after 5
  // (Progression's milestones answer the signals)
  partGolem: { name: 'Part-golem', turns: 0, race: 'Part-golem', irreversible: true, keepOwn: true,
    text: 'turning to stone: part golem (the Part-golem race) for good; it keeps its own traits, abilities and items' },
  golemhood: { name: 'Golemhood', turns: 0, race: 'Golem', irreversible: true, keepOwn: true, refresh: true,
    text: 'all stone now, a golem (the Golem race) for good: it keeps its own traits, abilities and items, fully refreshed' },
  livingLightning: { name: 'Living lightning', turns: 0, race: 'Greater Lightning Elemental', irreversible: true,
    text: 'a greater lightning elemental (the Greater Lightning Elemental race) for good: it never changes back' },
  // ── conditions of the second batch (CORE-RULES-2.md) ──
  tended: { name: 'Tended', turns: 0, mods: { damage: '4' }, text: "a caretaker's risen dead: +4 damage" },
  frozen: { name: 'Frozen', turns: 1, noActions: true, noDefense: true, stuck: true, resist: { stat: 'Vigor' }, text: "frozen solid: can't act, defend or move for 1 turn (resisted with Vigor); a blunt blow of more than 10 shatters it",
    on: [{ name: 'Shatter', at: 'damaged', who: 'self', only: ['blunt'], if: 'min({INJURY} > 10, {FX_DEATHLESS} < 1)', effect: { die: 'shattered' }, text: 'shatters into pieces' }] },
  impaled: { name: 'Impaled', turns: 0, stuck: true, mods: { move: '-{MOVE}' }, breakFree: true, text: "impaled: can't move until it breaks free (Break free: its primary action)" },
  ignited: { name: 'Ignited weapon', turns: 3, weapon: { deals: [{ dice: '1d3', type: 'fire' }], condition: ['Burning'] }, text: 'the weapon in hand burns for 3 turns: +1d3 fire and Burning on its hits' },
  heatedMetal: { name: 'Heated metal', turns: 3, text: 'the metal it holds is red-hot: 1d3 at the end of each of its turns while it holds metal (dropping it stops it), 3 turns',
    on: [{ name: 'Hot metal', at: 'turnEnd', who: 'self', if: '{HELD_METAL} > 0', effect: { hp: '-1d3' }, text: 'the red-hot metal in its hands burns it' }] },
  stormShield: { name: 'Storm shield', turns: 3, mods: { initiative: '2' }, text: 'crackling with lightning: melee attackers take 1d6 shock, +2 initiative, 3 turns',
    on: [{ name: 'Storm shield', at: 'hit', who: 'self', only: ['melee'], effect: { hurt: '1d6' }, text: 'lightning lashes the attacker' }] },
  lightningWhip: { name: 'Lightning whip', turns: 3, text: 'holds a whip of pure lightning for 3 turns: 2d6 shock, reach 2, each hit stuns (rolled with half its Shock Magic and half its Blades)',
    attacks: [{ name: 'Whip of lightning', skill: 'round({SKILL} / 2 + {SKILL_BLADES} / 2)', damage: '2d6', type: 'shock', reach: 2, hands: 2, conditions: ['Stunned'] }] },
  protected: { name: 'Protected', turns: 2, mods: { attacked: '-15' }, damageTaken: [{ match: 'necrotic', mult: 0.5 }], text: 'warded: -15 to attacks against it and half damage from necrotic, 2 turns' },
  wrecked: { name: 'Armor wrecked', turns: 0, mods: { defense: '-10', dr: '-2' }, text: 'armor torn open: -10 Defense for the rest of the fight' },
  craving: { name: 'Craving blood', turns: 0, fixed: true, until: 'dead', text: 'must bite the bleeding one (itself too) until it stops bleeding or dies' },
  discarded: { name: 'Discarded power', turns: 1, mods: { actions_primary: '2', cast_time: '-9' }, uses: 2, countOnly: ['spell'], text: 'power from a limb given up: two spells cast at once this turn' },
  silverOiled: { name: 'Silvered weapon', turns: 3, weapon: { only: ['physical'], deals: [{ dice: '1d4', type: 'arcane' }] },
    text: 'silver oil on the weapon in hand: its hits do +1d4 arcane (it harms the Immaterial), 3 turns' },
};
const MAGIC = ['Storm shield', 'Lightning whip', 'Protected', 'Ignited weapon', 'Heated metal', 'Wraith form', 'Prayer', 'Granted success', 'Charmed animal', 'Crow form', 'Bear form', 'Shade form', 'Guard Broken', 'Hasted', 'Slowed', 'Blessed', 'Cursed', 'Shielded', 'Armored', 'Invisible', 'Frightened', 'Charmed', 'Taunted', 'Asleep', 'Paralyzed', 'Confused', 'Silenced', 'In darkness', 'Inspired'];
const HARMFUL = ['Rotting flesh', 'Frozen', 'Impaled', 'Heated metal', 'Armor wrecked', 'Shield hooked', 'Distracted', 'Guard Broken', 'Bleeding*', 'Burning', 'Chilled', 'Poisoned', 'Rotting', 'Smitten', 'Slowed', 'Cursed', 'Frightened', 'Charmed', 'Taunted', 'Asleep', 'Paralyzed', 'Confused', 'Blinded', 'Dazzled', 'Stunned', 'Silenced', 'Rooted', 'Grappled', 'Fumbled', 'Woken', 'In darkness'];

/** The Core rules' damage types (each a damage-type effect: damage-cut, damage-cold…). */
const DAMAGE_TYPES = ['cut', 'pierce', 'blunt', 'fire', 'cold', 'shock', 'poison', 'arcane', 'necrotic', 'holy'];
/** The physical ones: their hits have the keyword "physical" (what an immaterial foe ignores). */
const PHYSICAL = ['cut', 'pierce', 'blunt'];

/** The core effects: shipped in the effects library (added once; edit or delete them like your own). */
export const CORE_EFFECTS = [
  // ── reactions ──
  // a shield's block: uses a round and Fatigue each are its params (a buckler: block 2 1; a tower shield: block 4 2)
  { name: 'block', params: ['uses', 'fatigue'], defaults: { uses: '3', fatigue: '2' }, ui: { fields: { uses: 'number', fatigue: 'number' } },
    text: 'shield: block a melee or ranged hit with a Shield roll (untrained: Vigor), only while the shield is in hand (reaction, {fatigue} Fatigue, {uses} a round)',
    on: [{ name: 'Block', at: 'hit', who: 'self', only: ['melee', 'ranged'], if: NOT_CRIT, reaction: true, held: true, pay: { Fatigue: '{fatigue}' }, perTurn: '{uses}', roll: { stat: 'Shield', fallback: 'Vigor' }, effect: { cancel: true }, text: 'blocks with the shield' }] },
  // parry: the melee weapon skills grant it (Blades, Axes and Maces, Polearms); only with a melee weapon in hand
  { name: 'parry', text: 'parry a melee hit with a roll of the melee weapon in hand (reaction, 1 Fatigue, once a round)',
    on: [{ name: 'Parry', at: 'hit', who: 'self', only: ['melee'], if: NOT_CRIT, reaction: true, pay: { Fatigue: '1' }, perTurn: 1, roll: { stat: 'weapon' }, effect: { cancel: true }, text: 'parries' }] },
  // dodge: the Athletics skill grants it
  { name: 'dodge', text: 'dodge a hit with an Athletics roll (reaction, 1 Fatigue, once a round)',
    on: [{ name: 'Dodge', at: 'hit', who: 'self', if: NOT_CRIT, reaction: true, pay: { Fatigue: '1' }, perTurn: 1, roll: { stat: 'Athletics', fallback: 'Vigor' }, effect: { cancel: true }, text: 'dodges' }] },
  // counter-spell: a spell cast in reply, so it needs an action the caster left unused on its own turn (and spends it)
  { name: 'counter-spell', text: "cancel an enemy's spell with this spell's own roll (reaction: an action left unused from its own turn, 3 Fatigue, once a round)",
    on: [{ name: 'Counter-spell', at: 'cast', who: 'enemy', only: ['spell'], reaction: true, cost: 'minor', pay: { Fatigue: '3' }, perTurn: 1, roll: { stat: 'row' }, effect: { cancel: true }, text: 'counters the spell' }] },
  // ── actions (traits, items: always on) ──
  { name: 'extra-primary', text: 'an additional primary action each turn', mods: { actions_primary: '1' } },
  { name: 'minor-to-primary', text: 'its minor action is a primary action', mods: { actions_minor: '-1', actions_primary: '1' } },
  { name: 'extra-minor', text: 'an additional minor action each turn', mods: { actions_minor: '1' } },
  // a raid boss (the non-earnable Legendary trait): it acts like several creatures
  { name: 'legendary', params: ['n'], defaults: { n: '1' }, ui: { fields: { n: 'number' } }, text: '{n} more primary actions each turn (a legendary beast: a raid boss)', mods: { actions_primary: '{N}' } },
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
  // the one hit rolls the weapon in its hand (no weapon skill: Vigor) to keep hold of it; Iron Grip (no-condition Disarmed) always keeps it
  { name: 'disarm', text: 'the one hit drops the weapon in its primary hand, unless it makes a roll with that weapon (untrained: Vigor)',
    disarm: { stat: 'weapon', fallback: 'Vigor', immune: 'Disarmed' } },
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
  { name: 'see-invisible', text: 'the one it is used on sees the invisible for 3 turns (it can defend against them)', condition: 'Sees invisible', conditions: [C.seesInvisible] },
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
  { name: 'summon', params: ['what', 'count', 'turns'], defaults: { count: '1', turns: '0' }, ui: { fields: { what: 'text', count: 'number', turns: 'number' } }, text: 'brings in {count} {what} (from the Bestiary) on the user\'s side, for {turns} rounds (0: until the fight ends or its own temporary runs out); it rolls at least the level the spell is cast at (Primal Magic 80: its skills 80); sustained: it vanishes when the summoner dies',
    on: [{ name: 'Summon', at: 'cast', who: 'self', effect: { summon: { name: '{what}', count: '{COUNT}', turns: '{TURNS}', sustain: true, skills: '{LEVEL}' } } }] },
  // a sustained ability: what it leaves (a zone, a placed creature, its conditions) lasts only while its user lives
  { name: 'sustained', text: 'kept up by its user: the zone, creature or conditions it leaves end when its user dies', sustain: true },
  { name: 'temporary', params: ['turns', 'end'], defaults: { turns: '3', end: 'vanish' }, ui: { fields: { turns: 'number', end: 'text' } }, text: 'exists for {turns} rounds, then is gone ({end}: vanish = desummoned, die = dies)', temporary: '{TURNS}', temporaryEnd: '{end}' },
  // raising the dead: the one it is used on must be a corpse that can still be raised; what rises depends on its state
  { name: 'animate-corpse', params: ['fresh', 'decayed'], defaults: { fresh: 'Zombie', decayed: 'Skeleton' }, ui: { fields: { fresh: 'text', decayed: 'text' } },
    text: 'a corpse rises on the user\'s side until it is killed: a fresh corpse as a {fresh}, a decayed one as a {decayed} (Bestiary creatures); a destroyed corpse can\'t rise, and a corpse rises again once the one it became is killed; what rises rolls at least the level the spell is cast at',
    animate: [{ state: 'fresh', name: '{fresh}' }, { state: 'decayed', name: '{decayed}' }], animateSkills: RAISED_SKILLS },
  { name: 'corpse', params: ['state'], defaults: { state: 'destroyed' }, ui: { fields: { state: 'text' } },
    text: 'the corpse of the one it kills is {state} (destroyed: burned to ash, shattered; it can never be raised)', corpse: '{state}' },
  { name: 'teleport', params: ['yd'], defaults: { yd: '10' }, ui: { fields: { yd: 'number' } }, text: 'the user moves {yd} yards away from its nearest enemy', blink: '{YD}' },
  // ── traits (always on) ──
  { name: 'resist', params: ['type', 'mult'], defaults: { mult: '0.5' }, ui: { fields: { type: 'damageType', mult: 'number' } }, text: 'takes x{mult} from {type}', damageTaken: [{ match: '{type}', mult: '{MULT}' }] },
  { name: 'weak', params: ['type', 'mult'], defaults: { mult: '2' }, ui: { fields: { type: 'damageType', mult: 'number' } }, text: 'takes x{mult} from {type}', damageTaken: [{ match: '{type}', mult: '{MULT}' }] },
  { name: 'immune', params: ['type'], ui: { fields: { type: 'damageType' } }, text: 'nothing {type} affects it (no damage, no effect)', immune: ['{type}'] },
  { name: 'no-condition', params: ['what'], ui: { fields: { what: 'condition' } }, text: 'never gets {what}', immuneConditions: ['{what}'] },
  { name: 'immaterial', text: 'immaterial: physical damage (cut, pierce, blunt) does nothing to it, and it can deal none itself (only magic and other non-physical damage); it passes through solid things (walls)',
    immune: ['physical'], cantDeal: ['physical'], passesSolid: true },
  { name: 'bloodless', text: "can't bleed (no Bleeding, no bleeding severed limb)", immuneConditions: ['Bleeding*', 'Severed limb'] },
  { name: 'berserk', text: 'when anyone else starts bleeding, goes Berserk on them until they are dead',
    on: [{ name: 'Berserk', at: 'condition', who: 'any', only: ['Bleeding*', 'Severed limb'], effect: { condition: 'Berserk', conditionOn: 'self', fixate: 'subject' } }] },
  { name: 'regeneration', params: ['amount'], defaults: { amount: '1' }, ui: { fields: { amount: 'number' } }, text: 'heals {amount} Health at the start of each of its turns',
    on: [{ name: 'Regeneration', at: 'turnStart', who: 'self', if: '{HP} < {HPMAX}', unless: ['Seared', 'Burning'], effect: { hp: '{AMOUNT}' } }] },
  // a troll's fire: damage of {type} (or Burning) stops its regeneration until the end of its next turn
  { name: 'seared-by', params: ['type'], defaults: { type: 'fire' }, ui: { fields: { type: 'damageType' } }, text: '{type} damage (or Burning) stops its regeneration until the end of its next turn',
    conditions: [C.seared], on: [{ name: 'Seared', at: 'damaged', who: 'self', only: ['{type}'], effect: { condition: 'Seared', conditionOn: 'self' }, text: 'is seared: its regeneration stops' }] },
  // a hit-location table of the rules' bodies (Core: beast, for creatures without arms)
  { name: 'body', params: ['what'], defaults: { what: 'beast' }, ui: { fields: { what: 'text' } }, text: 'its hit locations are those of a {what} body (Core beast: head, torso, four legs; no arms)', body: '{what}' },
  { name: 'guardian', text: "enemies can't get past it: their attacks and single-target spells at an ally behind it (farther along the line) go at it instead; allies in front of it are not covered", guards: true },
  { name: 'duelist', params: ['bonus'], defaults: { bonus: '5' }, ui: { fields: { bonus: 'number' } }, text: '+{bonus} Defense while one hand is empty (a one-handed weapon, nothing in the off-hand)',
    while: '{HANDS_USED} <= 1', mods: { defense: '{BONUS}' } },
  // Heavy-feet (a flaw): moving is never the minor action
  // batch 9 traits
  { name: 'field-medic', text: 'one bandage a turn is a free action', only: ['bandage'], actionCost: 'free', actionCostPerTurn: 1 },
  { name: 'madman', text: 'drinking a potion or coating a weapon is a free action', only: ['potion', 'coating'], actionCost: 'free' },
  { name: 'juggler', text: 'throws without holding what it throws (straight from the belt)', readyFree: ['skill-throwing'] },
  { name: 'ninja', text: 'throwing is the minor action', only: ['skill-throwing'], actionCost: 'minor' },
  { name: 'feint', text: "a feint (a roll against the target's Defense): the target can't block, parry or dodge for a turn", noDamage: true, condition: 'Feinted', conditions: [C.feinted] },
  { name: 'standing-wall', text: "enemies can't get past it on the line; elsewhere, an enemy next to it can't move away while it stands", holdsLine: true },
  { name: 'heavy-feet', text: 'moving takes the primary action', only: ['move_toward', 'move_away', 'flee'], actionCost: 'primary' },
  // Bunny lover (a positive trait for the very dim): every melee attack costs 8 Fatigue, and all the damage it deals is doubled
  // (It was so fluffy… takes the cost away: so-fluffy)
  { name: 'bunny-lover', text: 'melee attacks cost 8 Fatigue; all its damage is doubled', only: ['melee'], attackCost: 'if({FX_SO_FLUFFY}, {COST}, 8)',
    on: [{ name: 'Bunny lover', at: 'damage', who: 'other', effect: { mod: '{DAMAGE}' }, text: 'hits twice as hard' }] },
  { name: 'quick-draw', text: 'taking another weapon in hand (Swap held) is a minor action', only: ['ready'], actionCost: 'minor' },
  { name: 'marksman', params: ['amount'], defaults: { amount: '10' }, ui: { fields: { amount: 'number' } }, text: 'aimed attacks: {amount} off the hit location penalty (arm -10, head -30)', mods: { aimed: '{AMOUNT}' } },
  { name: 'focus', params: ['skill'], ui: { fields: { skill: 'text' } }, text: 'abilities rolled with {skill} cost 1 less (never below 1)',
    costSkill: '{skill}', abilityCost: 'max(min({COST}, 1), {COST} - 1)' },
  // Fatigue is what spells and reactions are paid with: getting it back is once a fight, never every turn
  { name: 'second-wind', params: ['amount'], defaults: { amount: '2' }, ui: { fields: { amount: 'number' } }, text: 'once a fight, gets {amount} Fatigue back at the start of its turn (once it has gained at least {amount})',
    on: [{ name: 'Second wind', at: 'turnStart', who: 'self', perFight: 1, if: '{FPUSED} >= {AMOUNT}', effect: { pools: { Fatigue: '{AMOUNT}' } } }] },
  { name: 'reflect', text: 'whoever hurts it takes half that damage back',
    on: [{ name: 'Reflect', at: 'damaged', who: 'self', if: '{INJURY} > 1', effect: { hurt: 'floor({INJURY} / 2)' }, text: 'reflects the blow' }] },
  { name: 'aura', params: ['what', 'yd'], defaults: { what: 'Inspired', yd: '2' }, ui: { fields: { what: 'condition', yd: 'number' } }, text: 'allies within {yd} yards are {what} (Inspired: +5 to all rolls) at the start of its turn',
    conditions: [C.inspired], on: [{ name: 'Aura', at: 'turnStart', who: 'self', effect: { aura: { radius: '{YD}', condition: '{what}', hits: 'allies' } } }] },
  // ── ending conditions: on an ability (First Aid, a healing spell) or an item's ability (bandages). The tourniquet is for spells only ──
  { name: 'first-aid', text: 'stops bleeding (not a severed limb)', ends: ['Bleeding*'] },
  // Let me just put that back… (CORE-RULES-2.md): Field Surgery and Transplant, and the Numbness a transplant leaves
  { name: 'field-surgery', text: '2d6 temporary health, and every bleeding stops (a severed limb\'s too)', ends: ['Bleeding*', 'Severed limb'], condition: 'Stitched', conditions: [C.stitched] },
  { name: 'transplant', text: 'a fresh limb in place of an arm or leg severed this round or the last; the patient is left with Numbness of it (never a second numb arm, or leg)',
    reattach: { within: 1, limbs: [{ group: 'arm', trait: 'Numbness (arm)', unless: 'numb-arm' }, { group: 'leg', trait: 'Numbness (leg)', unless: 'numb-leg' }] } },
  { name: 'numb-arm', text: 'a numb arm (its off hand): -40 to attacks and abilities made with the off hand', only: ['off-hand'], mods: { attack: '-40', skill: '-40' } },
  { name: 'numb-leg', text: 'a numb leg (the sheet takes its 2 yards of Move)' },
  // ── weapons: reloading, and coatings (an oil or a venom, an item ability used on oneself) ──
  // (its param is not named "cost": that is a built-in variable)
  { name: 'reload', params: ['action'], defaults: { action: 'minor' }, ui: { fields: { action: 'text' } },
    text: 'one shot, then it has to be reloaded: reloading costs the {action} action', shots: '1', reload: { cost: '{action}' } },
  { name: 'fast-reload', text: 'reloading costs one action less (crossbow: minor instead of primary, bow: no action)', reloadDown: '1' },
  { name: 'venom-coat', text: 'venom on the weapon in hand: its next hit Poisons (lasts the fight)', condition: 'Envenomed weapon', conditions: [C.envenomed, C.poisoned] },
  { name: 'fire-oil', text: 'burning oil on the weapon in hand: +1d4 fire and Burning on its hits, 3 turns', condition: 'Burning weapon', conditions: [C.fireOiled, C.burning] },
  { name: 'dismember', params: ['weapon', 'factor'], defaults: { weapon: '', factor: '0.5' }, ui: { fields: { weapon: 'skill', factor: 'number' } },
    text: 'a cutting hit with a {weapon} weapon severs a limb at {factor}× the usual injury', severSkill: '{weapon}', severMult: '{FACTOR}', severTypes: ['cut'] },
  { name: 'crow-form', text: 'turns into a crow (the Bird race) for 5 turns: its own traits, abilities and items are gone until it changes back', condition: 'Crow form', conditions: [C.crowForm], ends: ['Bear form', 'Shade form'] },
  { name: 'bear-form', text: 'turns into a bear (the Bear race) for 5 turns: its own traits, abilities and items are gone until it changes back', condition: 'Bear form', conditions: [C.bearForm], ends: ['Crow form', 'Shade form'] },
  // Transform to Shade: a wraith (a stronger ghost that keeps a few spells), not a plain ghost
  { name: 'shade-form', text: 'turns into a wraith (the Wraith race) for 5 turns: its own traits, abilities and items are gone until it changes back', condition: 'Wraith form', conditions: [C.wraithForm], ends: ['Crow form', 'Bear form'] },
  { name: 'silver-oil', text: 'silver oil on the weapon in hand: +1d4 arcane on its hits, 3 turns', condition: 'Silvered weapon', conditions: [C.silverOiled] },
  ...['fire', 'cold', 'shock', 'arcane', 'holy'].map(t => ({ name: `channel-${t}`, text: `${t} channelled into the weapon in hand: +1d6 ${t} on its melee hits, 3 turns`, condition: `Channelled ${t}`, conditions: [C[`channel_${t}`]] })),
  { name: 'holy-oil', text: 'holy oil on the weapon in hand: +1d4 holy on its hits, 3 turns', condition: 'Blessed weapon', conditions: [C.holyOiled] },
  { name: 'tourniquet', text: 'stops the bleeding of one severed limb', ends: ['Severed limb'], endsMax: 1 },
  { name: 'cure', params: ['what'], ui: { fields: { what: 'condition' } }, text: 'ends {what} on the one it is used on', ends: ['{what}'] },
  // ══ audit additions (CORE-RULES-2.md): tags, traits, races, items and abilities ══
  // ── tags: words on an item or a race that rules and other effects read ({WORN_HEAVY}, {HELD_METAL}, {FX_ANIMAL}) ──
  { name: 'armor-weight', params: ['weight'], defaults: { weight: 'light' }, ui: { fields: { weight: 'text' } }, text: '{weight} armor (light, medium, heavy: how much it hinders spells and bites)' },
  { name: 'metal', text: 'made of metal' },
  { name: 'awesome-beast', text: 'an awesome beast (Wrath of the Heavens\' bolts seek it out after metal and made things)' },
  { name: 'unarmed', text: 'counts as an unarmed attack (knuckles: the hands stay free for brawling traits)' },
  { name: 'consumable', text: 'used up when used (a potion, a bomb)' },
  // what kind of consumable it is (tags other effects name in `only`: a field medic's bandage, a madman's potions)
  { name: 'bandage', text: 'a bandage' },
  { name: 'potion', text: 'a potion or draught, drunk' },
  { name: 'coating', text: 'a coating put on a weapon (an oil, a venom)' },
  { name: 'magic', text: 'a magic item' },
  { name: 'animal', text: 'an animal (Charm animal works on it)' },
  { name: 'mental', text: 'works on the mind (resisted by a strong mind)' },
  { name: 'web', text: 'a web (Web-walk: spiders and arachne are immune to it)' },
  // ── friendly fire ──
  { name: 'spare-allies', params: ['what'], defaults: { what: '*' }, ui: { fields: { what: 'text' } }, text: 'its {what} attacks and abilities never harm its own side, itself included (* = all of them)', spareAllies: ['{what}'] },
  // ── traits: martial ──
  { name: 'smith-stun', text: 'a blunt hit that does at least 3/4 of the target\'s Limb Health stuns it',
    on: [{ name: 'Smith stun', at: 'damaged', who: 'other', only: ['blunt'], if: '{INJURY} >= floor({T_A_LIMBHEALTH} * 0.75)', effect: { condition: 'Stunned', conditionOn: 'other' }, text: 'stuns with the blow' }] },
  { name: 'iron-fist', params: ['bonus'], defaults: { bonus: '4' }, ui: { fields: { bonus: 'number' } }, text: '+{bonus} damage unarmed, and it can parry with empty hands (Brawling)',
    only: ['unarmed'], mods: { damage: '{BONUS}' },
    on: [{ name: 'Parry', at: 'hit', who: 'self', only: ['melee'], if: `min(${NOT_CRIT}, {HELD_ARMED} < 1)`, reaction: true, pay: { Fatigue: '1' }, perTurn: 1, roll: { stat: 'Brawling', fallback: 'Vigor' }, effect: { cancel: true }, text: 'parries bare-handed' }] },
  { name: 'pin', text: 'pins the one hit (one at a time, empty hands only): Pinned until it breaks free', condition: 'Pinned', conditions: [C.pinned], noDamage: true,
    on: [{ name: 'Pin needs hands', at: 'declare', who: 'self', only: ['pin'], if: '{HELD_ARMED} > 0', effect: { cancel: true }, text: 'needs empty hands to pin' },
      { name: 'One pin at a time', at: 'cast', who: 'self', only: ['pin'], effect: { endCondition: 'Pinned', endConditionOn: 'others' } }] },
  // a step a trigger makes (effect step) draws no reactions: no opportunity attack on it
  { name: 'step-back', params: ['yd'], defaults: { yd: '2' }, ui: { fields: { yd: 'number' } }, text: 'once a turn, after a ranged attack, steps {yd} yards back (free; it draws no opportunity attack)',
    on: [{ name: 'Step back', at: 'roll', who: 'self', only: ['ranged'], perTurn: 1, effect: { step: { yards: '{YD}', dir: 'away' } }, text: 'steps back' }] },
  // the first each round is free, each after it 1 Fatigue; free again from its own turn ({USES_TURN})
  { name: 'bridge-cover', params: ['weapon'], defaults: { weapon: 'skill-polearms' }, ui: { fields: { weapon: 'text' } }, text: 'an attack with its {weapon} weapon on each enemy that comes into its reach: the first a round free, each after it 1 Fatigue (free again from its own turn)',
    on: [{ name: 'Bridge-cover', at: 'moved', who: 'enemy', only: ['{weapon}'], reaction: true, pay: { Fatigue: 'min({USES_TURN}, 1)' }, if: 'min({DIST} <= {REACH}, {DIST_BEFORE} > {REACH})', effect: { strike: { only: ['{weapon}'] } }, text: 'strikes as it comes into reach' }] },
  // Trigger discipline: once a fight, a shot with a bow or a thrown weapon at an enemy that moves
  { name: 'trigger-discipline', text: 'once a fight, a shot (bow or thrown) at an enemy that moves',
    on: [{ name: 'Trigger discipline', at: 'moved', who: 'enemy', only: ['skill-bows', 'skill-throwing'], reaction: true, perFight: 1, effect: { strike: { only: ['skill-bows', 'skill-throwing'] } }, text: 'shoots as it moves' }] },
  // Fast batter: its opportunity attacks need no asking and have no limit (the rules' own is off for it)
  { name: 'fast-batter', text: 'an opportunity attack on every enemy that steps out of the square in front of it, every time, without asking',
    on: [{ name: 'Opportunity attack', at: 'moved', who: 'enemy', only: ['melee'], reaction: true, ask: false, if: 'min({DIST_BEFORE} <= 1, {DIST} > 1, {HELD_MELEE} > 0)', effect: { strike: { only: ['melee'] } }, text: 'strikes as it leaves' }] },
  // Lenny, NO! (Bunny lover's next step): a melee attack of its that a held item blocks (a shield) destroys that item
  { name: 'lenny-no', text: 'a melee attack of its that a shield (or another held item) blocks destroys that item', wrecks: ['melee'] },
  // It was so fluffy…: its attacks cost no Fatigue (Bunny lover's 8 too); with melee-die 1 on the trait
  { name: 'so-fluffy', text: 'its attacks cost no Fatigue', attackCost: '0' },
  { name: 'shield-bash', text: 'only with a shield in hand', on: [{ name: 'Bash needs a shield', at: 'declare', who: 'self', only: ['shield-bash'], if: '{HELD_BLOCK} < 1', effect: { cancel: true }, text: 'needs a shield in hand' }] },
  { name: 'shield-hold', params: ['bonus'], defaults: { bonus: '10' }, ui: { fields: { bonus: 'number' } }, text: '+{bonus} to resist a hooked shield or a disarm', only: ['hook-shield', 'disarm'], mods: { resist: '{BONUS}' } },
  { name: 'hook-shield', text: "hooks the target's shield aside: it can't block for 2 turns (a weapon roll against its Defense; resisted with Shield)", withWeapon: true, noDamage: true, condition: 'Shield hooked', conditions: [C.shieldHooked] },
  { name: 'disarm-strike', text: 'a disarming strike with the weapon in hand: no damage, the target drops its weapon unless it makes a roll with it', withWeapon: true, noDamage: true,
    disarm: { stat: 'weapon', fallback: 'Vigor', immune: 'Disarmed' } },
  { name: 'no-defense-reactions', text: "can't block, parry or dodge", noReactions: ['block', 'parry', 'dodge'] },
  { name: 'melee-die', params: ['n'], defaults: { n: '1' }, ui: { fields: { n: 'number' } }, text: '+{n} damage die on its melee attacks', only: ['melee'], except: ['spell'], mods: { damage_dice: '{N}' } },
  { name: 'feral', text: 'its natural bites and claws go through armor', only: ['beast-weapon'], armorPierce: '100' },
  { name: 'ambidextrous', text: 'using the off-hand weapon (or its item ability) is a minor action', only: ['off-hand'], actionCost: 'minor' },
  { name: 'quick-hands', text: 'using a consumable is a minor action', only: ['consumable'], actionCost: 'minor' },
  { name: 'aim-bonus', params: ['weapon', 'amount'], defaults: { amount: '5' }, ui: { fields: { weapon: 'text', amount: 'number' } }, text: 'aimed attacks with {weapon} lose {amount} less', only: ['{weapon}'], mods: { aimed: '{AMOUNT}' } },
  // ── traits: magic ──
  { name: 'armored-caster', text: 'armor hinders its spells 10 less (light none, medium -10, heavy -30)' },
  { name: 'summoner', params: ['turns', 'hp'], defaults: { turns: '5', hp: '10' }, ui: { fields: { turns: 'number', hp: 'number' } }, text: 'what it summons stays {turns} rounds longer and has +{hp} Health', summonBonus: { turns: '{TURNS}', hp: '{HP}' } },
  { name: 'strong-mind', params: ['amount'], defaults: { amount: '30' }, ui: { fields: { amount: 'number' } }, text: '+{amount} to resist what works on the mind (distraction, fear, charm, sleep, taunts, confusion)',
    only: ['mental', 'distract', 'fear', 'charm', 'charm-animal', 'taunt', 'sleep', 'confuse'], mods: { resist: '{AMOUNT}' } },
  // ── abilities (on an ability row) ──
  { name: 'minor-action', text: 'takes the minor action', actionCost: 'minor' },
  { name: 'free-action', text: 'takes no action', actionCost: 'free' },
  { name: 'full-action', text: 'takes the primary and the minor action', actionCost: 'primary + minor' },
  { name: 'with-weapon', text: 'a strike with the melee weapon in hand (its skill, damage and reach)', withWeapon: true },
  { name: 'beast-weapon', text: "a natural bite or claw: it can't hurt through medium or heavy armor (Feral: it can)",
    on: [{ name: 'Glances off armor', at: 'damage', who: 'other', only: ['beast-weapon'], if: 'min({T_WORN_MEDIUM} + {T_WORN_HEAVY} > 0, {FX_FERAL} < 1)', effect: { cancel: true }, text: 'glances off the armor' }] },
  { name: 'prayer', text: 'its next holy spell has one more die', condition: 'Prayer', conditions: [C.prayed] },
  { name: 'hide', text: 'hides: -40 to attacks against it until it attacks (an assassin hits for sure from hiding)', condition: 'Hidden', conditions: [C.hidden] },
  { name: 'grant-success', text: 'its next necrotic spell is cast at once (2 uses a fight)', condition: 'Granted success', conditions: [C.granted], perFight: 2 },
  { name: 'command', text: 'an ally gets an extra minor action on its next turn (once a turn)', condition: 'Commanded', conditions: [C.commanded], perTurn: 1 },
  { name: 'distract', text: 'the target loses its next turn (resisted with Acuity)', condition: 'Distracted', conditions: [C.distracted] },
  { name: 'eat-corpse', text: 'eats from a fresh corpse: 2d6 temporary health (the corpse is eaten)', onCorpse: ['fresh'], corpse: 'eaten', selfCondition: ['Fed'], conditions: [C.fed] },
  { name: 'venom-chance', params: ['pct'], defaults: { pct: '25' }, ui: { fields: { pct: 'number' } }, text: '{pct}% chance its hit Poisons', conditions: [C.poisoned],
    on: [{ name: 'Venom', at: 'damaged', who: 'other', only: ['venom-chance'], if: '{INJURY} > 0', effect: { chance: '{PCT}', condition: 'Poisoned', conditionOn: 'other' }, text: 'the bite festers' }] },
  { name: 'charm-animal', text: 'an animal fights for the user for the rest of the fight (resisted with Acuity); the fight ends when only charmed creatures are left against it',
    condition: 'Charmed animal', conditions: [C.charmedAnimal],
    on: [{ name: 'Only animals', at: 'declare', who: 'self', only: ['charm-animal'], if: '{T_FX_ANIMAL} < 1', effect: { cancel: true }, text: 'only works on an animal' }] },
  { name: 'siphon', text: 'the user gets back Fatigue equal to the injury it does (on itself too: Health for Fatigue)', drain: { Fatigue: '{INJURY}' } },
  { name: 'discard-body', text: 'the one it is used on (itself, or one who agrees) gives up an arm or a leg for good, and the user casts two spells at once this turn',
    consent: true, sever: ['arm', 'leg'], selfCondition: ['Discarded power'], conditions: [C.discarded] },
  // {UNSEEN}: the one attacked doesn't see the attacker (a missed Perception roll against Hidden, Invisible with nothing to see it)
  { name: 'assassin', text: 'its attack rolls hit for sure on whoever does not see it (Hidden and not spotted, or Invisible), aimed shots too',
    on: [{ name: 'Assassin', at: 'roll', who: 'self', if: '{UNSEEN} > 0', effect: { sure: true }, text: 'strikes unseen' }] },
  { name: 'fewer-minor', text: 'one minor action less each turn', mods: { actions_minor: '-1' } },
  // ── second batch (CORE-RULES-2.md): traits ──
  { name: 'caretaker', params: ['what', 'hp'], defaults: { what: 'Zombie, Skeleton', hp: '5' }, ui: { fields: { what: 'text', hp: 'number' } },
    text: 'the dead it raises ({what}) have +{hp} Health and +4 damage', conditions: [C.tended], summonBonus: { hp: '{HP}', condition: ['Tended'], only: ['{what}'] } },
  { name: 'necromancer', text: 'raising the dead is cast at once (1 turn less) and takes the minor action', only: ['animate-corpse'], mods: { cast_time: '-1' }, actionCost: 'minor' },
  { name: 'deathless', text: "nothing kills it outright: it can't be frozen solid, shattered, rotted away or otherwise slain in one stroke", immuneConditions: ['Frozen', 'Rotting flesh', 'Life ended'] },
  // rise-again (Deathless, the War God Incarnate): once a fight, when it dies the war god gives it its life back: alive
  // at full Health, every condition gone, its wounds closed (crippled limbs whole, mend); a lost limb stays lost (no
  // regrow). A revival: a body burned to a crisp (destroyed) or beyond return (no head) stays dead
  { name: 'rise-again', text: 'once a fight, when it dies it rises again at full Health: every condition gone, its wounds closed, a lost limb stays lost',
    on: [{ name: 'Deathless', at: 'down', who: 'self', perFight: 1, if: '{DEAD} > 0', effect: { clearConditions: true, rise: '{HPMAX}', mend: true, revive: true }, text: 'rises from death' }] },
  { name: 'undead', text: 'one of the undead (what turns the dead reads); a death spell has no life to end in it', immuneConditions: ['Life ended'] },
  { name: 'construct', text: 'a construct: made, not born (not a living being); a death spell has no life to end in it', immuneConditions: ['Life ended'] },
  // the Celestial race: no necrotic death spell kills it (a direct counter to All Life Must End and Rotting Flesh)
  { name: 'death-ward', text: 'no necrotic death spell kills it (life ended, rotting flesh)', immuneConditions: ['Life ended', 'Rotting flesh'] },
  // ── second batch: spells ──
  { name: 'meteors', params: ['count', 'miss'], defaults: { count: '2d6', miss: '20' }, ui: { fields: { count: 'dice', miss: 'number' } },
    text: '{count} meteors, each with {miss}% to miss; where one misses, the ground burns for a round', volley: { count: '{count}', miss: '{MISS}', ground: { radius: '1', turns: '1', condition: ['Burning'] } }, conditions: [C.burning] },
  { name: 'ignite', text: "on an ally: its weapon burns for 3 turns (+1d3 fire and Burning on hits); on an enemy: the metal it holds is red-hot (1d3 a turn while it holds it, 3 turns)",
    conditions: [C.ignited, C.heatedMetal],
    on: [{ name: 'Ignite', at: 'cast', who: 'self', only: ['ignite'], effect: [{ if: '{SAME_SIDE} > 0', condition: 'Ignited weapon', conditionOn: 'other' }, { if: '{SAME_SIDE} < 1', condition: 'Heated metal', conditionOn: 'other' }] }] },
  { name: 'explode', params: ['corpse'], defaults: { corpse: 'mist' }, ui: { fields: { corpse: 'text' } }, text: 'the user dies when it goes off, leaving nothing ({corpse}): it can never be raised', selfDestruct: '{corpse}' },
  { name: 'freeze', text: 'freezes the one it is used on solid', condition: 'Frozen', conditions: [C.frozen] },
  { name: 'impale', params: ['pct', 'pierce'], defaults: { pct: '60', pierce: '10' }, ui: { fields: { pct: 'number', pierce: 'number' } },
    text: '{pct}% of its hits impale: {pierce} of the armor doesn\'t count and the one hit is Impaled (Break free: its primary action)', conditions: [C.impaled],
    on: [{ name: 'Impale', at: 'damage', who: 'other', only: ['impale'], effect: { chance: '{PCT}', pierce: '{PIERCE}', condition: 'Impaled', conditionOn: 'other' }, text: 'impales' }] },
  // Silver-tongued: a bonus on the rolls, not the skill (it counts in no requirement and goes past the skill's cap)
  { name: 'silver-tongue', text: '+15 to its Persuasion and Deception rolls (not to the skills)', mods: { skill: '15' }, skills: ['persuasion', 'deception'] },
  { name: 'storm-shield', text: 'melee attackers take 1d6 shock, +2 initiative, 3 turns', condition: 'Storm shield', conditions: [C.stormShield] },
  { name: 'lightning-whip', text: 'a whip of pure lightning in both hands for 3 turns (cast with empty hands): 2d6 shock, reach 2, every hit stuns (half Shock Magic, half Blades)', condition: 'Lightning whip', conditions: [C.lightningWhip],
    on: [{ name: 'Whip needs hands', at: 'declare', who: 'self', only: ['lightning-whip'], if: '{HELD_ARMED} > 0', effect: { cancel: true }, text: 'needs empty hands to call the lightning whip' }] },
  { name: 'wreck-armor', text: 'tears armor open: -10 Defense on the one hit for the rest of the fight', condition: 'Armor wrecked', conditions: [C.wrecked] },
  { name: 'consecrate', params: ['heal'], defaults: { heal: '1d6' }, ui: { fields: { heal: 'dice' } }, text: 'its own side inside is healed {heal} instead of hurt; the undead it hurts are Frightened', allyHeal: '{heal}',
    conditions: [C.frightened], on: [{ name: 'Consecrated', at: 'damaged', who: 'other', only: ['consecrate'], if: '{T_FX_UNDEAD} > 0', effect: { condition: 'Frightened', conditionOn: 'other' }, text: 'the undead flee the holy ground' }] },
  { name: 'protection', text: '-15 to attacks against the one it is used on and half damage from necrotic, 2 turns', condition: 'Protected', conditions: [C.protected] },
  { name: 'wave', text: 'travels from the user toward its target and hits the first one not on its side in the way', firstInPath: true },
  // ── traits: flaws ──
  { name: 'gourmet', text: 'when anyone starts bleeding (itself too), it must bite them (Craving blood)', conditions: [C.craving],
    on: [{ name: 'Craving', at: 'condition', who: 'any', only: ['Bleeding*'], effect: { condition: 'Craving blood', conditionOn: 'self', fixate: 'subject' }, text: 'smells blood' }] },
  { name: 'luck', params: ['amount'], defaults: { amount: '20' }, ui: { fields: { amount: 'number' } }, text: '+{amount} to every roll', mods: rolls('{AMOUNT}') },
  { name: 'necrotic-blood', text: 'necrotic damage heals it, and healing hurts it', damageTaken: [{ match: 'necrotic', mult: '-1' }], healTaken: [{ match: '*', mult: '-1' }] },
  { name: 'claustrophobic', text: '-10 to every roll inside', while: '{TERRAIN_INSIDE} > 0', mods: rolls('-10') },
  { name: 'jinxed', text: 'a critical failure on 96-100 instead of 100, its own rolls and every roll made against it',
    on: [{ name: 'Jinxed', at: 'roll', who: 'self', if: 'min({ROLL} >= 96, {ROLL} < 100)', effect: { crit: 'failure', condition: 'Fumbled', conditionOn: 'self' }, text: 'jinxed' },
      { name: 'Jinxed', at: 'roll', who: 'other', if: 'min({ROLL} >= 96, {ROLL} < 100)', effect: { crit: 'failure', condition: 'Fumbled', conditionOn: 'other' }, text: 'the jinx strikes back' }] },
  { name: 'honourbound', text: 'no critical hits, no poison, no ambush', noCrit: true, blocks: ['poison', 'venom-coat', 'venom-chance'], noAmbush: true },
  { name: 'blood-magic', text: 'its spells cost Health instead of Fatigue', only: ['spell'], costResource: 'HP' },
  { name: 'magic-anomaly', params: ['pct'], defaults: { pct: '50' }, ui: { fields: { pct: 'number' } }, text: '{pct}% of its spells backfire (a harmful one hits it, a heal hurts)', only: ['spell'], backfire: '{PCT}' },
  { name: 'metal-allergy', text: 'worn metal hurts it 1d6 a turn, and a metal weapon does 1d6 more to it',
    on: [{ name: 'Metal burns', at: 'turnStart', who: 'self', if: '{WORN_METAL} > 0', effect: { hp: '-1d6' }, text: 'its metal armor burns it' },
      { name: 'Metal burns', at: 'damage', who: 'self', only: ['metal'], effect: { mod: '1d6' }, text: 'the metal burns' }] },
  // what it summons, raises or places never deals damage either (passDown)
  { name: 'pacifist', text: 'never deals damage, nor does anything it summons, raises or places (control and help are fine)', blocks: ['cut', 'pierce', 'blunt', 'fire', 'cold', 'shock', 'poison', 'arcane', 'necrotic', 'holy'], passDown: true },
  { name: 'loner', text: '-20 to every roll while it has allies in the fight (summons not counted)', while: '{ALLIES} > 0', mods: rolls('-20') },
  { name: 'corrupted', text: 'no magic heals it', healTaken: [{ match: 'spell', mult: '0' }, { match: 'magic', mult: '0' }] },
  { name: 'missing', params: ['what'], ui: { fields: { what: 'text' } }, text: 'has no {what}', missing: ['{what}'] },
  { name: 'near-sighted', text: '-20 to ranged attacks', only: ['ranged'], mods: { attack: '-20' } },
  { name: 'one-eyed', text: '-10 to ranged attacks', only: ['ranged'], mods: { attack: '-10' } },
  { name: 'mage-phobic', text: "won't use magic items or magic consumables", blocks: ['magic'] },
  { name: 'no-retreat', text: 'never flees or surrenders: fights until the other side is gone', blocks: ['flee', 'surrender'] },
  // War God's Curse: it only ever moves toward its nearest enemy (of two as near, the one it picks), up to it, never away or past it
  { name: 'must-fight', text: 'moves only toward its nearest enemy (of two as near, either), up to it: never away from it or past it', mustClose: 'War god refuses your desire, you must fight' },
  { name: 'insanity', text: '25% of its turns are lost to madness (a d6 table), and its non-holy spells roll twice (the best counts) and have one more damage die',
    only: ['spell'], except: ['skill-holy-magic'], mods: { dice: '1', damage_dice: '1' },
    on: [{ name: 'Madness', at: 'turnStart', who: 'self', effect: { chance: '25', loseTurn: true, table: { name: 'the madness table', dice: '1d6', rows: {
      1: { strike: { target: 'self' } },
      2: { strike: { target: 'ally' } },
      3: { act: 'flee' },
      4: [{ if: '{HELD_ARMED} > 0', drop: 'self' }, { if: '{HELD_ARMED} < 1', strike: { target: 'self' } }],
      5: { condition: 'Lost to madness', conditionOn: 'self' },
      6: { chance: '1', act: 'surrender' },
    } } } }] },
  // ── third batch (CORE-RULES-2.md): spells and the creatures they bring ──
  { name: 'resurrect', params: ['share'], defaults: { share: '0.25' }, ui: { fields: { share: 'number' } }, text: 'a body that can still be raised (fresh or decayed: not burned, eaten or shattered) lives again with {share} of its Health; if its roll fails, that one is Beyond Return: it can never come back to life',
    onCorpse: ['fresh', 'decayed'], resurrect: '{SHARE}', lastChance: 'Beyond Return' },
  // a failed resurrection (Beyond Return): nothing ever brings it back to life
  { name: 'no-resurrect', text: 'beyond return: nothing brings it back to life', noResurrect: true },
  // a war god incarnate's scars: what is cut off or crippled never heals back
  // undead bones (Skeleton, Lich): losing that location (a head) neither kills nor downs it
  { name: 'survive-sever', params: ['where'], defaults: { where: 'head' }, ui: { fields: { where: 'text' } }, text: 'it fights on without its {where}: cutting it off neither kills nor downs it', surviveSever: ['{where}'] },
  // a war god incarnate's head: cut off, it is dead for good (Beyond Return on its sheet)
  { name: 'final-sever', params: ['where'], defaults: { where: 'head' }, ui: { fields: { where: 'text' } }, text: 'losing its {where} is the end: nothing ever brings it back', finalSever: ['{where}'], finalTrait: 'Beyond Return' },
  { name: 'no-regrow', text: 'its wounds never heal back: a lost or crippled limb stays so (no regrowing)', noRegrow: true },
  // the level 10 signature of a school of magic: one more die on the school's main roll (a damage spell's own element
  // die, one more strike of a volley, one more damage die on what a summon brings in)
  { name: 'signature-school', params: ['skill'], ui: { fields: { skill: 'text' } }, text: '{skill}: +1 die on its spells\' main roll (their own damage die; a volley one more strike; a summon one more damage die)',
    skills: ['{skill}'], mods: { damage_dice: '1' } },
  // needs the open sky: cast inside (terrain), it doesn't happen and nothing is paid
  { name: 'outdoors', text: 'only under the open sky: inside, it can\'t be cast',
    on: [{ name: 'Needs the open sky', at: 'declare', who: 'self', if: '{TERRAIN_OUTSIDE} == 0', effect: { cancel: true }, text: 'it needs the open sky' }] },
  // Wrath of the Heavens: bolts from the sky at random on the whole field, metal first (armor, then weapons), then made things,
  // then awesome beasts, then anyone (the caster too). Unsparing: Controlled Chaos keeps nobody out
  { name: 'heaven-wrath', params: ['count'], defaults: { count: '3d6' }, ui: { fields: { count: 'dice' } }, text: '{count} lightning bolts strike at random anywhere on the field: metal armor first, then metal weapons, then constructs, then awesome beasts, then anyone (the caster too); nothing spares its own side',
    unsparing: true, volley: { count: '{count}', miss: '0', random: true, prefer: ['{WORN_METAL} > 0', '{HELD_METAL} > 0', '{FX_CONSTRUCT} > 0', '{FX_AWESOME_BEAST} + {LATCH_ANCIENT_MAW} > 0'] } },
  { name: 'living-lightning', text: 'turns into a greater lightning elemental (the Greater Lightning Elemental race) for good: it never changes back, and after the fight its sheet is that race',
    condition: 'Living lightning', conditions: [C.livingLightning], ends: ['Crow form', 'Bear form', 'Shade form', 'Wraith form'] },
  { name: 'place', params: ['what', 'turns'], defaults: { turns: '0' }, ui: { fields: { what: 'text', turns: 'number' } }, text: 'puts {what} (a Bestiary creature) on an empty spot for {turns} rounds (0: the whole fight); a spot someone stands on is taken',
    place: { name: '{what}', turns: '{TURNS}' } },
  { name: 'wall', text: "a wall: nobody moves through it (the immaterial do), it takes no turns, and it doesn't keep its side in the fight", wall: true, solid: true, immuneConditions: ['Life ended'] },
  { name: 'solid', text: 'nobody moves through it (the immaterial do)', solid: true },
  // a wall spell's shape: on the line {thick} yard wide; in a space with walls (a grid), {thick} yard thick and {span} yards long
  { name: 'wall-line', params: ['thick', 'span'], defaults: { thick: '1', span: '10' }, ui: { fields: { thick: 'number', span: 'number' } },
    text: 'a wall: {thick} yd wide on the line; elsewhere {thick} yd thick and {span} yd long', wallLine: { thick: '{THICK}', span: '{SPAN}' } },
  { name: 'rotting-flesh', text: 'its flesh rots: in 3 turns it dies and rises as a skeleton for the caster (resisted with Vigor; Cleanse cures it)', condition: 'Rotting flesh', conditions: [C.rottingFlesh] },
  // ground zero (the user's own spot) is no part of it: stepping off it, or pushed off, is stepping in
  { name: 'hellscape', params: ['yd', 'turns', 'dice'], defaults: { yd: '10', turns: '6', dice: '1d6' }, ui: { fields: { yd: 'number', turns: 'number', dice: 'dice' } },
    text: '{yd} yards around its user, both ways, burn for {turns} rounds: its damage now and {dice} at the end of every round to whoever is in it; the user\'s own spot (ground zero) is spared',
    area: { radius: '{YD}', falloff: '1', hits: 'all', center: 'self', inner: '0.5' }, zone: { radius: '{YD}', turns: '{TURNS}', dice: '{dice}', inner: '0.5' } },
  { name: 'burst-others', params: ['yd'], defaults: { yd: '30' }, ui: { fields: { yd: 'number' } }, text: 'lands on everyone within {yd} yards of the user, friend or foe (not the user)', area: { radius: '{YD}', falloff: '1', hits: 'others', center: 'self' } },
  { name: 'unsparing', text: 'spares nobody: Controlled Chaos does not keep its own side out, and its own side resists it like anyone', unsparing: true },
  // batch 14: The Ritual (a hidden trait): one All Life Must End that kills 10 or more living beings sends the signal
  // "the-ritual" (Progression's milestone answers it: the cutscene, the lich). Hidden: never shown, logged or told the AI
  { name: 'the-ritual', hidden: true, text: '', conditions: [C.lichdom],
    on: [{ name: 'The Ritual', at: 'resolved', who: 'self', only: ['end-life'], if: '{KILLS_LIVING} >= 10', perFight: 1, hidden: true, effect: { signal: 'the-ritual' } }] },
  // batch 14: Blessed Virgin's calling (the hidden trial; the trait has no power of its own), The Ritual's sibling: summoning a Celestial patron, the summoner tries to win it
  // over (a Persuasion roll; Guile without the skill); made, the signal "celestial-calling" (Progression: the
  // cutscene, the celestial). Once a fight. Hidden: the clause (a celestial patron) and the roll are never shown, logged or told the AI
  { name: 'celestial-calling', hidden: true, text: '', conditions: [C.ascension],
    on: [{ name: 'Blessed Virgin', at: 'summoned', who: 'self', only: ['Celestial'], perFight: 1, hidden: true, roll: { stat: 'Persuasion', fallback: 'Guile' }, effect: { signal: 'celestial-calling' } }] },
  // War God's Trial (hidden): its holder deals the killing blow to an awesome beast (it is the one the dead one was last
  // hit by; being in the party that kills one is not enough) and sends "war-gods-trial" (Progression: the War God
  // Incarnate). Once a fight. Hidden: the trigger is never shown, logged or told the AI
  { name: 'war-gods-trial', hidden: true, text: '', conditions: [C.incarnation],
    on: [{ name: "War God's Trial", at: 'down', who: 'other', perFight: 1, hidden: true,
      if: 'min({DEAD} > 0, {T_FX_AWESOME_BEAST} + {T_LATCH_ANCIENT_MAW} > 0)', effect: { signal: 'war-gods-trial' } }] },
  // Mail order bride! (hidden): fleeing alone, leaving a party of at least 4 (players or allies, still standing) behind in
  // the fight, sends "express-shipping" (Progression: the Russian Doll)
  { name: 'express-shipping', hidden: true, text: '', conditions: [C.dollhood],
    on: [{ name: 'Mail order bride!', at: 'fled', who: 'self', perFight: 1, hidden: true, if: '{ALLIES_UP} >= 4', effect: { signal: 'express-shipping' } }] },
  // the Russian Doll's Matryoshka: the first time it drops (0 HP: down or dead), once a fight, the silicone shell splits open and a
  // smaller doll pops out at half Health, +10 Defense (Nested), every condition gone
  // the shell lost (Nested) the outer body's wounds go with it: the doll inside is whole
  { name: 'nesting-shell', text: 'once a fight, at 0 HP the outer silicone shell splits open: a smaller doll pops out at half Health, +10 Defense, whole (its lost and crippled limbs back), every condition gone', conditions: [C.nested],
    on: [{ name: 'Matryoshka', at: 'down', who: 'self', perFight: 1, if: '{COND_NESTED} == 0', effect: { clearConditions: true, regrow: true, rise: 'floor({HPMAX} / 2)', condition: 'Nested' }, text: 'its silicone shell splits open: a smaller doll pops out' }] },
  // shedding the shell by choice (Shed Shell): the same as when it splits open, once its shell is still on (not Nested)
  { name: 'shed-shell', text: 'sheds its outer shell: a smaller doll steps out at half Health, +10 Defense, whole (its lost and crippled limbs back), every condition gone; only while it still has its shell', conditions: [C.nested],
    on: [{ name: 'Shed Shell', at: 'cast', who: 'self', if: '{COND_NESTED} == 0', effect: { clearConditions: true, regrow: true, setHp: 'floor({HPMAX} / 2)', condition: 'Nested' }, text: 'it sheds its silicone shell: a smaller doll steps out' }] },
  // the ghoul's path (CORE-RULES-2.md): Endless Hunger (no healing, no temporary health), Devoured (the Maw's nature
  // after The Last Supper: a corpse it eats gives it the corpse's max health, uncapped, kept between fights), and the
  // Maw's tongue and deathless age
  { name: 'no-heal', text: 'no healing reaches it (heals, regeneration, drain: nothing)', noHeal: true },
  { name: 'no-temp-health', text: 'temporary health does nothing for it', noTempHp: true },
  { name: 'last-supper', text: "a corpse it eats gives it the corpse's max health on top of its own, with no cap; that health never wears off (only damage takes it) and is kept after the fight", gorge: true, overfill: true },
  { name: 'pull', params: ['yd'], defaults: { yd: '6' }, ui: { fields: { yd: 'number' } }, text: 'the one hit is pulled up to {yd} yards toward the user, right up to it', push: [{ yards: '{YD}', dir: 'toward' }] },
  { name: 'ancient-maw', params: ['gain', 'lose'], defaults: { gain: '60', lose: '30' }, ui: { fields: { gain: 'number', lose: 'number' } }, text: "an awesome beast once its health reaches {gain}, until it falls to {lose}: nothing kills it outright (frozen solid, shattered, rotted away, life ended)",
    gainWhen: '{HP} >= {GAIN}', while: '{HP} > {LOSE}', immuneConditions: ['Frozen', 'Rotting flesh', 'Life ended'] },
  // the pacifist's path (CORE-RULES-2.md): the hold (Unbroken's, the Golem's nature), the Peacekeeper's hidden trial (a
  // Golem kept pinned, alive), and the Part-golem's club hands
  { name: 'peacekeeper', text: "its hold is gentle and unbreakable: what it pins breaks free only with a Vigor roll at minus half its Brawling", holdFast: { stat: 'Vigor', mod: '-floor({T_SKILL_BRAWLING} / 2)' } },
  // the trial, checked on the hold itself: a Golem it has kept pinned 10 of the Golem's turns sends "golemhood" (Progression:
  // the Golem); the hold broken (the Golem broke free, died, or the pin ended) after 5 turns or more but before 10 sends
  // "part-golem" (the Part-golem for good, the ascension gone), at its turn start or end (one name: once a fight). Under 5
  // nothing happens. Hidden: never shown, logged or told the AI
  { name: 'stone-vow', hidden: true, text: '', conditions: [C.golemhood, C.partGolem],
    on: [{ name: 'Golemhood', at: 'turnStart', who: 'self', perFight: 1, hidden: true, if: 'max({HOLDING_PINNED_GOLEM}, {LOST_PINNED_GOLEM}) >= 10', effect: { signal: 'golemhood' } },
      { name: 'Hold broken', at: 'turnStart', who: 'self', perFight: 1, hidden: true, if: 'min({LOST_PINNED_GOLEM} >= 5, {LOST_PINNED_GOLEM} < 10)', effect: { signal: 'part-golem' } },
      { name: 'Hold broken', at: 'turnEnd', who: 'self', perFight: 1, hidden: true, if: 'min({LOST_PINNED_GOLEM} >= 5, {LOST_PINNED_GOLEM} < 10)', effect: { signal: 'part-golem' } }] },
  { name: 'no-hold', text: "hands like clubs: it can't hold anything (no weapon, shield or item in hand); unarmed it fights on", noHold: true },
  { name: 'non-living', text: 'not a living being (a doll, a made thing); a death spell has no life to end in it', immuneConditions: ['Life ended'] },
  { name: 'free-moves', text: 'moving toward or away is a free action, twice a turn', only: ['move_toward', 'move_away'], actionCost: 'free', actionCostPerTurn: 2 },
  { name: 'end-life', text: 'the life of the one it lands on ends: it dies, and its fresh corpse rises as a zombie for the user (the dead are past it)', condition: 'Life ended', conditions: [C.lifeEnded] },
  { name: 'burst-allies', params: ['yd'], defaults: { yd: '4' }, ui: { fields: { yd: 'number' } }, text: 'lands on its own side within {yd} yards of the user (the user too)', area: { radius: '{YD}', falloff: '1', hits: 'allies', center: 'self' } },
  { name: 'raise-fallen', params: ['yd', 'share'], defaults: { yd: '4', share: '0.25' }, ui: { fields: { yd: 'number', share: 'number' } }, text: 'every fallen ally within {yd} yards whose body can still be raised (fresh or decayed) lives again with {share} of its Health',
    area: { radius: '{YD}', falloff: '1', hits: 'allies', center: 'self', corpses: ['fresh', 'decayed'] }, resurrect: '{SHARE}' },
  { name: 'regrow', text: 'severed and crippled limbs grow back whole (a lost limb is no longer missing)', regrow: true },
  { name: 'once-a-fight', text: 'once a fight', perFight: 1 },
  { name: 'once-a-week', text: 'once a week (no extension keeps time yet: until one does, it counts as once a fight)', perFight: 1 },
  { name: 'once-a-day', text: 'once a day (no extension keeps time yet: until one does, it counts as once a fight)', perFight: 1 },
  { name: 'stop-time', text: 'one more turn right after this one (once a round)', extraTurn: true, perRound: 1 },
  { name: 'heads', params: ['n'], defaults: { n: '3' }, ui: { fields: { n: 'number' } }, text: '{n} heads (the hydra body): one bite each a turn, and it dies only when every head is cut off',
    body: 'hydra', locationCopies: { head: '{N}' }, lifeLocations: 'head', while: '1', mods: { actions_primary: '{LOCS_HEAD} - 1' } },
];
// effects that help whoever they land on: an ability that picks one first aims at an ally (ui.aim)
const ALLY_AIMED = ['heal', 'rest', 'revive', 'cure', 'regeneration', 'resist', 'immune', 'no-condition', 'shield', 'haste', 'armor-buff', 'invisible', 'first-aid', 'temporary'];
for (const e of CORE_EFFECTS) if (ALLY_AIMED.includes(e.name)) e.ui = { fields: {}, uses: [], ...(e.ui || {}), aim: 'ally' };

// the Core rules bring the core effects: they go in this template's effects library (each template has its own)
CORE_RULES.effects = CORE_EFFECTS;

// ── the Core creatures (CORE-RULES-2.md, Core Bestiary): a race plus a level and a build (the character sheet's
// creatureSheet). A race is only a template; the creature is what it made of itself. Built on the level-up budget of
// their level (Progression's Core Threshold XP, counted with the creation exchanges); a boss (boss: true) may go past it.
const creature = (id, name, race, level, description, build, o = {}) => ({ id, name, race, level, description, build, ...o });
const boss = { boss: true };
const MAIL = ['Mail coif', 'Mail hauberk', 'Mail chausses', 'Reinforced boots'];
const PLATE = ['Great helm', 'Plate cuirass', 'Plate vambraces', 'Plate gauntlets', 'Plate greaves', 'Sabatons'];
// an older dragon's breath: the abilities library's Fire Breath of its age, in place of the Dragon race's Fire Breath
const breath = (age) => ({ name: `Fire Breath (${age})`, replaces: 'Fire Breath' });
// a raid boss: n more primary actions each turn (the Legendary trait, its count set here)
const legendary = (n) => ({ name: 'Legendary', effects: `legendary ${n}` });
const heads = (n) => [{ name: 'Many Heads', effects: `heads ${n}`, effect: `A hydra of ${n} heads: one bite per head each turn, and it dies only when every head is cut off.` }];

const CORE_CREATURES = [
  // ── outlaws and soldiers (Human and the other folk) ──
  creature('bandit_thug', 'Bandit Thug', 'Human', 1, 'A roadside robber with a club and a mean streak. Comes in gangs.',
    { attrs: { Vigor: 6 }, skills: { 'Axes and Maces': 25, Brawling: 15, Intimidation: 15 }, items: ['Club', 'Knife', 'Leather jerkin'], held: { primary: 'Club' } }),
  creature('bandit_archer', 'Bandit Archer', 'Human', 2, 'Shoots from the treeline while the thugs close in.',
    { attrs: { Vigor: 6 }, skills: { Bows: 35, Stealth: 20, Blades: 15 }, items: ['Shortbow', { name: 'Arrows', qty: 20 }, 'Knife', 'Leather cap', 'Leather jerkin'], held: { primary: 'Shortbow' } }),
  creature('bandit_cutthroat', 'Bandit Cutthroat', 'Human', 3, 'A knife in the dark: quick, sneaky, and gone before the guards come.',
    { attrs: { Vigor: 7 }, skills: { Blades: 35, Stealth: 50 }, traits: ['Sneakily'], items: [{ name: 'Dagger', qty: 2 }, 'Leather jerkin', 'Leather boots'], held: { primary: 'Dagger', off: 'Dagger' } }),
  creature('bandit_leader', 'Bandit Leader', 'Human', 5, 'Runs the gang by fear and the sword; rallies the others with a roar.',
    { attrs: { Vigor: 7, Guile: 7 }, skills: { Blades: 55, Shield: 40, Intimidation: 40, Persuasion: 20 }, traits: ['Tough', 'Battle Cry'], items: ['Arming sword', 'Round shield', 'Brigandine', 'Kettle helm', 'Leather boots'], held: { primary: 'Arming sword', off: 'Round shield' } }),
  creature('bandit_captain', 'Bandit Captain', 'Human', 7, 'The outlaw lord of the region: a veteran swordsman in stolen mail, with a price on his head.',
    { attrs: { Vigor: 8, Guile: 7 }, skills: { Blades: 70, Shield: 50, Intimidation: 45, Persuasion: 25, Perception: 20 }, traits: ['Tough', 'Duelist', 'Battle Cry'], items: ['Arming sword', 'Heater shield', ...MAIL, 'Minor healing potion'], held: { primary: 'Arming sword', off: 'Heater shield' } }),
  creature('hedge_mage', 'Hedge Mage', 'Human', 4, 'A renegade fire-mage who sells spells to whoever pays.',
    { attrs: { Acuity: 7 }, skills: { 'Fire Magic': 45, Lore: 20, Blades: 10 }, traits: ['Magic Capacity'], abilities: ['Firebolt', 'Kindle'], items: ['Quarterstaff', 'Mage robes'], held: { primary: 'Quarterstaff' } }),
  creature('cultist', 'Cultist', 'Human', 2, 'A robed follower of a dark god: a dagger and a little death magic.',
    { attrs: { Guile: 6 }, skills: { 'Necrotic Magic': 30, Blades: 15 }, traits: ['Magic Capacity'], abilities: ['Grave Touch'], items: ['Dagger', 'Mage robes'], held: { primary: 'Dagger' } }),
  creature('cult_priest', 'Cult Priest', 'Human', 6, 'Leads the dark rites; raises the fallen to fight again.',
    { attrs: { Acuity: 6, Guile: 8 }, skills: { 'Necrotic Magic': 60, Lore: 30, Intimidation: 25 }, traits: ['Magic Capacity', 'Focused Caster (Necrotic)'], abilities: ['Grave Touch', 'Wither', 'Dread', 'Raise Dead'], items: ['Dagger', 'Mage robes'], held: { primary: 'Dagger' } }),
  creature('town_guard', 'Town Guard', 'Human', 2, 'A spear, a shield and a long shift at the gate.',
    { attrs: { Vigor: 6 }, skills: { Polearms: 30, Shield: 20, Perception: 15 }, items: ['Spear', 'Round shield', 'Padded gambeson', 'Kettle helm'], held: { primary: 'Spear', off: 'Round shield' } }),
  creature('knight', 'Knight', 'Human', 6, 'A sworn knight in plate: hard to hurt and harder to move.',
    { attrs: { Vigor: 8 }, skills: { Blades: 60, Shield: 50, Athletics: 25, Persuasion: 15 }, traits: ['Tough', 'Armored Veteran', 'Guardian'], items: ['Arming sword', 'Heater shield', ...PLATE], held: { primary: 'Arming sword', off: 'Heater shield' } }),
  creature('elf_ranger', 'Elf Ranger', 'Elf', 4, 'A forest warden who shoots twice before you see her.',
    { attrs: { Vigor: 6, Acuity: 6 }, skills: { Bows: 50, Stealth: 30, Survival: 25, Perception: 20 }, traits: ['Deadeye'], items: ['Longbow', { name: 'Arrows', qty: 20 }, 'Knife', 'Leather jerkin', 'Leather boots'], held: { primary: 'Longbow' } }),
  creature('dwarf_warrior', 'Dwarf Warrior', 'Dwarf', 4, 'Axe, mail and a grudge.',
    { attrs: { Vigor: 7 }, skills: { 'Axes and Maces': 45, Shield: 30, Athletics: 15 }, traits: ['Tough'], items: ['Battle axe', 'Round shield', 'Mail coif', 'Mail hauberk'], held: { primary: 'Battle axe', off: 'Round shield' } }),
  creature('orc_raider', 'Orc Raider', 'Orc', 2, 'A screaming raider with a hand axe and no fear.',
    { skills: { 'Axes and Maces': 30, Intimidation: 25, Athletics: 10 }, items: ['Hand axe', 'Leather jerkin'], held: { primary: 'Hand axe' } }),
  creature('orc_warchief', 'Orc Warchief', 'Orc', 7, 'Leads the warband from the front with a greataxe; every swing can take a limb.',
    { attrs: { Vigor: 8, Guile: 8 }, skills: { 'Axes and Maces': 70, Intimidation: 55, Athletics: 30 }, traits: ['Tough', 'Battle Cry', 'Hardy'], items: ['Greataxe', 'Brigandine', 'Kettle helm'], held: { primary: 'Greataxe' } }),
  creature('wolfkin_raider', 'Wolfkin Raider', 'Beastkin (Wolf)', 3, 'A beastkin hunter: spear in hand, fangs ready.',
    { attrs: { Vigor: 6 }, skills: { Polearms: 35, Brawling: 30, Survival: 20, Perception: 20 }, items: ['Spear', 'Leather jerkin'], held: { primary: 'Spear' } }),

  // ── goblins ──
  creature('goblin_sneak', 'Goblin Sneak', 'Goblin', 1, 'A small, nasty goblin with a knife and a sling. Never alone.',
    { skills: { Blades: 20, Throwing: 15, Stealth: 20 }, items: ['Knife', 'Sling', { name: 'Sling stones', qty: 20 }], held: { primary: 'Knife' } }),
  creature('goblin_archer', 'Goblin Archer', 'Goblin', 1, 'Shoots from cover and runs when you get close.',
    { skills: { Bows: 25, Stealth: 20 }, items: ['Shortbow', { name: 'Arrows', qty: 15 }, 'Knife'], held: { primary: 'Shortbow' } }),
  creature('goblin_spearman', 'Goblin Spearman', 'Goblin', 2, 'A goblin in scraps of leather, hiding behind a spear.',
    { attrs: { Vigor: 6 }, skills: { Polearms: 30, Shield: 15, Stealth: 15 }, items: ['Spear', 'Buckler', 'Leather cap', 'Leather jerkin'], held: { primary: 'Spear', off: 'Buckler' } }),
  creature('goblin_shaman', 'Goblin Shaman', 'Goblin', 3, 'A bone-rattling witch doctor: poison darts and filthy remedies.',
    { attrs: { Acuity: 7 }, skills: { 'Primal Magic': 40, Lore: 15, Stealth: 15 }, traits: ['Magic Capacity'], abilities: ['Toxic Dart', 'Purge'], items: ['Quarterstaff'], held: { primary: 'Quarterstaff' } }),
  creature('goblin_trapper', 'Goblin Trapper', 'Goblin', 3, 'Nets, caltrops and bolas: it catches you, the others stab you.',
    { attrs: { Vigor: 6 }, skills: { Throwing: 40, Stealth: 35, Survival: 20 }, items: ['Net', 'Bola', 'Caltrops', 'Knife'], held: { primary: 'Net' } }),
  creature('goblin_boss', 'Goblin Boss', 'Goblin', 5, 'The biggest goblin in the warren, and the meanest.',
    { attrs: { Vigor: 8, Guile: 6 }, skills: { 'Axes and Maces': 50, Shield: 35, Intimidation: 35, Stealth: 20 }, traits: ['Tough'], items: ['Mace', 'Round shield', 'Leather cap', 'Brigandine'], held: { primary: 'Mace', off: 'Round shield' } }),
  creature('goblin_king', 'Goblin King', 'Goblin', 8, 'Crowned in scrap and bones; a cunning brute that fights dirty and never fights alone.',
    { attrs: { Vigor: 9, Acuity: 7, Guile: 7 }, skills: { 'Axes and Maces': 70, Shield: 50, Intimidation: 55, Deception: 40, Stealth: 30 }, traits: ['Tough', 'Battle Cry', 'Combat Reflexes'], items: ['Warhammer', 'Heater shield', 'Kettle helm', 'Brigandine', 'Healing potion'], held: { primary: 'Warhammer', off: 'Heater shield' } }),

  // ── beasts ──
  creature('giant_rat', 'Giant Rat', 'Rat', 1, 'A dog-sized sewer rat with a filthy bite.', { skills: { Brawling: 25, Stealth: 25 } }),
  creature('viper', 'Viper', 'Snake', 1, 'A venomous snake in the grass.', { skills: { Brawling: 30, Stealth: 30 } }),
  creature('wild_boar', 'Wild Boar', 'Boar', 2, 'Charges, gores and charges again.', { attrs: { Vigor: 6 }, skills: { Brawling: 35, Survival: 20 } }),
  creature('dire_wolf', 'Dire Wolf', 'Wolf', 3, 'A wolf the size of a pony.', { attrs: { Vigor: 7 }, skills: { Brawling: 40, Survival: 25, Perception: 25 } }),
  creature('alpha_wolf', 'Alpha Wolf', 'Wolf', 5, 'Leads the pack; the others follow its howl.', { attrs: { Vigor: 8, Acuity: 6 }, skills: { Brawling: 55, Survival: 35, Perception: 35, Intimidation: 20 }, traits: ['Tough'] }),
  creature('cave_bear', 'Cave Bear', 'Bear', 5, 'A huge bear that doesn\'t like visitors.', { attrs: { Vigor: 7 }, skills: { Brawling: 55, Survival: 25 }, traits: ['Tough'] }),
  creature('spider_broodmother', 'Spider Broodmother', 'Spider', 6, 'A giant spider queen, bloated with venom; her webs fill the cave.', { attrs: { Vigor: 8 }, skills: { Brawling: 55, Athletics: 50, Stealth: 45 }, traits: ['Tough', 'Thick-skinned'] }),

  // ── monsters ──
  creature('ogre', 'Ogre', 'Ogre', 4, 'A hungry brute with a tree-trunk club.', { skills: { 'Axes and Maces': 40, Brawling: 35, Intimidation: 25 }, traits: ['Tough'], items: ['Club'], held: { primary: 'Club' } }),
  creature('troll', 'Troll', 'Troll', 6, 'It heals as fast as you cut it. Bring fire.', { attrs: { Vigor: 7 }, skills: { Brawling: 60, Intimidation: 40, Perception: 20 }, traits: ['Tough'] }),
  creature('hill_giant', 'Hill Giant', 'Giant', 8, 'As tall as a house; throws boulders and people.', { attrs: { Vigor: 8 }, skills: { Brawling: 65, Throwing: 50, Intimidation: 45 }, traits: ['Tough', 'Thick-skinned', 'Hardy'] }),
  creature('skeleton_warrior', 'Skeleton Warrior', 'Skeleton', 3, 'Old bones in old armor, still holding the line.', { attrs: { Vigor: 6 }, skills: { Blades: 40, Shield: 30 }, items: ['Shortsword', 'Round shield', 'Mail coif', 'Mail hauberk'], held: { primary: 'Shortsword', off: 'Round shield' } }),
  creature('ghoul', 'Ghoul', 'Zombie', 3, 'A hungry corpse that learned to run.', { attrs: { Vigor: 7 }, skills: { Brawling: 45, Stealth: 20 } }),
  creature('ghost', 'Ghost', 'Ghost', 3, 'A restless spirit: cold hands and a wail that freezes the heart.', { attrs: { Guile: 7 }, skills: { Brawling: 30, Intimidation: 40, Stealth: 30 } }),
  creature('wraith', 'Wraith', 'Wraith', 6, 'A shade of pure hate that drains the life from the land.', { attrs: { Guile: 8 }, skills: { Brawling: 45, Intimidation: 50, Stealth: 40, 'Necrotic Magic': 55 } }),
  creature('imp', 'Imp', 'Demon', 2, 'A small fiend that burns and lies.', { attrs: { Vigor: 4 }, skills: { Brawling: 30, Deception: 30, Stealth: 20 } }),
  creature('demon_brute', 'Demon Brute', 'Demon', 6, 'A horned fiend of the pit; its claws set you alight.', { attrs: { Vigor: 8 }, skills: { Brawling: 60, Intimidation: 50, Deception: 20 }, traits: ['Tough', 'Thick-skinned'] }),
  creature('harpy', 'Harpy', 'Harpy', 4, 'Shrieks from above, then dives with her talons.', { skills: { Brawling: 40, Perception: 30, Intimidation: 30, 'Shock Magic': 25 }, abilities: ['Spark'] }),
  creature('lamia', 'Lamia', 'Lamia', 6, 'A snake-woman sorceress: she charms, she coils, she bites.', { attrs: { Acuity: 7 }, skills: { 'Arcane Magic': 50, Persuasion: 45, Deception: 40, Stealth: 30, Brawling: 30 }, abilities: ['Arcane Missile', 'Invisibility'] }),
  creature('pixie', 'Pixie', 'Fairy', 2, 'A mischievous fairy: mushrooms, sleep and laughter.', { skills: { 'Primal Magic': 35, Perception: 15, Stealth: 20 } }),

  // ── arachne: high-level, strong, deep reserves of magic ──
  creature('arachne_weaver', 'Arachne Weaver', 'Arachne', 10, 'A spider-bodied sorceress who weaves webs and spells alike; her reserves of magic run deep.',
    { attrs: { Vigor: 8, Acuity: 10 }, skills: { 'Arcane Magic': 99, 'Primal Magic': 60, Athletics: 45, Stealth: 45, Brawling: 35 }, traits: ['Signature School (Arcane)', 'Tireless', 'Double-spells'], abilities: ['Arcane Missile', 'Arcane Shield', 'Sleep Mist', 'Arcane Wave'] }),
  creature('arachne_sentinel', 'Arachne Sentinel', 'Arachne', 12, 'A temple guard of the spider-folk: halberd, lightning and eight legs that never tire.',
    { attrs: { Vigor: 11, Acuity: 10 }, skills: { Polearms: 80, 'Shock Magic': 80, Athletics: 55, Brawling: 45 }, traits: ['Tough', 'Tireless', 'Armored Caster', 'Combat Reflexes'], abilities: ['Lightning Bolt', 'Storm Shield', 'Haste', 'Chain Lightning'], items: ['Halberd', 'Brigandine', 'Kettle helm'], held: { primary: 'Halberd' } }),
  creature('arachne_matriarch', 'Arachne Matriarch', 'Arachne', 22, 'Boss. Queen of the spider-folk: a vast well of magic, venom and webs. A raid, not a fight.',
    { attrs: { Vigor: 13, Acuity: 17, Guile: 11 }, sec: { Health: 120 }, skills: { 'Arcane Magic': 99, 'Primal Magic': 99, 'Necrotic Magic': 80, Athletics: 70, Stealth: 60, Brawling: 70, Intimidation: 60 },
      traits: [legendary(2), 'Big brain', 'Tireless', 'Double-spells', 'Iron Will', 'Magic Synergy', 'Tough', 'Healthy boy', 'Combat Reflexes'],
      abilities: ['Arcane Missile', 'Arcane Shield', 'Counter-spell', 'Dispel Magic', 'Arcane Storm', 'Teleport', 'Sleep Mist', 'Venom Cloud', 'Paralyzing Toxin', 'Summon Spider', 'Hex', 'Blight'] }, boss),

  // ── hydras (bosses): more heads, more Health as they grow ──
  creature('hydra_youngling', 'Hydra Youngling', 'Hydra', 12, 'Boss. A young hydra of three heads; every head bites. A party of four will bleed for it.',
    { attrs: { Vigor: 12 }, sec: { Health: 60 }, skills: { Brawling: 85, Perception: 45, Intimidation: 35 }, traits: ['Tough', 'Thick-skinned', 'Hardy', 'Relentless'] }, boss),
  creature('hydra_adult', 'Adult Hydra', 'Hydra', 20, 'Boss. A grown hydra of five heads, thick-scaled and regrowing. Bring a raid and fire.',
    { attrs: { Vigor: 14 }, sec: { Health: 30 }, skills: { Brawling: 90, Perception: 60, Intimidation: 55, Survival: 40 }, traits: [...heads(5), 'Tough', 'Thick-skinned', 'Hardy', 'Healthy boy'] }, boss),
  creature('hydra_ancient', 'Ancient Hydra', 'Hydra', 30, 'Boss. A swamp-titan of seven heads; each bite could fell an ox. A raid of eight, and not all come home.',
    { attrs: { Vigor: 20 }, sec: { Health: 22 }, skills: { Brawling: 99, Perception: 75, Intimidation: 80, Survival: 60 }, traits: [...heads(7), 'Tough', 'Thick-skinned', 'Hardy', 'Combat Reflexes'] }, boss),

  // ── dragons (bosses): the race is the template; age is level, Health and a bigger breath ──
  creature('dragon_wyrmling', 'Dragon Wyrmling', 'Dragon', 12, 'Boss. A young dragon the size of a horse. A hard fight for a party of four.',
    { attrs: { Vigor: 8, Acuity: 7, Guile: 7 }, sec: { Health: 50 }, skills: { Brawling: 75, Intimidation: 55, Perception: 50, Lore: 30 }, traits: ['Tough', 'Combat Reflexes'] }, boss),
  creature('dragon_young', 'Young Dragon', 'Dragon', 18, 'Boss. A dragon in its first century: fast, proud and hungry. Too much for four.',
    { attrs: { Vigor: 12, Acuity: 9, Guile: 9 }, sec: { Health: 90 }, skills: { Brawling: 90, Intimidation: 70, Perception: 60, Lore: 45, 'Fire Magic': 60 },
      traits: [legendary(1), 'Tough', 'Combat Reflexes', 'Thick-skinned', 'Magic Capacity'], abilities: ['Firebolt', 'Fireball', breath('Young Dragon')] }, boss),
  creature('dragon_adult', 'Adult Dragon', 'Dragon', 25, 'Boss. A dragon in its prime, lord of a mountain and its hoard. A raid.',
    { attrs: { Vigor: 18, Acuity: 12, Guile: 12 }, sec: { Health: 150 }, skills: { Brawling: 99, Intimidation: 85, Perception: 70, Lore: 65, 'Fire Magic': 80 },
      traits: ['Tough', 'Combat Reflexes', 'Thick-skinned', 'Relentless', 'Iron Will', 'Healthy boy', 'Magic Capacity'], abilities: ['Fire Ward', 'Fireball', 'Inferno', breath('Adult Dragon')] }, boss),
  creature('dragon_ancient', 'Ancient Dragon', 'Dragon', 35, 'Boss. A dragon older than kingdoms: its breath melts castles, its will bends kings. A raid of eight at least, and expect to bury some.',
    { attrs: { Vigor: 24, Acuity: 16, Guile: 16 }, sec: { Health: 200 }, skills: { Brawling: 99, Intimidation: 99, Perception: 90, Lore: 99, 'Fire Magic': 99, Persuasion: 70 },
      traits: ['Tough', 'Combat Reflexes', 'Thick-skinned', 'Relentless', 'Iron Will', 'Healthy boy', 'Big brain', 'Magic Capacity', 'Focused Caster (Fire)', 'Spellwarded'],
      abilities: ['Fire Ward', 'Fireball', 'Inferno', 'Meteors', 'Wall of Fire', breath('Ancient Dragon')] }, boss),
];

/**
 * The Core Bestiary: the creatures the Core spells and effects bring in by name (summon, place, animate-corpse, a
 * condition's `rise`), then the Core creatures above. Each is a card of a race of the character sheet's Core races,
 * with a level and a build (window.NPCBookSheet.creatureSheet; the summoned ones are their bare race). They go in the
 * Core template's Bestiary once. A Patron is no creature here: each contract names its own.
 */
export const CORE_BESTIARY = [
  { id: 'zombie', name: 'Zombie', race: 'Zombie', description: 'A risen corpse: slow, tireless, feels no pain. Raise Dead raises a fresh body as one; All Life Must End makes them of the living.' },
  { id: 'skeleton', name: 'Skeleton', race: 'Skeleton', description: 'Animated bones. Raise Dead raises a decayed body as one; Rotting Flesh brings them in.' },
  { id: 'ice_wall', name: 'Ice Wall', race: 'Ice Wall', description: 'A wall of ice, 1 yard wide: nobody walks through it (the immaterial do), 15 Health. Wall of Ice puts it up.' },
  { id: 'living_tree', name: 'Living Tree', race: 'Living Tree', description: 'A tree come alive, rooted for good: 30 Health, weak to fire; binds with its roots out to 8 yards, slams with its branches twice a turn. Nature\'s Revenge grows it.' },
  { id: 'wolf', name: 'Wolf', race: 'Wolf', description: 'A fast pack hunter. Summon Wolf calls one.' },
  { id: 'giant_spider', name: 'Giant Spider', race: 'Spider', description: 'Venomous and web-spinning. Summon Spider calls one.' },
  { id: 'golem', name: 'Golem', race: 'Golem', description: 'Animated stone: slow, heavy, very hard to hurt. Summon Golem raises one.' },
  { id: 'lightning_elemental', name: 'Lightning Elemental', race: 'Lightning Elemental', description: 'A crackling spirit of the storm. Summon Lightning Elemental calls one.' },
  { id: 'fire_spirit', name: 'Fire Spirit', race: 'Fire Elemental', description: 'A spirit of flame. Summon Fire Spirit calls one.' },
  { id: 'ice_wraith', name: 'Ice Wraith', race: 'Ice Elemental', description: 'A spirit of frost. Summon Ice Wraith calls one.' },
  { id: 'guardian_spirit', name: 'Guardian Spirit', race: 'Celestial', description: 'A holy protector. Summon Guardian Spirit calls one.' },  ...CORE_CREATURES,
];
// the Core rules bring the Core Bestiary: it goes in this template's Bestiary (each template has its own)
CORE_RULES.bestiary = CORE_BESTIARY;

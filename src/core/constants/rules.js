// Core Combat Mode ruleset definition (actions, economy, hit locations, bodies, hooks, reactions).
import { STANDARD_ACTIONS } from '../constants.js';
import { NARRATIVE } from '../narrativeRules.js';
import { RAISED_SKILLS } from './conditions.js';

// Limb Health: the sheet's (Health / 3, changed by traits such as Undead), else worked out the same way (attrDefaults)
const LIMB = '{A_LIMBHEALTH}';
// only cut damage severs, and bites (the bite tag): any other blow cripples at most
const SEVERS = ['cut', 'bite'];
// a piercing critical in the torso: ×2 damage
const TORSO_CRIT = { pierce: 2 };
const arm = (name, extraGroups = []) => ({
  name, roll: '', mod: -20, groups: ['arm', 'arms', 'limb', 'limbs', ...extraGroups], holds: 1,
  cripple: LIMB, track: 'total', sever: `2 * ${LIMB}`, severTypes: SEVERS, severTrack: 'hit', severOnCrit: true,
  onCripple: { drop: true, text: `${name} crippled: drops what it holds` },
  onSever: { condition: ['Severed limb'], text: `${name} severed`, trait: 'Missing Arm' },
});
// a head (decapitation): crippled at Limb Health (then cut damage severs it), or severed in one hit at 2x Limb Health / crit.
// Severing ALL heads on a creature is instant death (K/O).
const head = (mod = -40) => ({
  name: 'head', roll: '', mod, groups: ['head', 'heads', 'face', 'neck'], multOther: 2,
  cripple: LIMB, track: 'total', sever: `2 * ${LIMB}`, severTypes: SEVERS, severTrack: 'hit', severOnCrit: true,
  onCripple: { text: 'head crippled (0 limb health — cut damage severs it)' },
  onSever: { dead: true, text: 'head cut off: decapitated' },
});
const leg = (name) => ({
  name, roll: '', mod: -20, groups: ['leg', 'legs', 'limb', 'limbs'],
  cripple: LIMB, track: 'total', sever: `2 * ${LIMB}`, severTypes: SEVERS, severTrack: 'hit', severOnCrit: true,
  onCripple: { text: `${name} crippled (loses proportional Move)` },
  onSever: { condition: ['Severed limb'], text: `${name} severed (loses proportional Move; all legs severed = 0 Move)`, trait: 'Missing Leg' },
});
const tail = (name) => ({
  name, roll: '', mod: -20, groups: ['tail', 'tails', 'limb', 'limbs'],
  cripple: LIMB, track: 'total', sever: `2 * ${LIMB}`, severTypes: SEVERS, severTrack: 'hit', severOnCrit: true,
  onCripple: { text: `${name} crippled: cannot use its tail action` },
  onSever: { condition: ['Severed limb'], text: `${name} severed: cannot use its tail action` },
});

// a modifier on every roll (attacks, skills, resists, reactions), not on the Defense number (armor, not a roll)
const rolls = (n) => ({ attack: n, skill: n, resist: n, reaction: n });
// block/parry/dodge: d100 ≤ 0.9 × skill × (1 + bonus / 100) + penalty (bonus: the positive modifiers, penalty: the negative ones)
const DEFENSE_CURVE = '0.9 * {SKILL} * (1 + {BONUS} / 100) + {PENALTY}';
// the heaviest armor worn: light -10, medium -20, heavy -40 to spells (no stacking); Armored caster takes 10 less; It is glowing! removes all armor penalties
const ARMOR_SPELL = 'if({FX_IT_IS_GLOWING} > 0, 0, min(0, 10 * {FX_ARMORED_CASTER} - max(40 * min(1, {WORN_HEAVY}), 20 * min(1, {WORN_MEDIUM}), 10 * min(1, {WORN_LIGHT}))))';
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
  // Spell attack curve: d100 <= 2 * (SL + tierOffset): Tier 1 (+10), Tier 2 (-50), Tier 3 (-99)
  spellAttackCurve: { 1: 10, 2: -50, 3: -99 },
  // Debuff spells roll spell-attack first, then resistance d100 <= 50 + 10 * (casterAttr - targetAttr)
  debuffResistFormula: true,
  // Fatigue is shown as what was gained (0 = fresh, the max = spent; past it = over-exerted)
  countUp: ['Fatigue'],
  attrDefaults: { LimbHealth: 'floor({HPMAX} / 3)' },
  minDamage: 0,
  downAtHp: '0',
  deathAtHp: '0',
  // each combatant: 1d6 + its Initiative (Guile), highest first (ties: the player's side first)
  initiative: { mode: 'roll', stat: 'speed', ties: 'side', dice: '1d6' },
  // a hidden ambush: every ambusher rolls Stealth as the fight starts; made, it starts Hidden
  ambushHidden: { roll: { stat: 'Stealth' }, condition: 'Hidden' },
  economy: {
    kinds: [{ name: 'primary', per: 1 }, { name: 'minor', per: 1 }, { name: 'tail', per: 0 }],
    extra: 'primary',
    costs: {
      attack: 'primary', ability: 'primary', item: 'primary', skill: 'primary', maneuver: 'primary', aim: 'primary', wake: 'primary',
      move_toward: 'minor', move_away: 'minor', flee: 'minor', ready: 'primary', reload: 'minor', posture: 'minor',
      none: 'free', surrender: 'free', revert: 'free', break_free: 'primary',
    },
    uses: { minor: ['primary'] },
  },
  // the whole action list (nothing is built in): Weapon, Spell, Move, Flee, Surrender, Ability, Use item, Play, Wake, Swap held, Reload, Cancel transformation
  actions: [
    // abilities apart: Spell (cast: spells only) and Ability (every other kind: a prayer, a power, a natural attack); each
    // is offered only to one that has an ability of its kinds
    ...STANDARD_ACTIONS.map(a => (a.id === 'cast'
      ? { ...a, label: 'Spell', kinds: ['spell'], aliases: ['cast', 'spell', 'concentrate', 'keep casting', 'conjure', 'channel', 'heal', 'bless', 'curse', 'chant', 'blast', 'zap', 'unleash', 'hurl'] }
      : { ...a, aliases: [...a.aliases] })),
    { id: 'ability', label: 'Ability', effect: 'ability', notKinds: ['spell'], notEffects: ['play-music'], aliases: ['ability', 'use ability', 'invoke', 'pray', 'breathe'] },
    { id: 'item', label: 'Use item', effect: 'item', aliases: ['item', 'use item', 'use', 'drink', 'eat', 'read scroll', 'toss'] },
    { id: 'play', label: 'Play', effect: 'ability', notKinds: ['spell'], onlyEffects: ['play-music'], aliases: ['play', 'play music', 'perform', 'strum', 'flute', 'lute'] },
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
      { name: 'torso', roll: '', mod: 0, groups: ['body', 'chest'], critMult: TORSO_CRIT },
      head(),
      arm('primary arm', ['primary', 'right arm']), arm('off arm', ['off', 'off-hand', 'left arm']),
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
        { name: 'torso', roll: '', mod: 0, groups: ['body', 'chest'], critMult: TORSO_CRIT },
        head(),
        leg('left foreleg'), leg('right foreleg'),
        leg('left hind leg'), leg('right hind leg'),
      ],
    },
    // Nekomata: humanoid body plus 2 distinct tails (1 grabbing, 1 smashing); disabling a tail blocks its tail action
    nekomata: {
      random: '',
      default: 'torso',
      armor: 'total',
      uncovered: 'all',
      list: [
        { name: 'torso', roll: '', mod: 0, groups: ['body', 'chest'], critMult: TORSO_CRIT },
        head(),
        arm('primary arm', ['primary', 'right arm']), arm('off arm', ['off', 'off-hand', 'left arm']),
        leg('left leg'), leg('right leg'),
        tail('tail (grab)'), tail('tail (smash)'),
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
        { name: 'torso', roll: '', mod: 0, groups: ['body', 'chest'], critMult: TORSO_CRIT },
        { name: 'head', roll: '', mod: -20, groups: ['head', 'heads', 'neck'], copies: 3, cripple: LIMB, sever: `2 * ${LIMB}`, severTrack: 'total', track: 'total', severOnCrit: true, onCripple: { text: 'a head is crippled (cut damage severs it)' }, onSever: { text: 'a head is cut off' } },
        leg('left leg'), leg('right leg'),
      ],
    },
    // Chimera: lion body (head, torso, four legs) plus a severable living snake tail (independent 3-yd reach attacker)
    chimera: {
      random: '',
      default: 'torso',
      armor: 'total',
      uncovered: 'all',
      list: [
        { name: 'torso', roll: '', mod: 0, groups: ['body', 'chest'], critMult: TORSO_CRIT },
        head(),
        leg('left foreleg'), leg('right foreleg'),
        leg('left hind leg'), leg('right hind leg'),
        tail('snake tail'),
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
    { name: 'Crippled leg', turns: 0, text: "a crippled leg (-5 Move; both legs crippled or severed = 0 Move)" },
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
    list: [{ name: 'Opportunity attack', at: 'moved', who: 'enemy', only: ['melee'], perTurn: 1, if: 'min({DIST_BEFORE} <= {REACH}, {DIST} > {REACH}, {HELD_MELEE} > 0, {FX_FAST_BATTER} < 1)', effect: { strike: { only: ['melee'] } }, text: 'strikes as it leaves' }] },
  actionForms: {
    attack: { fields: ['target', 'weapon'], optional: ['location', 'mod'], labels: { weapon: 'Weapon' } },
    ability: { fields: ['target', 'weapon'], optional: ['location', 'mod'], labels: { weapon: 'Ability' } },
    item: { fields: ['target', 'weapon'], optional: ['location', 'power', 'mod'], labels: { weapon: 'Item' } },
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
  // MONSTERS.md: the Neck's shape is a young boy or a beautiful girl matching the user's sexual preference
  shapedByUser: ['Neck'],
  defaultRangedRange: 30,
  defaultMove: 5,
  defaultHp: 10,
};

// Core combat conditions, damage types, and magic/harmful condition lists.
export const RAISED_SKILLS = 'floor({LEVEL} * 0.8)';

// Conditions the core effects bring with them (an effect's own `conditions`: no rules needed for them)
export const C = {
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
  silverOiled: { name: 'Silvered weapon', turns: 3, weapon: { only: ['physical'], deals: [{ dice: '1d4', type: 'silver' }] },
    text: 'silver oil on the weapon in hand: its hits do +1d4 silver (harms Vampires and the Immaterial), 3 turns' },
  commandedPrimary: { name: "Commander's Order", turns: 1, mods: { actions_primary: '1' }, text: 'an additional primary action on its next turn' },
  killingMonsters: { name: "Monster Hunter's Mark", turns: 2, text: 'next aimed limb strike guarantees severing (vs Awesome Beast: 3x limb damage and half aim penalty)' },
  // ── Vampire & Constantine conditions ──
  vampirism: { name: 'Vampirism', turns: 0, perTurn: { hp: '-2' }, text: 'incurable, non-expiring vampiric poison: 2 damage every turn until death (cannot be cured or dispelled)' },
  batForm: { name: 'Bat form', turns: 5, race: 'Bat', text: 'a vampire bat (the Bat race) for 5 turns: fast flight, ignores battlefield obstacles and ground hazards' },
  monstrousVampireForm: { name: 'Monstrous Vampire', turns: 0, race: 'Vampire (Monstrous)', text: 'monstrous vampire form (Form 2, Lv12-14 stats, sharp claws and deadlier life-draining bite)' },
  transformationHalted: { name: 'Transformation Halted', turns: 0, text: 'cannot transform for the entire battle (blocks all race and shape transformations)' },
  // ── Flight (2D-ready airborne state) ──
  flying: { name: 'Flying', turns: 0, flying: true, passesSolid: true, text: 'airborne: immune to melee attacks and ground hazards, passes over solid obstacles; cannot use melee attacks while flying (ranged, spells, and breath still work)' },
  // ── Slime Devour ──
  devoured: { name: 'Devoured', turns: 3, stuck: true, noActions: true, noDefense: true, resist: { stat: 'Vigor' }, recover: { stat: 'Vigor' }, onExpire: { die: 'destroyed' },
    text: "engulfed inside a slime: can't act, defend, or move; rolls Vigor each turn to break free, or after 3 turns is dissolved (dead, unrecoverable)" },
};
export const MAGIC = ['Storm shield', 'Lightning whip', 'Protected', 'Ignited weapon', 'Heated metal', 'Wraith form', 'Prayer', 'Granted success', 'Charmed animal', 'Crow form', 'Bear form', 'Shade form', 'Bat form', 'Monstrous Vampire', 'Guard Broken', 'Hasted', 'Slowed', 'Blessed', 'Cursed', 'Shielded', 'Armored', 'Invisible', 'Frightened', 'Charmed', 'Taunted', 'Asleep', 'Paralyzed', 'Confused', 'Silenced', 'In darkness', 'Inspired'];
export const HARMFUL = ['Rotting flesh', 'Frozen', 'Impaled', 'Heated metal', 'Armor wrecked', 'Shield hooked', 'Distracted', 'Guard Broken', 'Bleeding*', 'Burning', 'Chilled', 'Poisoned', 'Rotting', 'Smitten', 'Slowed', 'Cursed', 'Frightened', 'Charmed', 'Taunted', 'Asleep', 'Paralyzed', 'Confused', 'Blinded', 'Dazzled', 'Stunned', 'Silenced', 'Rooted', 'Grappled', 'Fumbled', 'Woken', 'In darkness'];

/** The Core rules' damage types (each a damage-type effect: damage-cut, damage-cold, damage-silver…). */
export const DAMAGE_TYPES = ['cut', 'pierce', 'blunt', 'fire', 'cold', 'shock', 'poison', 'arcane', 'necrotic', 'holy', 'silver'];
/** The physical ones: their hits have the keyword "physical" (what an immaterial foe ignores). */
export const PHYSICAL = ['cut', 'pierce', 'blunt'];

// Core combat effects library (reactions, damage, conditions, traits, spells, flaws).
import { C, MAGIC, HARMFUL, DAMAGE_TYPES, PHYSICAL, RAISED_SKILLS } from './conditions.js';

const rolls = (n) => ({ attack: n, skill: n, resist: n, reaction: n });
// a reaction never stops a critical hit (a natural 01, or one its effects made: Not my table!)
const NOT_CRIT = '{CRIT} < 1';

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
  { name: 'cone', params: ['yd', 'angle'], defaults: { yd: '15', angle: '60' }, ui: { fields: { yd: 'number', angle: 'number' } }, text: 'a {yd}-yard cone ({angle}° in 2D) from the user toward the target', area: { shape: 'cone', radius: '{YD}', angle: '{ANGLE}', falloff: '1', hits: 'all' } },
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
  { name: 'immaterial', text: 'immaterial: physical damage (cut, pierce, blunt) does nothing to it, and it can deal none itself (only magic and other non-physical damage); it passes through solid things (walls, Standing-wall) and Guardian',
    immune: ['physical'], cantDeal: ['physical'], passesSolid: true },
  { name: 'bloodless', text: "can't bleed (no Bleeding, no bleeding severed limb)", immuneConditions: ['Bleeding*', 'Severed limb'] },
  { name: 'berserk', text: 'when anyone else starts bleeding, goes Berserk on them until they are dead (unless I...Am...In..Control!)',
    on: [{ name: 'Berserk', at: 'condition', who: 'any', only: ['Bleeding*', 'Severed limb'], if: '{FX_BERSERK_CONTROL} < 1', effect: { condition: 'Berserk', conditionOn: 'self', fixate: 'subject' } }] },
  { name: 'regeneration', params: ['amount'], defaults: { amount: '1' }, ui: { fields: { amount: 'number' } }, text: 'heals {amount} Health at the start of each of its turns',
    on: [{ name: 'Regeneration', at: 'turnStart', who: 'self', if: '{HP} < {HPMAX}', unless: ['Seared', 'Burning'], effect: { hp: '{AMOUNT}' } }] },
  // a troll's fire: damage of {type} (or Burning) stops its regeneration until the end of its next turn
  { name: 'seared-by', params: ['type'], defaults: { type: 'fire' }, ui: { fields: { type: 'damageType' } }, text: '{type} damage (or Burning) stops its regeneration until the end of its next turn',
    conditions: [C.seared], on: [{ name: 'Seared', at: 'damaged', who: 'self', only: ['{type}'], effect: { condition: 'Seared', conditionOn: 'self' }, text: 'is seared: its regeneration stops' }] },
  // a hit-location table of the rules' bodies (Core: beast, for creatures without arms)
  { name: 'body', params: ['what'], defaults: { what: 'beast' }, ui: { fields: { what: 'text' } }, text: 'its hit locations are those of a {what} body (Core beast: head, torso, four legs; no arms)', body: '{what}' },
  { name: 'guardian', text: "enemies can't get past it: their attacks and single-target spells at an ally behind it (on the line, or in the 90° cone behind it in 2D) go at it instead; allies in front of or beside it are not covered", guards: true },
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
  // Thorn-hide (CORE-RULES.md): half the injury a melee or ranged hit does to it goes back to the attacker
  { name: 'reflect', text: 'half the injury a melee or ranged hit does to it goes back to the attacker',
    on: [{ name: 'Reflect', at: 'damaged', who: 'self', only: ['melee', 'ranged'], if: '{INJURY} > 1', effect: { hurt: 'floor({INJURY} / 2)' }, text: 'returns half the damage back' }] },
  { name: 'aura', params: ['what', 'yd'], defaults: { what: 'Inspired', yd: '2' }, ui: { fields: { what: 'condition', yd: 'number' } }, text: 'allies within {yd} yards are {what} (Inspired: +5 to all rolls) at the start of its turn',
    conditions: [C.inspired], on: [{ name: 'Aura', at: 'turnStart', who: 'self', effect: { aura: { radius: '{YD}', condition: '{what}', hits: 'allies' } } }] },
  // ── ending conditions: on an ability (First Aid, a healing spell) or an item's ability (bandages). The tourniquet is for spells only ──
  { name: 'first-aid', text: 'stops bleeding (not a severed limb)', ends: ['Bleeding*'] },
  // Let me just put that back… (CORE-RULES-2.md): Field Surgery and Transplant, and the Numbness a transplant leaves
  { name: 'field-surgery', text: '2d6 temporary health, and every bleeding stops (a severed limb\'s too)', ends: ['Bleeding*', 'Severed limb'], condition: 'Stitched', conditions: [C.stitched] },
  { name: 'transplant', text: 'a fresh limb in place of an arm or leg severed this round or the last; left with Numbness of that limb (each specific limb can only be replaced once)',
    reattach: { within: 1, limbs: [{ group: 'arm', trait: 'Numbness (arm)' }, { group: 'leg', trait: 'Numbness (leg)' }] } },
  { name: 'numb-arm', text: 'a numb arm: -50 to attacks and abilities made with that arm', only: ['off-hand'], mods: { attack: '-50', skill: '-50' } },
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
  { name: 'bite', text: 'a bite (it severs like a cut)' },
  // scrolls and wands: only one with the reader's trait uses them (Booksmart: read-scrolls; You're a wizard Harry!: wield-wands)
  { name: 'scroll', text: 'a scroll: read once, only by one who can read scrolls', needs: ['read-scrolls'] },
  { name: 'wand', text: 'a wand: only one who can wield wands uses it', needs: ['wield-wands'] },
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
  // a step a trigger makes (effect step) draws no reactions: no opportunity attack on it (unlimited per turn)
  { name: 'step-back', params: ['yd'], defaults: { yd: '4' }, ui: { fields: { yd: 'number' } }, text: 'after a ranged attack, steps {yd} yards back (free, unlimited per turn; draws no opportunity attack)',
    on: [{ name: 'Step back', at: 'roll', who: 'self', only: ['ranged'], effect: { step: { yards: '{YD}', dir: 'away' } }, text: 'steps back' }] },
  // Bridge-cover: free, auto-triggering melee strike on any enemy stepping into melee weapon reach
  // Bridge-cover (CORE-RULES.md): the first strike each round is free, each after it 1 Fatigue; free again from its turn
  { name: 'bridge-cover', params: ['weapon'], defaults: { weapon: 'melee' }, ui: { fields: { weapon: 'text' } }, text: 'a reaction strike with the {weapon} weapon in hand on each enemy that comes into its reach: the first each round free, each after it 1 Fatigue',
    on: [{ name: 'Bridge-cover', at: 'moved', who: 'enemy', only: ['{weapon}'], reaction: true, ask: false, pay: { Fatigue: 'min(1, {USES_TURN})' }, if: 'min({DIST_MIN} <= {REACH}, {DIST_BEFORE} > {REACH}, {HELD_MELEE} > 0)', effect: { strike: { only: ['{weapon}'] } }, text: 'automatically strikes as it steps into reach' }] },
  // Trigger discipline: once a fight, a shot with a bow or a thrown weapon at an enemy that moves
  { name: 'trigger-discipline', text: 'once a fight, a shot (bow or thrown) at an enemy that moves',
    on: [{ name: 'Trigger discipline', at: 'moved', who: 'enemy', only: ['skill-bows', 'skill-throwing'], reaction: true, perFight: 1, effect: { strike: { only: ['skill-bows', 'skill-throwing'] } }, text: 'shoots as it moves' }] },
  // Fast batter: its opportunity attacks need no asking and have no limit (the rules' own is off for it)
  { name: 'fast-batter', text: 'an opportunity attack on every enemy that steps out of reach, every time, without asking',
    on: [{ name: 'Opportunity attack', at: 'moved', who: 'enemy', only: ['melee'], reaction: true, ask: false, if: 'min({DIST_BEFORE} <= {REACH}, {DIST} > {REACH}, {HELD_MELEE} > 0)', effect: { strike: { only: ['melee'] } }, text: 'strikes as it leaves' }] },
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
    text: '{count} meteors, each with {miss}% to miss; where one misses, the ground burns for a round', fromAbove: true, volley: { count: '{count}', miss: '{MISS}', ground: { radius: '1', turns: '1', condition: ['Burning'] } }, conditions: [C.burning] },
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
  { name: 'read-scrolls', text: 'can use scrolls' },
  { name: 'wield-wands', text: 'can use wands' },
  // Makes your teeth go gray: a ranged pierce hit on the torso that isn't a critical rolls {n} more dice for one
  { name: 'torso-shot', params: ['n'], defaults: { n: '4' }, ui: { fields: { n: 'number' } }, text: 'a ranged piercing hit on the torso that isn\'t a critical rolls {n}d100 more: a critical success among them makes it a critical hit',
    on: [{ name: 'Torso shot', at: 'roll', who: 'self', only: ['pierce'], if: 'min({SUCCESS}, {RANGED}, {LOC_TORSO})', effect: { critDice: '{n}' }, text: 'aims for the organs' }] },
  // Not my table!: critical successes come {n} sooner (01-02 for 1)
  { name: 'crit-range', params: ['n'], defaults: { n: '1' }, ui: { fields: { n: 'number' } }, text: 'its critical successes come {n} sooner', critRange: '{N}' },
  // Awesome Beast: its limbs are crippled, never severed
  { name: 'no-sever', text: 'its limbs are never severed (crippled, they still become useless)', noSever: true },
  { name: 'jinxed', text: 'a critical failure on 96-100 instead of 100, its own rolls and every roll made against it',
    on: [{ name: 'Jinxed', at: 'roll', who: 'self', if: 'min({ROLL} >= 96, {ROLL} < 100)', effect: { crit: 'failure', condition: 'Fumbled', conditionOn: 'self' }, text: 'jinxed' },
      { name: 'Jinxed', at: 'roll', who: 'other', if: 'min({ROLL} >= 96, {ROLL} < 100)', effect: { crit: 'failure', condition: 'Fumbled', conditionOn: 'other' }, text: 'the jinx strikes back' }] },
  { name: 'honourbound', text: 'no critical hits, no poison, no ambush', noCrit: true, blocks: ['poison', 'venom-coat', 'venom-chance'], noAmbush: true },
  { name: 'blood-magic', text: 'its spells cost Health instead of Fatigue', only: ['spell'], costResource: 'HP' },
  { name: 'magic-anomaly', params: ['pct'], defaults: { pct: '50' }, ui: { fields: { pct: 'number' } }, text: '{pct}% of its spells backfire (a harmful one hits it, a heal hurts)', only: ['spell'], backfire: '{PCT}' },
  { name: 'metal-allergy', text: 'worn metal armor and held metal weapons hurt it 1d6 a turn, and metal weapons hitting it deal +1d6 more',
    on: [{ name: 'Metal burns', at: 'turnStart', who: 'self', if: '{WORN_METAL} + {HELD_METAL} > 0', effect: { hp: '-1d6' }, text: 'the metal burns its skin' },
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
    on: [{ name: 'Madness', at: 'turnStart', who: 'self', if: '{FX_BOOOM} < 1', effect: { chance: '25', loseTurn: true, table: { name: 'the madness table', dice: '1d6', rows: {
      1: { strike: { target: 'self' } },
      2: { strike: { target: 'ally' } },
      3: { act: 'flee' },
      4: [{ if: '{HELD_ARMED} > 0', drop: 'self' }, { if: '{HELD_ARMED} < 1', strike: { target: 'self' } }],
      5: { condition: 'Lost to madness', conditionOn: 'self' },
      6: { chance: '1', act: 'surrender' },
    } } } }] },
  // BOOOM! (Madness Incarnate Lv10): supersedes Insanity's 25% 1d6 madness table with 30% 1d3 (1: random spell on self, 2: random spell on ally, 3: does nothing)
  { name: 'booom', text: "replaces Insanity's madness table with 1d3 at 30% chance (1: cast a random spell on self, 2: cast a random spell on an ally, 3: does nothing); allows switching spells outside of combat",
    on: [{ name: 'BOOOM! Madness', at: 'turnStart', who: 'self', effect: { chance: '30', loseTurn: true, table: { name: 'the BOOOM! madness table', dice: '1d3', rows: {
      1: { castRandomSpell: { target: 'self' } },
      2: { castRandomSpell: { target: 'ally' } },
      3: { condition: 'Lost to madness', conditionOn: 'self' },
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
    fromAbove: true, unsparing: true, volley: { count: '{count}', miss: '0', random: true, prefer: ['{WORN_METAL} > 0', '{HELD_METAL} > 0', '{FX_CONSTRUCT} > 0', '{FX_AWESOME_BEAST} + {LATCH_ANCIENT_MAW} > 0'] } },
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
  { name: 'heads', params: ['n'], defaults: { n: '3' }, ui: { fields: { n: 'number' } }, text: '{n} heads (the hydra body): one bite each a turn, severed heads regrow in 2 turns unless cauterized or frozen, and it dies only when every head is cut off',
    body: 'hydra', locationCopies: { head: '{N}' }, lifeLocations: 'head', while: '1', mods: { actions_primary: '{LOCS_HEAD} - 1' } },
  { name: 'self-sever-head', text: 'bites off its own injured head to start 2-turn regrowth (never its last head), or shatters ice on a frozen head stump', selfSeverHead: true },
  // ── Core overhaul effects: traits, flaws, instruments, races, and Lv10 defining traits ──
  { name: 'hemophiliac', text: 'bleed damage is doubled against it', bleedMult: 2 },
  { name: 'cowardly', text: 'cannot resist fear or charm', noResist: ['Frightened', 'Charmed'] },
  { name: 'missing-eye', text: '-10 to attacks and -10 Defense', mods: { attack: '-10', defense: '-10' } },
  { name: 'instrument', text: 'a musical instrument (lute or flute); while held, grants the Play action for music abilities' },
  { name: 'wild-wild-west', text: 'crossbows are 1-handed with no off-hand damage penalty; reloading while dual-wielding crossbows reloads both', oneHandCrossbow: true, dualCrossbowReload: true },
  { name: 'it-is-glowing', text: 'no armor penalties; can imbue weapon with 2 Channel elements at once', maxChannels: 2 },
  { name: 'berserk-control', text: 'suppresses automatic Berserk compulsion; rage becomes a controlled innate ability' },
  { name: 'berserker-rage', text: 'controlled Berserker Rage (innate, 2 Fatigue): +10 attack and +3 damage without compulsion',
    condition: 'Controlled Rage', conditions: [{ name: 'Controlled Rage', turns: 0, mods: { attack: '10', damage: '3' }, text: '+10 attack and +3 damage (controlled)' }] },
  { name: 'sit-and-listen', text: 'once per battle (held instrument): reduce Fatigue by 5 for everyone within 5 yards (allies only with Quiet....)',
    perFight: 1, area: { radius: '5', falloff: '1', hits: 'all', center: 'self' }, restore: { Fatigue: '5' },
    on: [{ name: 'Needs instrument', at: 'declare', who: 'self', only: ['sit-and-listen'], if: '{HELD_INSTRUMENT} < 1', effect: { cancel: true }, text: 'needs a held instrument to play' }] },
  { name: 'quiet-song', text: 'Sit a while and listen only affects allies', spareAllies: ['sit-and-listen'] },
  { name: 'spin-a-tale', text: 'held instrument: -10 to enemy attacks and defenses within 20 yards for 1 turn (non-stacking)',
    area: { radius: '20', falloff: '1', hits: 'enemies', center: 'self' }, condition: 'Tale Spun',
    conditions: [{ name: 'Tale Spun', turns: 1, mods: { attack: '-10', defense: '-10' }, text: '-10 to attacks and defenses for 1 turn (non-stacking)' }],
    on: [{ name: 'Needs instrument', at: 'declare', who: 'self', only: ['spin-a-tale'], if: '{HELD_INSTRUMENT} < 1', effect: { cancel: true }, text: 'needs a held instrument to play' }] },
  { name: 'magically-charged', text: 'when attacked by a magic spell (counter-spell counts), gains +10 yards Move for 2 turns',
    conditions: [{ name: 'Magically Charged', turns: 2, mods: { move: '10' }, text: '+10 yards Move for 2 turns' }],
    on: [{ name: 'Magically Charged', at: 'hit', who: 'self', only: ['spell', 'counter-spell', 'counter-spell-innate'], effect: { condition: 'Magically Charged', conditionOn: 'self' }, text: 'surges with magical speed (+10 Move)' }] },
  { name: 'power-of-quil', text: 'once per battle (held instrument): takes control of all enemies (Awesome Beasts: stops 1 action as a reaction)',
    perFight: 1, area: { radius: '30', falloff: '1', hits: 'enemies', center: 'self' }, condition: 'Enthralled',
    conditions: [{ name: 'Enthralled', turns: 1, puppet: true, text: 'controlled by the bard for 1 turn' }],
    on: [{ name: 'Needs instrument', at: 'declare', who: 'self', only: ['power-of-quil'], if: '{HELD_INSTRUMENT} < 1', effect: { cancel: true }, text: 'needs a held instrument to play' }] },
  { name: 'counter-spell-innate', text: '5 per battle innate counter-spell (not a spell; no Fatigue cost)',
    on: [{ name: 'Counter-spell (Innate)', at: 'cast', who: 'enemy', only: ['spell'], reaction: true, perFight: 5, effect: { cancel: true }, text: 'counters the spell (innate)' }] },
  { name: 'jump-back', params: ['yd'], defaults: { yd: '4' }, ui: { fields: { yd: 'number' } },
    text: 'reaction (4 Fatigue): jumps back {yd} yards, completely avoiding an incoming blow or hit-spell (cannot react to unseen/hidden)',
    on: [{ name: 'Jump-back', at: 'hit', who: 'self', if: '{UNSEEN} < 1', reaction: true, pay: { Fatigue: '4' }, effect: { cancel: true, step: { yards: '{YD}', dir: 'away' } }, text: 'leaps back 4 yards, avoiding the blow' }] },
  { name: 'tail-grab', text: 'uses Nekomata grabbing tail; disabled if tail (grab) is crippled or severed', tailLimb: 'tail (grab)' },
  { name: 'tail-smash', text: 'uses Nekomata smashing tail; disabled if tail (smash) is crippled or severed', tailLimb: 'tail (smash)' },
  { name: 'tail-only', text: 'a Nekomata tail-only action (uses the dedicated tail action economy)', actionCost: 'tail' },
  { name: 'tail-action', text: '+1 tail-only action per turn (separate from primary/minor actions)', mods: { actions_tail: '1' } },
  { name: 'extra-tail', text: '+1 tail-only action per turn (separate from primary/minor actions)', mods: { actions_tail: '1' } },
  { name: 'clone-target', text: 'clones a target — copying its weapons, traits, and stats while retaining own racial traits', cloneTarget: true },
  { name: 'neck-lure', text: 'Germanic shapeshifting water spirit that adopts an alluring appearance matching its target' },
  { name: 'zombie', text: 'risen undead zombie under necromancer control, retaining original stats and abilities',
    immuneConditions: ['Bleeding*', 'Severed limb', 'Poisoned', 'Frightened', 'Asleep', 'Life ended'] },
  // ── New Tier 10 Archetype effects ──
  { name: 'commander-order', text: 'twice per battle: grants up to 2 allies an additional primary action on their next turn',
    perFight: 2, commanderOrder: true, conditions: [C.commandedPrimary] },
  { name: 'keikaku', text: 'at battle start: dictate starting positions of non-Awesome Beast enemies; against Awesome Beasts, guarantees party Ambush',
    keikaku: true },
  { name: 'killing-monsters', text: '3 charges per battle: next aimed limb strike guarantees severing (vs Awesome Beasts: 3× limb damage and half aim penalty)',
    perFight: 3, condition: "Monster Hunter's Mark", conditions: [C.killingMonsters] },
  { name: 'mad-science', text: 'combine distinct potions, poisons, or bombs into single-use mixed items (3+ effects risk instability explosion on the user)',
    madScience: true },
  { name: 'the-ancients', text: 'scrolls become 2-use and gain +1 extra die to their effect; wands gain 2× usage',
    only: ['scroll'], mods: { damage_dice: '1' }, scrollUsesMult: 2, wandUsesMult: 2 },
  // ── Vampire & Constantine effects ──
  { name: 'vampire-bite', text: 'a vampire bite attack (Constantine is completely immune to it)' },
  { name: 'vampirism-chance', params: ['pct'], defaults: { pct: '25' }, ui: { fields: { pct: 'number' } }, text: '{pct}% chance its bite inflicts incurable, non-expiring Vampirism (2 damage every turn until death)', conditions: [C.vampirism],
    on: [{ name: 'Vampirism', at: 'damaged', who: 'other', only: ['vampirism-chance'], if: '{INJURY} > 0', effect: { chance: '{PCT}', condition: 'Vampirism', conditionOn: 'other' }, text: 'vampiric venom courses through the wound' }] },
  { name: 'bat-form', text: 'transforms into a fast-moving vampire bat for 5 turns (ignores battlefield ground hazards and obstacles)', condition: 'Bat form', conditions: [C.batForm], ends: ['Monstrous Vampire'] },
  { name: 'monstrous-vampire-form', text: 'shifts from human guise into monstrous Vampire Form 2 (Lv12–14 monster stats, sharp claws, deadlier bite)', condition: 'Monstrous Vampire', conditions: [C.monstrousVampireForm], ends: ['Bat form'] },
  { name: 'constantine', text: 'completely immune to Vampire Bite (takes 0 damage and cannot contract Vampirism)',
    damageTaken: [{ match: 'vampire-bite', mult: '0' }], immuneConditions: ['Vampirism'] },
  { name: 'deny-transformation', text: 'reaction (no limits, no Fatigue): triggers when an enemy attempts to transform, cancelling it and halting further transformations for the battle',
    conditions: [C.transformationHalted],
    on: [{ name: 'Deny-transformation', at: 'cast', who: 'enemy', only: ['bat-form', 'monstrous-vampire-form', 'crow-form', 'bear-form', 'shade-form', 'living-lightning', 'clone-target'], reaction: true, effect: { cancel: true, condition: 'Transformation Halted', conditionOn: 'other' }, text: 'denies the transformation' }] },
  { name: 'sunlight-weakness', text: 'dies instantly in direct sunlight (dormant — only active when NPC Book - Travel is installed)' },
  // ── 2D / Flight & Ground Hazards ──
  { name: 'passes-solid', text: 'passes over solid obstacles and ground hazards', passesSolid: true },
  { name: 'flight', text: 'airborne (Flying): immune to melee attacks and ground hazards, passes over solid obstacles; cannot use melee attacks while flying (ranged, spells, and breath still work)', condition: 'Flying', conditions: [C.flying] },
  { name: 'ground', text: 'a ground hazard (flying creatures and those passing over obstacles are immune to it)', ground: true },
  // ── Chimera & Slime effects ──
  { name: 'chimera-snake', text: 'uses Chimera snake tail; disabled if snake tail is crippled or severed', tailLimb: 'snake tail' },
  { name: 'devour', text: 'engulfs the target (resisted with Vigor): Devoured for 3 turns (Vigor check each turn to break free; after 3 turns dissolved — dead, unrecoverable; ends if the slime dies)', condition: 'Devoured', conditions: [C.devoured], sustain: true },
];
// effects that help whoever they land on: an ability that picks one first aims at an ally (ui.aim)
const ALLY_AIMED = ['heal', 'rest', 'revive', 'cure', 'regeneration', 'resist', 'immune', 'no-condition', 'shield', 'haste', 'armor-buff', 'invisible', 'first-aid', 'temporary'];
for (const e of CORE_EFFECTS) if (ALLY_AIMED.includes(e.name)) e.ui = { fields: {}, uses: [], ...(e.ui || {}), aim: 'ally' };

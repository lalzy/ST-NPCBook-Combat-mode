import { NARRATIVE } from './narrativeRules.js';

// This extension's key in SillyTavern's settings, chat metadata and message data (matches the folder name).
export const MODULE = 'NPC_Book_Combat';
// The NPC Book Character Sheet's id (its Roll Dice source id and NPC Book extension id).
export const SHEET_ID = 'NPC_Book_character_sheet';

/** Engine effects an action can map to. Built-in actions use these; rules-pack actions pick one. */
export const EFFECTS = ['attack', 'ability', 'item', 'skill', 'maneuver', 'move_toward', 'move_away', 'aim', 'ready', 'reload', 'flee', 'surrender', 'posture', 'wake', 'revert', 'break_free', 'none'];

/**
 * The standard actions: rule data, not engine data. The built-in templates list them in their `actions`; rules without
 * an `actions` key get these. Every action in a fight
 * comes from the rules' `actions` (plus the posture action when the rules have postures): none is built into the engine.
 * Aliases are matched as word prefixes ("shoot" matches "shoots"), so loose LLM wording still maps.
 *   attack (Weapon): an inventory weapon, in hand · cast (Ability): one of its abilities
 */
export const STANDARD_ACTIONS = [
    { id: 'attack', label: 'Weapon', effect: 'attack', aliases: ['attack', 'strike', 'hit', 'stab', 'slash', 'swing', 'shoot', 'fire at', 'loose', 'lunge', 'thrust', 'smash', 'bash', 'punch', 'kick', 'bite', 'claw', 'throw'] },
    { id: 'cast', label: 'Ability', effect: 'ability', aliases: ['cast', 'ability', 'concentrate', 'keep casting', 'invoke', 'channel', 'conjure', 'heal', 'bless', 'curse', 'pray', 'chant', 'blast', 'zap', 'unleash', 'hurl', 'breathe'] },
    { id: 'move', label: 'Move', effect: 'move_toward', aliases: ['move', 'advance', 'approach', 'close in', 'closer', 'charge', 'rush', 'run at', 'run toward', 'step toward', 'walk toward'] },
    { id: 'flee', label: 'Flee', effect: 'flee', aliases: ['flee', 'run away', 'escape', 'bolt', 'retreat', 'withdraw'] },
    { id: 'surrender', label: 'Surrender', effect: 'surrender', aliases: ['surrender', 'yield', 'give up'] },
];

/** Defense words a reaction may name. The engine maps them to the defender's sheet entries. */

/** Fixed reaction triggers. Order matters for matching loose text: most specific first. */
export const TRIGGERS = [
    { id: 'if_hp_below', aliases: ['if_hp_below', 'hp below', 'hp under', 'hp drops below', 'health below', 'hp <', 'hit points below'] },
    { id: 'if_ally_down', aliases: ['if_ally_down', 'ally down', 'ally falls', 'ally is down', 'ally dies', 'ally goes down', 'friend falls', 'down'] },
    { id: 'if_retreats', aliases: ['if_retreats', 'retreat', 'backs off', 'backs away', 'falls back', 'withdraws', 'steps back'] },
    { id: 'if_approached', aliases: ['if_approached', 'approach', 'closes in', 'comes closer', 'gets close', 'moves closer', 'charges'] },
    // asked to agree to an ability used on it (consent: Discarding the body): action 'agree' or 'refuse'
    { id: 'if_asked_consent', aliases: ['if_asked_consent', 'asked to consent', 'consent', 'asked to agree', 'asked for a sacrifice'] },
    { id: 'if_attacked', aliases: ['if_attacked', 'attacked', 'attacks', 'is attacked', 'strikes', 'swings at', 'defend', 'defense'] },
];
export const TRIGGER_IDS = TRIGGERS.map(t => t.id);

/** Rules pack defaults: generic engine values only. Book-specific data is left for the user to fill in. */
export const DEFAULT_RULES = {
    name: 'Generic (no book data)',
    // [{ id, effect, skill, aliases: [] }]. effect 'maneuver' (action modes: feint, all-out attack, evaluate…) also takes
    //   self: { attack, defense, damage, skill, resist, move: formula, noDefense: bool, uses: n }  on the one who does it
    //   target: { same keys }  on the target · contest: { stat: 'weapon' | name, vs: 'weapon' | 'defense' | name, unarmed: the stat
    //   'weapon' rolls without one }  a quick
    //   contest first ({MARGIN} = how much it won by) · then: 'attack' (attack as part of it) · turns: 0 = until its next turn
    //   starts, n = through n of its own turns (target effects count the doer's turns)
    actions: STANDARD_ACTIONS.map(a => ({ ...a, aliases: [...a.aliases] })),
    aimBonus: 0,
    retreatBonus: 0,          // a number for every defense, or per defense: { "dodge": 3, "parry": 1, "block": 1, "default": 0 }
    critSuccessMax: null,     // optional: a dice total at or below this is a critical success (replaces the game system's; null = use the system's).
                              //   A number, or a formula on {SKILL} (the value rolled with), e.g. "4 + min(2, max(0, {SKILL} - 14))"
    critFailureMin: null,     // optional: a dice total at or above this is a critical failure (null = use the system's); number or {SKILL} formula
    minDamage: 0,
    downAtHp: '0',            // formula: HP at or below this = down (unconscious, out of the fight, can still be healed)
    deathAtHp: '',            // formula: HP at or below this = dead, e.g. '-{HPMAX}' or '-10'. Variables {HPMAX} {HP} {FPMAX} {FP}; '' = no death by HP
    // Rolls tied to low HP (death saves, staying conscious, waking up, surviving a wound). Empty = none.
    // [{ name, applies: 'down'|'up'|'any', below: formula (HP at or below), when: 'turn'|'act'|'hit', every: formula,
    //    stat, mod: formula, dc: formula, successes, failures, onSuccess: 'none'|'wake'|'stable', onFailure: 'none'|'down'|'dead',
    //    critSuccess: ''|'none'|'wake'|'stable', critFailure: n, hitFailures: n, wakeHp: formula }]
    hpRolls: [],
    // Turn order. side: your side, then the other (who starts is picked in the fight setup).
    // stat: highest `stat` first (an attribute, or speed / move). roll: the system's dice + `stat`, rolled once per fight.
    initiative: { mode: 'side', stat: '' },
    // Hit locations: off unless `list` has entries. { random: dice, default: name,
    //   list: [{ name, roll: '9-10', mod, dr, mult: { type: n }, multOther, cap: formula }] }
    //   + armor: 'total' (one DR everywhere) | 'location' (worn items' DR where they cover), uncovered: 'all' | 'none' (items
    //   with no "covers" list), and per location: groups, cripple / sever (formulas), severTypes, holds, track, onCripple / onSever
    hitLocations: { random: '', default: '', list: [], armor: 'total', uncovered: 'all' },
    // Weapons in hand: off when `weapons` is 0. weapons: how many can be held at once (others need "ready", an action);
    // free: words for attacks that are always ready (punch, kick…). Parries need the weapon in hand.
    // unarmedNeedsHand: unarmed attacks only with a free hand (no kicks).
    held: { weapons: 0, free: [], hands: 0, offHand: '', unarmedNeedsHand: false },
    // How many times one weapon (or hand) may attack in a turn. 0 = no limit.
    attacksPerWeapon: 0,
    // Shock: injury gives a penalty to `applies` until the end of the victim's next turn: floor(injury / per), at most `max`. max 0 = off.
    shock: { per: '1', max: 0, applies: ['attack', 'defense', 'skill'] },
    // Casting over several turns (an ability's cast time): hurt while casting → roll `stat` + `mod` ({INJURY} = the hit) or lose it. '' = never broken.
    castBreak: { stat: '', mod: '' },
    // Stun: the defense modifier while stunned, and (optional) a roll at the end of each of its turns to end it
    // ({ stat: '', mod: '' } = it lasts its turns).
    stun: { defense: -2, recover: { stat: '', mod: '' } },
    // Rolls when one hit does a lot of injury (a major wound…): [{ name, minInjury: formula ({INJURY} {HPMAX}…),
    //   locations: [], types: [], stat, mod: formula, onFailure: 'none'|'stun'|'knockdown'|'down'|'dead', turns,
    //   worse: [{ by: n, then }] }]
    injuryRolls: [],
    // Bleeding from wounds: off while minInjury is ''. { minInjury, types: [], every: turns, stat, mod, damage, critDamage, stopMargin }
    bleeding: { minInjury: '', types: [], every: 1, stat: '', mod: '', damage: '1', critDamage: '', stopMargin: '' },
    // Pushes on every hit whose damage type / keywords match: knockback, pulls… [{ match: [], yards: formula, dir, who, roll, onFailure, when }]
    knockback: [],
    // Low FP / overspending: { min: formula (lowest FP that can be spent down to; '' = 0), hpPerFp: HP lost per FP spent
    //   below 0, effects: [{ below: formula, mods: { stat: formula }, status: ''|'down', text }] }
    countUp: [],
    attrDefaults: {},
    fatigue: { min: '', hpPerFp: 0, effects: [], wake: { reach: 1, fp: '', onHit: false, hitCondition: '' } },
    // Rules for abilities whose keywords match (spell, prayer…): cost / castTime formulas, resistCap, maintain
    //   [{ match: [], cost: formula ({COST} {LEVEL}), castTime: formula ({CAST} {LEVEL}), resistCap: formula ({SKILL} {RESIST}),
    //      maintain: { cost, every, resource } }]
    abilityRules: [],
    // Range modifiers: [{ match: [] (attack keywords; [] = every attack at range), table: [{ upTo: yards, mod }], mod: formula ({YARDS}) }]
    rangeMods: [],
    // Aiming: { bonus: formula ({ACC} {TURNS}), maxTurns } ('' = the game system's aim / aimBonus)
    aiming: { bonus: '', maxTurns: 1 },
    // Several shots in one attack (RoF): { bonus: formula ({ROF}), hits: formula ({MARGIN} {ROF} {RECOIL}), dodged: formula ({MARGIN} {RECOIL}) }
    rapidFire: { bonus: '', hits: '', dodged: '' },
    armorDivisors: false,     // damage text "(2)" / armorDivisor fields divide DR
    // Other hit-location tables, picked per creature by a macro's `body` (same shape as hitLocations)
    bodies: {},
    // Situations for a whole fight (weather, mana level, darkness…), switched on in the fight setup or during the fight:
    //   [{ name, text, on: false, mods: { stat: formula }, only: [], blocks: [], cost: formula ({COST}) }]
    situations: [],
    // Long casts: the turns a "skip turns" may move on at most at once (0 = no skipping)
    skipTurnsMax: 0,
    escapeDistance: 50,       // flee succeeds once this far from every opponent
    fleeEndsFight: false,     // true: a combatant getting away ends the fight (ran away)
    defaultRangedRange: 100,
    defaultMove: 5,
    defaultHp: 10,
    missingStat: 10,          // what a stat a combatant's sheet doesn't have counts as (and a roll with no stat set rolls against)
    // The effect definitions a fight uses: filled from the effects library when a fight starts (never stored in a template)
    macros: [],
    // Postures (off while `list` is empty): [{ name, words: [phrases that mean "take this posture"], mods, against: [{ only, mods }] }],
    // moves: [{ from, to, cost: 'free' | 'action' | n | 'turn' | 'never' }] ("*" = any; with moves, a change not listed isn't allowed;
    // with none, every change costs one action), default: the posture fighters start in, knockdown: the one a knockdown puts them in.
    postures: { list: [], moves: [], default: '', knockdown: '' },
    // Action economy (off while `kinds` is empty: one action a turn for attacks, abilities, skills and maneuvers; moving is free):
    // kinds: [{ name, per }] (e.g. main 1, move 1), extra: the kind extra actions are of, costs: { effect: cost } (attack, ability,
    // skill, maneuver, move_toward, move_away, aim, ready, reload, flee, posture…: 'free' | kind | '<n> <kind>' | 'turn' | 'never'),
    // uses: { kind: [other kinds that may pay for it] }.
    armorTracks: [], // damage tracks other than HP that armor protects (none by default)
    countdowns: [], // countdowns every fight starts with (see RULES.md, Countdowns)
    economy: { kinds: [], extra: '', costs: {}, uses: {} },
    // The player's action form (see engine/forms.js): { <action id or effect>: { fields, optional, labels } }. `fields`
    // are always shown; `optional` ones sit behind [+], off until added. Fields: target, weapon, yards, location (aim at),
    // power, mod, posture. Keys left out use the engine's defaults; an action's own `form` wins over this.
    actionForms: {},
    // free-form actions ("I demand it surrender"): intents, situation modifiers, effects, improvised weapons (core/narrativeRules.js)
    narrative: NARRATIVE,
};

export const DEFAULT_SETTINGS = {
    llmStart: true,            // the story LLM starts fights: it is told to write a "combat" JSON block, and the block is read
    autoStartCombat: true,     // a "combat" block (greeting or reply): open the fight setup at once. Off: a notice to click
    systemPrompt: '',          // '' = built-in prompt
    rulesTemplates: { active: 'builtin:core', items: {} }, // { active, items: { [id]: { name, rules } } } rules templates (edited in NPC Book's TTRPG Rules drawer); built-ins are never stored, Core is the default
    bestiaryEnabled: true,     // LLM-marked enemies go to the Bestiary instead of NPC Book's NPC Library
    bestiaryGuess: true,       // no "enemy" flag from the LLM: guess from race / role (goblin, raider, bandit…)
    bestiaryBy: {},            // { [rules template id]: { [id]: enemy card } }: each template has its own Bestiary
    bestiaryLibraryBy: {},     // { [rules template id]: { creatures: [entry], coreSeen: [ids] } }: each template's bestiary library (src/bestiary/library.js)
    sideMemory: {},            // { [character key or name]: 'party'|'ally'|'enemy'|'neutral' } sides you fixed in the fight setup
    effectsBy: {},             // { [rules template id]: { effects: [definition], coreSeen: [names] } }: each template's effects library (src/effects/library.js)
    debug: false,              // show LLM debug panels (request, raw reply, errors, parse) in the combat screen
};

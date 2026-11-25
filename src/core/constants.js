export const MODULE = 'gurps_combat';

/** Engine effects an action can map to. Built-in actions use these; rules-pack actions pick one. */
export const EFFECTS = ['attack', 'ability', 'skill', 'move_toward', 'move_away', 'aim', 'ready', 'flee', 'surrender', 'none'];

/**
 * Generic actions shipped with the extension. Plain words, no book data.
 * Aliases are matched as word prefixes ("shoot" matches "shoots"), so loose LLM wording still maps.
 */
export const BUILTIN_ACTIONS = {
    attack: { effect: 'attack', aliases: ['attack', 'strike', 'hit', 'stab', 'slash', 'swing', 'shoot', 'fire at', 'loose', 'lunge', 'thrust', 'smash', 'bash', 'punch', 'kick', 'bite', 'claw', 'throw', 'blast', 'zap', 'unleash', 'hurl', 'breathe'] },
    cast: { effect: 'ability', aliases: ['cast', 'invoke', 'channel', 'conjure', 'heal', 'bless', 'curse', 'pray', 'chant', 'stun', 'daze', 'disarm', 'empower', 'weaken'] },
    move: { effect: 'move_toward', aliases: ['move', 'advance', 'approach', 'close in', 'closer', 'charge', 'rush', 'run at', 'run toward', 'step toward', 'walk toward'] },
    retreat: { effect: 'move_away', aliases: ['retreat', 'back off', 'back away', 'fall back', 'withdraw', 'step back', 'move away'] },
    aim: { effect: 'aim', aliases: ['aim', 'take aim', 'draw a bead'] },
    ready: { effect: 'ready', aliases: ['ready', 'reload', 'nock', 'draw', 'prepare'] },
    hold: { effect: 'none', aliases: ['hold', 'wait', 'stand ground', 'stands ground', 'do nothing', 'watch'] },
    flee: { effect: 'flee', aliases: ['flee', 'run away', 'escape', 'bolt'] },
    surrender: { effect: 'surrender', aliases: ['surrender', 'yield', 'give up', 'drops its weapon'] },
};

/** Defense words a reaction may name. The engine maps them to the defender's sheet entries. */
export const DEFENSES = ['block', 'parry', 'dodge', 'none'];

/** Fixed reaction triggers. Order matters for matching loose text: most specific first. */
export const TRIGGERS = [
    { id: 'if_hp_below', aliases: ['if_hp_below', 'hp below', 'hp under', 'hp drops below', 'health below', 'hp <', 'hit points below'] },
    { id: 'if_ally_down', aliases: ['if_ally_down', 'ally down', 'ally falls', 'ally is down', 'ally dies', 'ally goes down', 'friend falls', 'down'] },
    { id: 'if_retreats', aliases: ['if_retreats', 'retreat', 'backs off', 'backs away', 'falls back', 'withdraws', 'steps back'] },
    { id: 'if_approached', aliases: ['if_approached', 'approach', 'closes in', 'comes closer', 'gets close', 'moves closer', 'charges'] },
    { id: 'if_attacked', aliases: ['if_attacked', 'attacked', 'attacks', 'is attacked', 'strikes', 'swings at', 'defend', 'defense'] },
];
export const TRIGGER_IDS = TRIGGERS.map(t => t.id);

/** Rules pack defaults: generic engine values only. Book-specific data is left for the user to fill in. */
export const DEFAULT_RULES = {
    name: 'Generic (no book data)',
    actions: [],              // [{ id, effect, skill, aliases: [] }]
    aimBonus: 0,
    retreatBonus: 0,
    critSuccessMax: null,     // optional: a dice total at or below this is a critical success (replaces the game system's; null = use the system's)
    critFailureMin: null,     // optional: a dice total at or above this is a critical failure (null = use the system's)
    minDamage: 0,
    downAtHp: '0',            // formula: HP at or below this = down (unconscious, out of the fight, can still be healed)
    deathAtHp: '',            // formula: HP at or below this = dead, e.g. '-{HPMAX}' or '-10'. Variables {HPMAX} {HP} {FPMAX} {FP}; '' = no death by HP
    escapeDistance: 50,       // flee succeeds once this far from every opponent
    defaultRangedRange: 100,
    defaultMove: 5,
    defaultHp: 10,
};

export const DEFAULT_SETTINGS = {
    detectTag: true,
    injectTagInstruction: true, // the chat LLM writes the start tag when a fight breaks out
    autoStartCombat: true,     // start tag found: open the fight setup at once (enemies in the scene pre-ticked)
    startTag: '[COMBAT START]',
    systemPrompt: '',          // '' = built-in prompt
    rules: DEFAULT_RULES,
    bestiaryEnabled: true,     // LLM-marked enemies go to the Bestiary instead of NPC Book's NPC Library
    bestiaryGuess: true,       // no "enemy" flag from the LLM: guess from race / role (goblin, raider, bandit…)
    bestiary: {},              // { [id]: enemy card } (same shape as an NPC Book card)
    sideMemory: {},            // { [character key or name]: 'party'|'ally'|'enemy'|'neutral' } sides you fixed in the fight setup
    debug: false,              // show LLM debug panels (request, raw reply, errors, parse) in the combat screen
};

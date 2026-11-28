// Test fixture: the old "Generic (default)" Combat rules, removed from the extension (only None ships). Tests use it as a
// full, realistic rules set.
//
//
// What the sheet's Generic rules give a fight:
//   attributes BOD / AGI / MND / SPI (10 = average) and HP, FP, Will, Perception, Speed, Move
//   resources FP and Mana; item charges and ammo (Combat Mode spends both itself)
//   armor that soaks damage, worn on slots (head, shoulders, torso, arms, hands, legs, feet… or "all")
//   damage types cr / cut / imp / pi / fire / cold / shock with the sheet's wound multipliers
// Keys left out here are the engine defaults (DEFAULT_RULES in constants.js).
export const GENERIC_RULES = {
    name: 'Generic (default)',
    minDamage: 0,
    downAtHp: '0',
    deathAtHp: '-{HPMAX}',
    // turn order: highest Speed first (ties: the side picked in the fight setup)
    initiative: { mode: 'stat', stat: 'Speed' },
    // where a hit lands (the sheet's armor slots); armor counts where it is worn, armor without slots or "all" everywhere
    hitLocations: {
        random: '1d10',
        default: 'torso',
        armor: 'location',
        uncovered: 'all',
        list: [
            { name: 'head', roll: '1', mod: -5, groups: ['face', 'neck'] },
            { name: 'shoulders', roll: '2', mod: -3 },
            { name: 'torso', roll: '3-5', mod: 0, groups: ['groin'] },
            { name: 'arms', roll: '6', mod: -2, groups: ['shield arm'] },
            { name: 'hands', roll: '7', mod: -4 },
            { name: 'legs', roll: '8-9', mod: -2 },
            { name: 'feet', roll: '10', mod: -4 },
        ],
    },
    // hurt while casting over several turns: a Will roll, at minus the injury, or the casting is lost
    castBreak: { stat: 'Will', mod: '-{INJURY}' },
    // stunned: -2 to defenses; a Body roll at the end of each of its turns ends it
    stun: { defense: -2, recover: { stat: 'BOD', mod: '' } },
    // one hit of more than half its HP: a Body roll or be stunned for a turn
    injuryRolls: [{ name: 'Major wound', minInjury: 'floor({HPMAX} / 2) + 1', locations: [], types: [], stat: 'BOD', mod: '', onFailure: 'stun', turns: 1, worse: [] }],
    // range penalties for every attack at range
    rangeMods: [{ match: [], table: [{ upTo: 10, mod: 0 }, { upTo: 30, mod: -2 }, { upTo: 100, mod: -4 }, { upTo: 300, mod: -6 }, { upTo: 1000, mod: -8 }], mod: '' }],
    // aiming: +1 per turn spent aiming, up to 3 turns
    aiming: { bonus: '{TURNS}', maxTurns: 3 },
    // two actions a turn: one main action (attack, cast, use a skill or a potion, aim, a maneuver) and one move action
    // (move, retreat, ready or switch what is in hand, change posture). A move can be paid with the main action when the
    // move action is used; never the other way round. Extra actions (haste, {{extra-turn}}) are main actions.
    economy: {
        kinds: [{ name: 'main', per: 1 }, { name: 'move', per: 1 }],
        extra: 'main',
        costs: {
            attack: 'main', ability: 'main', skill: 'main', maneuver: 'main', aim: 'main',
            move_toward: 'move', move_away: 'move', flee: 'move', ready: 'move', reload: 'move', posture: 'move',
            none: 'free', surrender: 'free',
        },
        uses: { move: ['main'] },
    },
    // postures, named like NPC Book's character states (a scene's "Leaning", "Walking", "Running" count as Standing);
    // a fight starts in the character's current one. {MOVE} is the combatant's Move.
    postures: {
        default: 'Standing',
        knockdown: 'Lying down',
        list: [
            { name: 'Standing', words: ['stand', 'stand up', 'get up', 'rise', 'leaning', 'walking', 'running'], text: 'normal' },
            { name: 'Crouching', words: ['crouch', 'crouched', 'duck'], text: 'smaller target at range, slower',
                mods: { attack: '-1', move: '-floor({MOVE} / 3)' }, against: [{ only: ['ranged'], mods: { attacked: '-1' } }] },
            { name: 'Kneeling', words: ['kneel', 'knelt'], text: 'steady but slow',
                mods: { attack: '-1', defense: '-1', move: '-{MOVE} + 1' }, against: [{ only: ['ranged'], mods: { attacked: '-1' } }] },
            { name: 'Sitting', words: ['sit', 'seated', 'sit down'], text: 'caught off guard',
                mods: { attack: '-2', defense: '-2', move: '-{MOVE} + 1' } },
            { name: 'Lying down', words: ['lying down', 'lie down', 'prone', 'drop', 'go prone'], text: 'hard to hit at range, easy up close',
                mods: { attack: '-4', defense: '-3', move: '-{MOVE} + 1' },
                against: [{ only: ['ranged'], mods: { attacked: '-2' } }, { only: ['melee'], mods: { attacked: '+2' } }] },
        ],
        // every change is a move action
        moves: [{ from: '*', to: '*', cost: 'move' }],
    },
    // what is in hand: a primary hand and an off-hand (the character sheet's Equipment tab sets them, the fight setup
    // can change them). Only what is in hand attacks and parries (a shield blocks only in hand); switching is a "ready"
    // (a move action). Unarmed attacks are always ready. offHand: a modifier for attacks from the off-hand, e.g. "-2".
    // the player's action form: what each action shows, and what sits behind its [+] (off until added)
    actionForms: {
        attack: { fields: ['target', 'weapon'], optional: ['location', 'mod'] },
        ability: { fields: ['target', 'weapon'], optional: ['power', 'location', 'mod'] },
        skill: { fields: ['target', 'weapon'], optional: ['mod'] },
        maneuver: { fields: ['target', 'weapon'], optional: ['mod'] },
        move_toward: { fields: ['yards'], optional: ['weapon', 'mod'], labels: { weapon: 'Ability' } },
        move_away: { fields: ['yards'], optional: ['weapon', 'mod'], labels: { weapon: 'Ability' } },
        posture: { fields: ['posture'], optional: ['weapon'], labels: { weapon: 'Ability' } },
        aim: { fields: ['target', 'weapon'], optional: ['location'] },
        ready: { fields: ['weapon'], optional: [] },
        flee: { fields: [], optional: ['weapon'], labels: { weapon: 'Ability' } },
        surrender: { fields: [], optional: [] },
        none: { fields: [], optional: [] },
    },
    held: { weapons: 2, hands: 2, free: ['punch', 'kick', 'bite', 'claw', 'unarmed', 'natural'], offHand: '' },
    escapeDistance: 50,
    defaultRangedRange: 100,
    defaultMove: 5,
    defaultHp: 10,
};

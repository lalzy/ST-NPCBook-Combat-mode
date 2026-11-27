// The default Combat rules: "Generic (default)", made to go with the character sheet's "Generic (default)" rule set
// and Roll Dice's "Generic (default)" game system. Generic mechanics only, not taken from any published game.
// Every number is meant to be edited (Rules templates: duplicate it first).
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
    escapeDistance: 50,
    defaultRangedRange: 100,
    defaultMove: 5,
    defaultHp: 10,
};

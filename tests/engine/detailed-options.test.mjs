// Rule options for detailed systems, all defined in rule data (nothing here is built into the engine):
// area attacks and fragments, armor by location, wounds, injury rolls, stun recovery, knockback, bodies per creature,
// injury tolerance, phases, fatigue, ability formulas, extra energy, two-step abilities, range, rapid fire, armor
// divisors, bleeding, maneuvers (two defenses, several attacks, grapples), situations, scoped bonuses, re-running turns.
// The numbers are made up for the tests; they are not any game's rules.
import { withOldActions } from '../fixtures/old-actions.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { applyDamage, execStep, finishDefense, attack, rangeMod } from '../../src/engine/resolve.js';
import { evalFormula, formulaError } from '../../src/core/formula.js';
import { macrosIn } from '../../../NPC-Book-character-sheet/src/engine/macros.js';
import { defend, endTurn, rerunTurn, replanTurn, runPlan, setReview, skipTurns, setSituation, startPlayerTurn } from '../../src/engine/turns.js';
import { effectiveWeapon } from '../../src/engine/abilityRules.js';
import { isStunned, conditions, condMod } from '../../src/engine/effects.js';
import { isReady } from '../../src/engine/lookup.js';
import { CLASSIC_3D6 } from '../../../RollDice/tests/fixtures/packs.mjs';

const pack = normalizePack({ id: 'd6-g', base: CLASSIC_3D6 });
const SHEET = 'NPC_Book_character_sheet';
const by = (st, id) => st.combatants.find(c => c.id === id);
const W = (c, name) => c.weapons.find(w => w.name.startsWith(name));
const mac = (from, ...texts) => texts.flatMap(t => macrosIn(t).map(m => ({ ...m, from })));

const hero = (over = {}) => ({
    key: `${SHEET}:hero`, sourceId: SHEET, name: 'Hero (you)', hp: 12, fp: 10, move: 6, speed: 6, dr: 0,
    attrs: { ST: 10, DX: 12, HT: 11, Will: 12 },
    combat: [
        { group: 'Attack', name: 'Sword Attack', target: 14 },
        { group: 'Damage', kind: 'damage', name: 'Sword Damage', n: 0, sides: 6, add: 6, type: 'cut', mult: 1.5 },
        { group: 'Attack', name: 'Grenade Attack', target: 14, note: 'thrown', ranged: true },
        { group: 'Damage', kind: 'damage', name: 'Grenade Damage', n: 0, sides: 6, add: 12, type: 'cr', mult: 1 },
        { group: 'Defense', name: 'Dodge', target: 9 },
        { group: 'Defense', name: 'Parry (Sword)', target: 10 },
    ],
    ...over,
});
const foe = (id, over = {}) => ({
    key: `${SHEET}:${id}`, sourceId: SHEET, name: id[0].toUpperCase() + id.slice(1), hp: 20, fp: 10, move: 5, speed: 5, dr: 0,
    attrs: { ST: 10, DX: 10, HT: 10, Will: 10 },
    combat: [
        { group: 'Attack', name: 'Axe Attack', target: 12 },
        { group: 'Damage', kind: 'damage', name: 'Axe Damage', n: 0, sides: 6, add: 4, type: 'cut', mult: 1.5 },
        { group: 'Defense', name: 'Dodge', target: 8 },
    ],
    ...over,
});

function fight({ rules = {}, a = hero(), foes = [[foe('orc'), 1]] } = {}) {
    const r = normalizeRules(withOldActions(rules));
    const e = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        ...foes.map(([ch, pos]) => ({ name: ch.name, ch, side: 'enemy', controller: 'llm', pos })),
    ]);
    const st = createCombat({ title: 'T', scene: 'S', combatants: e.map(x => buildCombatant(x.ch, x, r, pack)), rules: r, pack, first: 'player' });
    st.phase = 'player';
    return st;
}
const lines = (st) => { const t = st.turnLog.join('\n'); if (process.env.DBG) console.log(t); return t; };

test('formulas: comparisons, if(), log10 and attribute variables', () => {
    assert.equal(evalFormula('if({A_ST} >= 12, 2, 1)', { A_ST: 13 }), 2);
    assert.equal(evalFormula('(3 < 4) + (4 == 4) + (5 != 5)', {}), 2);
    assert.equal(evalFormula('-max(0, round(6 * log10({Y} / 2)))', { Y: 10 }), -4);
    assert.equal(formulaError('{T_ST} - {A_HT}'), ''); // sheet attributes are accepted when checked
    assert.match(formulaError('{NOPE}'), /unknown variable/);
});

const GRENADE = {
    macros: [
        { name: 'explosive', params: ['r'], area: { radius: '{R}', falloff: 'if({YARDS} < 1, 1, 1 / (3 * {YARDS}))' } },
        { name: 'frag', params: ['r'], frag: { damage: '3 cut', radius: '{R}', skill: '15 - {YARDS}', hits: '1 + floor({MARGIN} / 3)' } },
    ],
    hitLocations: { random: '3d6', default: 'torso', list: [{ name: 'torso', roll: '3-18' }] },
};

test('area attack: everyone within the radius on the line, damage falling off with yards from the spot', () => {
    const a = hero({ macros: mac('Grenade', '{{explosive 3}}') });
    const st = fight({ rules: GRENADE, a, foes: [[foe('orc'), 10], [foe('ogre'), 10], [foe('imp'), 12], [foe('far'), 20]] });
    const h = by(st, 'hero');
    forceDice(3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3); // to-hit 9 vs 14, then hit-location rolls
    execStep(st, { actor: 'hero', action: 'attack', weapon: 'Grenade', target: 'orc' }, 'player');
    clearForcedDice();
    // orc and ogre are both "10 yd away": the same spot, full damage; the imp is 2 yd off (12 / 6 = 2); far is outside
    assert.equal(by(st, 'orc').hp, 8);
    assert.equal(by(st, 'ogre').hp, 8);
    assert.equal(by(st, 'imp').hp, 18);
    assert.equal(by(st, 'far').hp, 20);
    assert.equal(h.hp, 12);
    assert.match(lines(st), /3 yd around 10/);
});

test('fragments: each one in reach is attacked, every hit lands at its own random location', () => {
    const a = hero({ macros: mac('Grenade', '{{frag 5}}') });
    const rules = { ...GRENADE, hitLocations: { random: '3d6', default: 'torso', list: [{ name: 'torso', roll: '3-10' }, { name: 'leg', roll: '11-18' }] } };
    const st = fight({ rules, a, foes: [[foe('orc'), 10], [foe('imp'), 13]] });
    // to-hit 9 · orc frag roll 3 (vs 15, margin 12 → 5 hits), 5 × location 3d6 · imp at 3 yd: roll 18 (miss)
    forceDice(3, 3, 3, 1, 1, 1, ...Array(15).fill(6), 6, 6, 6);
    execStep(st, { actor: 'hero', action: 'attack', weapon: 'Grenade', target: 'orc' }, 'player');
    clearForcedDice();
    assert.match(lines(st), /5 fragments hit orc/);
    assert.equal(by(st, "orc").hp, 0); // 5 × (3 cut × 1.5)
    assert.equal((lines(st).match(/to the leg \(rolled 18\)/g) || []).length, 5);
    assert.equal(by(st, 'imp').hp, 20);
});

test('armor by location: worn items count only where they cover; total DR stays the default', () => {
    const list = [{ name: 'torso', roll: '3-10', groups: ['body'] }, { name: 'arm', roll: '11-18', groups: ['limbs'] }];
    const armor = [{ name: 'Breastplate', dr: 4, covers: ['body'] }, { name: 'Leather', dr: 1, covers: [] }];
    const st = fight({ rules: { hitLocations: { random: '3d6', list, armor: 'location' } }, foes: [[foe('orc', { dr: 5, armor }), 1]] });
    const h = by(st, 'hero'), o = by(st, 'orc');
    forceDice(1, 1, 1); applyDamage(st, h, o, W(h, 'Sword')); // torso: DR 4 + 1 → 6 − 5 = 1 × 1.5 → 1
    assert.equal(o.hp, 19);
    forceDice(6, 6, 6); applyDamage(st, h, o, W(h, 'Sword')); // arm: DR 1 → 5 × 1.5 = 7
    assert.equal(o.hp, 12);
    const st2 = fight({ rules: { hitLocations: { random: '3d6', list } }, foes: [[foe('orc', { dr: 5, armor }), 1]] });
    forceDice(6, 6, 6); applyDamage(st2, by(st2, 'hero'), by(st2, 'orc'), W(by(st2, 'hero'), 'Sword')); // total DR 5 everywhere
    assert.equal(by(st2, 'orc').hp, 19);
    clearForcedDice();
});

const LIMBS = { hitLocations: { random: '3d6', default: 'torso', list: [
    { name: 'torso', roll: '3-10' },
    { name: 'arm', roll: '11-18', holds: 1, cap: '{HPMAX} / 2', cripple: 'floor({HPMAX} / 2) + 1', sever: '{HPMAX}', severTypes: ['cut'], track: 'total',
        onCripple: { drop: true, mods: { attack: '-2' } }, onSever: { text: 'the arm is gone' } },
] }, held: { weapons: 1 } };

test('crippling a limb that holds a weapon drops it; severing makes the limb unusable for the rest of the fight', () => {
    const st = fight({ rules: LIMBS, foes: [[foe('orc', { hp: 10 }), 1]] });
    const h = by(st, 'hero'), o = by(st, 'orc');
    assert.deepEqual(o.held, ['Axe Attack']);
    forceDice(6, 6, 6); applyDamage(st, h, o, W(h, 'Sword'));
    assert.equal(o.wounds.arm.state, 'crippled');
    assert.ok(!o.weapons.some(w => w.name === 'Axe Attack'), 'the axe is dropped');
    assert.equal(condMod(o, 'attack'), -2);
    forceDice(6, 6, 6); applyDamage(st, h, o, W(h, 'Sword')); // total at the arm reaches 10: severed
    assert.equal(o.wounds.arm.state, 'severed');
    assert.match(lines(st), /arm is severed/);
    assert.equal(isReady(st.rules, o, { name: 'Axe Attack' }), false, 'no hand left to hold a weapon');
    clearForcedDice();
});

test('injury rolls: one big hit asks for a roll, a failure stuns; stun ends on a roll at the end of the turn', () => {
    const rules = { injuryRolls: [{ name: 'Major wound', minInjury: 'floor({HPMAX} / 2) + 1', stat: 'HT', onFailure: 'stun', worse: [{ by: 5, then: 'down' }] }],
        stun: { defense: -4, recover: { stat: 'HT' } } };
    const st = fight({ rules, foes: [[foe('orc', { hp: 30 }), 1]] });
    const h = by(st, 'hero'), o = by(st, 'orc');
    applyDamage(st, h, o, { ...W(h, 'Sword'), damage: { ...W(h, 'Sword').damage, add: 10, mult: 1 } }); // 10 injury of 30 → no roll
    assert.ok(!isStunned(o));
    forceDice(6, 6, 1); // HT 10: 13 fails by 3 → stunned
    applyDamage(st, h, o, { ...W(h, 'Sword'), damage: { ...W(h, 'Sword').damage, add: 16, mult: 1 } });
    lines(st);
    assert.ok(isStunned(o));
    assert.equal(condMod(o, 'defense'), -4);
    st.phase = 'enemyDone';
    forceDice(3, 3, 3); // end of the orc's turn: HT roll 9 → recovers
    endTurn(st);
    assert.ok(!isStunned(o));
    clearForcedDice();
});

test('knockback, pulls and teleports move along the line in yards', () => {
    const rules = { knockback: [{ match: ['cr'], yards: 'floor(({DAMAGE} - 2) / 8)', roll: { stat: 'DX' }, onFailure: 'knockdown' }],
        macros: [{ name: 'pull', params: ['n'], push: { yards: '{N}', dir: 'toward' } }, { name: 'blink', params: ['n'], push: { yards: '{N}', dir: 'teleport' } }] };
    const st = fight({ rules, foes: [[foe('orc'), 2]] });
    const h = by(st, 'hero'), o = by(st, 'orc');
    forceDice(6, 6, 6); // DX 10 roll 18: falls
    applyDamage(st, h, o, { name: 'Maul', damage: { n: 0, sides: 6, add: 18, type: 'cr', mult: 1 } });
    assert.equal(o.pos, 4);
    assert.ok(isStunned(o), 'knocked down');
    const st2 = fight({ rules, a: hero({ macros: mac('Sword', '{{pull 3}}') }), foes: [[foe('orc'), 5]] });
    applyDamage(st2, by(st2, 'hero'), by(st2, 'orc'), W(by(st2, 'hero'), 'Sword'));
    assert.equal(by(st2, 'orc').pos, 2);
    const st3 = fight({ rules, a: hero({ macros: mac('Sword', '{{blink 10}}') }), foes: [[foe('orc'), 1]] });
    applyDamage(st3, by(st3, 'hero'), by(st3, 'orc'), W(by(st3, 'hero'), 'Sword'));
    assert.equal(by(st3, 'orc').pos, 11);
    assert.match(lines(st3), /teleported 10 yd/);
    clearForcedDice();
});

test('bodies per creature, injury tolerance (own wound multipliers) and an injury cap per creature', () => {
    const rules = {
        hitLocations: { random: '3d6', list: [{ name: 'torso', roll: '3-9' }, { name: 'vitals', roll: '10-18', mult: { cut: 3 } }] },
        bodies: { blob: { random: '3d6', list: [{ name: 'mass', roll: '3-18' }] } },
        macros: [
            { name: 'body', params: ['name'], body: '{name}' },
            { name: 'homogeneous', woundMult: { cut: 1, imp: 0.5 }, woundMultAt: 'all' },
            { name: 'diffuse', injuryCap: '2' },
        ],
    };
    const st = fight({ rules, foes: [[foe('slime', { macros: mac('Trait', '{{body blob}}') }), 1], [foe('golem', { macros: mac('Trait', '{{homogeneous}}') }), 1], [foe('mist', { macros: mac('Trait', '{{diffuse}}') }), 1]] });
    const h = by(st, 'hero');
    forceDice(6, 6, 6); applyDamage(st, h, by(st, 'slime'), W(h, 'Sword'));
    assert.match(lines(st), /to the mass/);
    forceDice(6, 6, 6); applyDamage(st, h, by(st, 'golem'), W(h, 'Sword')); // vitals ×3 replaced by its own ×1
    assert.equal(by(st, 'golem').hp, 14);
    forceDice(1, 1, 1); applyDamage(st, h, by(st, 'mist'), W(h, 'Sword'));
    assert.equal(by(st, 'mist').hp, 18);
    clearForcedDice();
});

test('phases: an insubstantial creature and solid ones can not touch each other, unless something reaches the phase', () => {
    const rules = { macros: [
        { name: 'insubstantial', phase: 'insubstantial' },
        { name: 'ghost-touch', reaches: ['insubstantial'] },
        { name: 'affects-solid', affects: ['normal'] },
    ] };
    const st = fight({ rules, a: hero({ macros: mac('Grenade', '{{ghost-touch}}') }), foes: [[foe('ghost', { macros: mac('Trait', '{{insubstantial}}') }), 1], [foe('wraith', { macros: mac('Trait', '{{insubstantial}}', '{{affects-solid}}') }), 1]] });
    const h = by(st, 'hero'), g = by(st, 'ghost'), wr = by(st, 'wraith');
    applyDamage(st, h, g, W(h, 'Sword'));
    assert.equal(g.hp, 20);
    applyDamage(st, g, h, W(g, 'Axe'));
    assert.equal(h.hp, 12, 'the ghost can not hurt the solid hero either');
    applyDamage(st, h, g, W(h, 'Grenade'));
    assert.equal(g.hp, 8, 'a weapon that reaches the phase works');
    applyDamage(st, wr, h, W(wr, 'Axe'));
    assert.equal(h.hp, 6, 'a creature that affects the normal phase can hurt solid targets');
});

test('fatigue: spending below 0 costs HP, low FP bands give modifiers and can knock out', () => {
    const MAGE = hero({ combat: [...hero().combat, { group: 'Abilities', kind: 'roll', name: 'Blast', target: 15, ability: 'spell', attack: true, use: 'ranged', hits: 'direct', aim: 'self', stat: 'attack', mod: 1, cost: 4 }] });
    const rules = { fatigue: { min: '-{FPMAX}', hpPerFp: 1, effects: [{ below: '{FPMAX} / 3', mods: { move: '-floor({MOVE} / 2)' }, text: 'very tired' }, { below: '-{FPMAX}', status: 'down' }] } };
    const st = fight({ rules, a: MAGE });
    const h = by(st, 'hero');
    h.fp = 2;
    forceDice(3, 3, 3);
    execStep(st, { actor: 'hero', action: 'cast', weapon: 'Blast' }, 'player');
    assert.equal(h.fp, -2);
    assert.equal(h.hp, 10, '2 FP below 0 cost 2 HP');
    assert.equal(condMod(h, 'move'), -3);
    clearForcedDice();
});

test('ability rules: cost and cast time from formulas on the level; extra energy for more dice; maintenance', () => {
    const SPELLS = hero({ combat: [...hero().combat,
        { group: 'Abilities', kind: 'roll', name: 'Fire Bolt', target: 20, ability: 'spell', attack: true, use: 'ranged', hits: 'direct', aim: 'enemy', cost: 3, castTime: 4 },
        { group: 'Damage', kind: 'damage', name: 'Fire Bolt Damage', n: 1, sides: 6, add: 0, type: 'burn', mult: 1, ability: 'spell' },
        { group: 'Abilities', kind: 'roll', name: 'Shield', target: 20, ability: 'spell', attack: true, use: 'ranged', hits: 'direct', aim: 'self', cost: 2 },
    ], macros: [...mac('Fire Bolt', '{{charge 3}}'), ...mac('Shield', '{{ward}}')] });
    const rules = {
        abilityRules: [{ match: ['spell'], cost: 'max(0, {COST} - floor(({LEVEL} - 10) / 5))', castTime: 'if({LEVEL} >= 20, ceil({CAST} / 2), {CAST})', maintain: { cost: '1' } }],
        macros: [{ name: 'charge', params: ['max'], scale: { max: '{MAX}', cost: '{N}', dice: '{N}' } }, { name: 'ward', condition: 'Shield', conditions: [{ name: 'Shield', turns: 2, mods: { defense: '2' } }] }],
    };
    const st = fight({ rules, a: SPELLS });
    const h = by(st, 'hero');
    const fb = effectiveWeapon(st, h, W(h, 'Fire Bolt'), 2);
    assert.equal(fb.cost, 3); // 3 + 2 extra − 2 for level 20
    assert.equal(fb.castTime, 2);
    assert.equal(fb.damage.n, 3);
    assert.equal(effectiveWeapon(st, h, W(h, 'Fire Bolt'), 9).power, 3, 'capped by the scale max');
    forceDice(3, 3, 3);
    execStep(st, { actor: 'hero', action: 'cast', weapon: 'Shield' }, 'player');
    assert.equal(h.fp, 10, 'level 20: 2 − 2 = free');
    const shield = conditions(h).find(x => x.name === 'Shield');
    assert.ok(shield?.maintain);
    for (let i = 0; i < 4; i++) { st.phase = 'player'; endTurn(st); st.phase = 'enemyDone'; endTurn(st); }
    assert.ok(conditions(h).some(x => x.name === 'Shield'), 'kept up');
    assert.ok(h.fp < 10, 'paid its upkeep');
    clearForcedDice();
});

test('two-step abilities: the cast charges it, the next action throws it with another skill and the target defends', () => {
    const CASTER = hero({ combat: [...hero().combat,
        { group: 'Abilities', kind: 'roll', name: 'Fireball', target: 14, ability: 'spell', attack: true, use: 'ranged', hits: 'direct', aim: 'enemy', cost: 2, ranged: true, range: 50 },
        { group: 'Damage', kind: 'damage', name: 'Fireball Damage', n: 0, sides: 6, add: 5, type: 'burn', mult: 1, ability: 'spell' },
        { group: 'Skills', name: 'Innate Attack', target: 13 },
    ], rollables: [{ group: 'Skills', name: 'Innate Attack', target: 13 }], macros: mac('Fireball', '{{missile}}') });
    const rules = { macros: [{ name: 'missile', deliver: { skill: 'Innate Attack', use: 'ranged', defenses: ['dodge'] } }] };
    const st = fight({ rules, a: CASTER, foes: [[foe('orc'), 10]] });
    const h = by(st, 'hero'), o = by(st, 'orc');
    forceDice(3, 3, 3);
    execStep(st, { actor: 'hero', action: 'cast', weapon: 'Fireball', target: 'orc' }, 'player');
    lines(st);
    assert.equal(h.fp, 8);
    assert.equal(h.charges.length, 1);
    assert.equal(o.hp, 20);
    forceDice(3, 3, 3, 6, 6, 6); // Innate Attack 9 vs 13, orc dodge 18 fails
    execStep(st, { actor: 'hero', action: 'cast', weapon: 'Fireball', target: 'orc' }, 'player');
    while (st.pending) finishDefense(st, 'Dodge');
    assert.match(lines(st), /throws Fireball \(Innate Attack 13\)/);
    assert.equal(o.hp, 15);
    assert.equal(h.charges.length, 0);
    clearForcedDice();
});

test('range modifiers by yards (table and formula); size of the target', () => {
    const st = fight({ rules: { rangeMods: [{ table: [{ upTo: 2, mod: 0 }, { upTo: 5, mod: -2 }, { upTo: 10, mod: -4 }] }, { match: ['spell'], mod: '-{YARDS}' }] } });
    assert.equal(rangeMod(st, { name: 'Bow', ranged: true }, 4), -2);
    assert.equal(rangeMod(st, { name: 'Bow', ranged: true }, 50), -4);
    assert.equal(rangeMod(st, { name: 'Sword', ranged: false }, 1), 0);
    assert.equal(rangeMod(st, { name: 'Sleep', ability: 'spell', ranged: false }, 3), -3);
});

test('rapid fire: hits from the margin, a made dodge stops some of them; armor divisors', () => {
    const GUN = hero({ combat: [{ group: 'Ranged', name: 'SMG', target: 15, note: 'Range 100 RoF 5 Rcl 2 shots 30(3)' }, { group: 'Damage', kind: 'damage', name: 'SMG', n: 0, sides: 6, add: 4, type: 'pi', mult: 1, note: '(2)' }] });
    const rules = { rapidFire: { hits: '1 + floor({MARGIN} / {RECOIL})', dodged: '1 + floor({MARGIN} / {RECOIL})' }, armorDivisors: true };
    const st = fight({ rules, a: GUN, foes: [[foe('orc', { dr: 4 }), 10]] });
    const h = by(st, 'hero'), o = by(st, 'orc');
    forceDice(2, 2, 2, 2, 2, 3); // 6 vs 15: margin 9 → 1 + 4 = 5 hits · the orc's dodge 7 vs 8: margin 1 → stops 1, 4 hit
    execStep(st, { actor: 'hero', action: 'attack', weapon: 'SMG', target: 'orc' }, 'player');
    assert.equal(W(h, 'SMG').loaded, 25);
    assert.match(lines(st), /5 of 5 shots hit/);
    assert.equal(o.hp, 20 - 4 * 2, 'each hit: 4 − DR 4/2 = 2');
    clearForcedDice();
});

test('bleeding from big wounds: a roll every few turns, HP lost on a failure', () => {
    const rules = { bleeding: { minInjury: '2', stat: 'HT', every: 1, damage: '1', stopMargin: 5 } };
    const st = fight({ rules });
    const h = by(st, 'hero'), o = by(st, 'orc');
    applyDamage(st, h, o, W(h, 'Sword'));
    assert.ok(conditions(o).some(x => x.kind === 'bleedroll'));
    st.phase = 'enemyDone';
    forceDice(6, 6, 6);
    const before = o.hp;
    endTurn(st);
    assert.equal(o.hp, before - 1);
    clearForcedDice();
});

test('maneuvers: all-out defense gives a second defense, rapid strike makes two attacks, grapples hold and break', () => {
    const rules = { actions: [
        { id: 'all_out_defense', effect: 'maneuver', self: { defenses: 1 } },
        { id: 'rapid_strike', effect: 'maneuver', self: { attack: -6, uses: 2 }, then: 'attack', count: '2' },
        { id: 'grapple', effect: 'maneuver', contest: { stat: 'DX', vs: 'DX' }, state: { name: 'grappled', mods: { attack: '-4' }, stuck: true } },
        { id: 'break_free', effect: 'maneuver', contest: { stat: 'ST', vs: 'ST' }, ends: 'grappled' },
    ] };
    const st = fight({ rules });
    const h = by(st, 'hero'), o = by(st, 'orc');
    execStep(st, { actor: 'hero', action: 'all_out_defense' }, 'player');
    st.pending = { type: 'defend', attacker: 'orc', target: 'hero', weapon: { ...W(o, 'Axe') }, margin: 1, crit: null };
    forceDice(6, 6, 6, 3, 3, 3); // dodge fails, then parry 9 vs 10 makes it
    finishDefense(st, 'Dodge');
    assert.match(lines(st), /defends again/);
    assert.equal(h.hp, 12);
    st.turnLog = [];
    forceDice(3, 3, 3, 6, 6, 6, 3, 3, 3, 6, 6, 6); // two attacks at 8, each hits, orc dodges fail
    execStep(st, { actor: 'hero', action: 'rapid_strike', target: 'orc', weapon: 'Sword' }, 'player');
    while (st.pending) finishDefense(st, null);
    assert.equal((lines(st).match(/Sword Attack → orc/g) || []).length, 2);
    forceDice(3, 3, 3, 6, 6, 6); // hero DX 12 wins
    execStep(st, { actor: 'hero', action: 'grapple', target: 'orc' }, 'player');
    assert.ok(conditions(o).some(x => x.state === 'grappled'));
    o.used = 0;
    execStep(st, { actor: 'orc', action: 'retreat' }, 'reaction');
    assert.equal(o.pos, 1, "can't move away while grappled");
    forceDice(3, 3, 3, 6, 6, 6);
    execStep(st, { actor: 'orc', action: 'break_free' }, 'reaction');
    assert.ok(!conditions(o).some(x => x.state === 'grappled'));
    clearForcedDice();
});

test('situations: fight-wide modifiers, scoped to matching abilities, and things they block', () => {
    const rules = { situations: [{ name: 'Rain', text: 'water everywhere', mods: { skill: '2' }, only: ['water'] }, { name: 'No mana', blocks: ['spell'] }] };
    // "water": an effect written on the ability (its name is never a keyword)
    const CASTER = hero({ combat: [...hero().combat, { group: 'Abilities', kind: 'roll', name: 'Water Jet', target: 12, ability: 'spell', attack: true, use: 'ranged', hits: 'direct', aim: 'self', stat: 'attack', mod: 1, cost: 0 }], macros: [{ name: 'water', args: [], from: 'Water Jet', row: 'ability' }] });
    const st = fight({ rules, a: CASTER });
    const h = by(st, 'hero');
    setSituation(st, 'Rain', true);
    assert.equal(condMod(h, 'skill', W(h, 'Water Jet')), 2);
    assert.equal(condMod(h, 'skill', W(h, 'Sword')), 0);
    setSituation(st, 'No mana', true);
    execStep(st, { actor: 'hero', action: 'cast', weapon: 'Water Jet' }, 'player');
    assert.match(lines(st), /can't be used \(No mana\)/);
});

test('scoped macro bonuses: a bonus that only counts for spells', () => {
    const rules = { macros: [{ name: 'talent', params: ['n'], only: ['spell'], mods: { skill: '{N}' } }] };
    const CASTER = hero({ combat: [...hero().combat, { group: 'Abilities', kind: 'roll', name: 'Light', target: 12, ability: 'spell', attack: true, use: 'ranged', hits: 'direct', aim: 'self', cost: 0 }], macros: mac('Talent', '{{talent 3}}') });
    const st = fight({ rules, a: CASTER });
    const h = by(st, 'hero');
    assert.equal(condMod(h, 'skill', W(h, 'Light')), 3);
    assert.equal(condMod(h, 'skill', W(h, 'Sword')), 0);
    assert.equal(condMod(h, 'skill'), 0);
});

test('abilities as a defense (blocking spells): offered against attacks, paid when used', () => {
    const CASTER = hero({ combat: [...hero().combat, { group: 'Abilities', kind: 'roll', name: 'Deflect', target: 15, ability: 'spell', attack: true, use: 'ranged', hits: 'direct', aim: 'self', cost: 1 }], macros: mac('Deflect', '{{blocking}}') });
    const rules = { macros: [{ name: 'blocking', asDefense: { against: ['melee'], perTurn: 1 } }] };
    const st = fight({ rules, a: CASTER });
    const h = by(st, 'hero'), o = by(st, 'orc');
    assert.ok(h.defenses.some(d => d.name === 'Deflect'));
    st.pending = { type: 'defend', attacker: 'orc', target: 'hero', weapon: { ...W(o, 'Axe') }, margin: 1, crit: null };
    forceDice(3, 3, 3);
    finishDefense(st, 'Deflect');
    assert.equal(h.fp, 9);
    assert.equal(h.hp, 12);
    clearForcedDice();
});

test('enemy turn: run again from the same plan with new rolls, or plan again', () => {
    const st = fight();
    st.phase = 'review';
    setReview(st, { narration: '', steps: [{ actor: 'orc', action: 'attack', target: 'hero', weapon: 'Axe' }], reactions: [], unparsed: [], raw: '', next: 'enemy' });
    forceDice(6, 6, 6); // orc misses
    runPlan(st);
    assert.equal(st.phase, 'enemyDone');
    assert.equal(by(st, 'hero').hp, 12);
    forceDice(3, 3, 3, 6, 6, 6); // run again: hits, hero's dodge (fallback) fails
    const again = rerunTurn(st);
    while (again.pending) defend(again, null);
    assert.equal(by(again, 'hero').hp, 6);
    assert.equal(again.phase, 'enemyDone');
    const re = replanTurn(again);
    assert.equal(re.phase, 'thinking');
    assert.equal(by(re, 'hero').hp, 12);
    clearForcedDice();
});

test('skip turns: a long cast goes on by itself and goes off when done', () => {
    const CASTER = hero({ combat: [...hero().combat, { group: 'Abilities', kind: 'roll', name: 'Volcano', target: 15, ability: 'spell', attack: true, use: 'ranged', hits: 'direct', aim: 'self', cost: 0, castTime: 3600 }] });
    const st = fight({ rules: { skipTurnsMax: 5000 }, a: CASTER });
    execStep(st, { actor: 'hero', action: 'cast', weapon: 'Volcano' }, 'player');
    assert.equal(by(st, 'hero').charging.done, 1);
    forceDice(3, 3, 3);
    const n = skipTurns(st, 4000);
    assert.equal(n, 3599);
    assert.equal(by(st, 'hero').charging, null);
    assert.match(lines(st), /finishes casting Volcano/);
    clearForcedDice();
});

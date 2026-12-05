// Fixes to how rule data and plans are read (names, macro fields, areas, rolls). No game data: names are made up.
import { packFor } from '../../src/engine/system.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { parseReply } from '../../src/llm/parse.js';
import { findWeapon } from '../../src/engine/lookup.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';

const CASTER = {
    key: 'npcbook:caster', name: 'Vel', hp: 12, fp: 20, move: 5, dr: 0,
    combat: [
        { group: 'Attack', name: 'Arc Pistol', target: 12, note: 'Range 50' },
        { group: 'Damage', kind: 'damage', name: 'Arc Pistol', n: 2, add: 0, type: 'burn' },
        { group: 'Abilities', kind: 'roll', name: 'Ember', target: 14, ability: 'spell', attack: true, ranged: true, range: 30 },
        { group: 'Damage', kind: 'damage', name: 'Ember Damage', n: 1, type: 'burn', ability: 'spell' },
        { group: 'Abilities', kind: 'roll', name: 'Rolling Ember', target: 14, ability: 'spell', attack: true, ranged: true, range: 30 },
        { group: 'Damage', kind: 'damage', name: 'Rolling Ember Damage', n: 3, type: 'burn', ability: 'spell' },
        { group: 'Abilities', kind: 'roll', name: 'Lesser Mending', target: 14, ability: 'prayer', attack: true, aim: 'ally', amount: { n: 1, sides: 6, add: 0 } },
        { group: 'Abilities', kind: 'roll', name: 'Greater Mending', target: 14, ability: 'prayer', attack: true, aim: 'ally', amount: { n: 1, sides: 6, add: 0 } },
        { group: 'Abilities', kind: 'roll', name: 'Searing Bolt', target: 14, ability: 'spell', attack: true, ranged: true, range: 30 },
        { group: 'Abilities', kind: 'roll', name: 'Iron Hold', target: 14, ability: 'spell', attack: true, ranged: true, range: 30 },
        { group: 'Defense', kind: 'roll', name: 'Dodge', target: 9 },
    ],
};
const BRUTE = {
    key: 'npcbook:brute', name: 'Grum', hp: 14, move: 5, dr: 1,
    combat: [
        { group: 'Melee', name: 'Club', target: 11, note: 'Reach 1' },
        { kind: 'damage', name: 'Club', n: 1, add: 2, type: 'cr' },
        { group: 'Defenses', name: 'Dodge', target: 8 },
    ],
};

export function duel(rules = {}, a = CASTER, b = BRUTE) {
    const R = normalizeRules(rules);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'enemy', controller: 'llm', pos: 0 },
        { name: b.name, ch: b, side: 'player', controller: 'user', pos: 10 },
    ]);
    const cs = entries.map(e => buildCombatant(e.ch, e, R, packFor(R, 'classic-3d6')));
    const st = createCombat({ title: 't', scene: 's', combatants: cs, rules: R, pack: packFor(R, 'classic-3d6'), first: 'enemy' });
    st.next = 'enemy';
    return st;
}
const steps = (st, text) => parseReply(text, st).steps.map(s => [s.action, s.weapon && findWeapon(st.combatants[0], s.weapon)?.name]);

test('B1: action words inside an ability name are not actions', () => {
    const st = duel();
    assert.deepEqual(steps(st, 'vel cast Searing Bolt at grum'), [['cast', 'Searing Bolt']]);
    assert.deepEqual(steps(st, 'vel Searing Bolt at grum'), [['cast', 'Searing Bolt']]);
    assert.deepEqual(steps(st, 'vel uses Iron Hold on grum'), [['cast', 'Iron Hold']]);
    // a real action next to the name still counts
    assert.deepEqual(steps(st, 'vel casts Searing Bolt at grum then flees').map(x => x[0]), ['cast', 'flee']);
});

test('B2: the best-matching name wins, partial matches only as a fallback', () => {
    const st = duel();
    const v = st.combatants[0];
    assert.equal(findWeapon(v, 'rolling ember').name, 'Rolling Ember');
    assert.equal(findWeapon(v, 'EMBER').name, 'Ember');
    assert.equal(findWeapon(v, 'greater mending').name, 'Greater Mending');
    assert.equal(findWeapon(v, 'greater mend').name, 'Greater Mending');
    assert.equal(findWeapon(v, 'rolling').name, 'Rolling Ember');
    assert.deepEqual(steps(st, 'vel cast Rolling Ember at grum'), [['cast', 'Rolling Ember']]);
    assert.deepEqual(steps(st, 'vel cast Greater Mending on vel'), [['cast', 'Greater Mending']]);
});

test('B9: a name starting with "a" keeps its first letter', () => {
    const st = duel();
    const rv = parseReply('vel attacks grum with Arc Pistol', st);
    assert.equal(rv.steps[0].weapon.toLowerCase(), 'arc pistol');
    const rv2 = parseReply('vel attacks grum with an Arc Pistol', st);
    assert.equal(rv2.steps[0].weapon.toLowerCase(), 'arc pistol');
});

// ── macro attack fields, areas, rolls ───────────────────────────────────
import { execStep, applyDamage } from '../../src/engine/resolve.js';
import { condMod, stunTarget, applyEffect, putCondition } from '../../src/engine/effects.js';
import { effectiveWeapon } from '../../src/engine/abilityRules.js';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { injuryRolls } from '../../src/engine/wounds.js';

const D20 = normalizePack({ id: 'd20-int', base: GENERIC_D20, defense: { model: 'passive' } });
const sheet = (name, combat, over = {}) => ({ key: `npcbook:${name.toLowerCase()}`, name, hp: 30, fp: 20, move: 5, dr: 0, attrs: { Str: 10, Dex: 10, Will: 10 }, combat, ...over });
const withMacros = (ch, ...m) => ({ ...ch, macros: m.map(([name, args, from]) => ({ name, args, from: from || 'Trait' })) });

export function pair(rules, a, b, pack = null) {
    const R = normalizeRules(rules);
    pack = pack || packFor(R, 'classic-3d6');
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'llm', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const cs = entries.map(e => buildCombatant(e.ch, e, R, pack));
    return createCombat({ title: 't', scene: 's', combatants: cs, rules: R, pack, first: 'player' });
}
const logText = (st) => st.turnLog.join('\n');

test('B3: macro rof / recoil reach the attack (no "RoF" text needed)', () => {
    const rules = { rapidFire: { hits: '{ROF}' }, macros: [{ name: 'volley', params: ['n'], defaults: { n: '3' }, rof: '{N}' }] };
    const a = withMacros(sheet('Ash', [
        { group: 'Abilities', kind: 'roll', name: 'Spark Volley', target: 20, ability: 'spell', attack: true, ranged: true, range: 30 },
        { group: 'Damage', kind: 'damage', name: 'Spark Volley Damage', n: 0, add: 2, type: 'burn', ability: 'spell' },
    ]), ['volley', ['3'], 'Spark Volley']);
    const b = sheet('Bo', [{ group: 'Defenses', name: 'Dodge', target: 3 }]);
    const st = pair(rules, a, b);
    forceDice(1, 1, 1, 6, 6, 6);
    execStep(st, { actor: 'ash', action: 'cast', target: 'bo', weapon: 'Spark Volley' }, 'user');
    clearForcedDice();
    assert.equal(st.combatants[1].hp, 30 - 6, logText(st));
});

test('B4: a text param in deliver.skill names the skill', () => {
    const rules = { macros: [{ name: 'thrown', params: ['skill'], defaults: { skill: 'Throwing' }, deliver: { skill: '{skill}' } }] };
    const a = withMacros(sheet('Ash', [
        { group: 'Abilities', kind: 'roll', name: 'Ember', target: 14, ability: 'spell', attack: true, ranged: true, range: 30 },
        { group: 'Skills', name: 'Hurl Magic', target: 13 },
    ], { rollables: [{ group: 'Skills', name: 'Hurl Magic', target: 13 }] }), ['thrown', ['Hurl Magic'], 'Ember']);
    const st = pair(rules, a, sheet('Bo', []));
    const w = st.combatants[0].weapons.find(x => x.name === 'Ember');
    assert.equal(w.hb.deliver.skill, 'Hurl Magic');
});

test('B5: an area ability with a DC: each one caught saves, half damage on a save', () => {
    const rules = { macros: [{ name: 'burst', params: ['r'], defaults: { r: '5' }, area: { radius: '{R}' } }] };
    const a = withMacros(sheet('Ash', [
        { group: 'Abilities', kind: 'roll', name: 'Flame Burst', target: 5, ability: 'spell', attack: true, ranged: true, range: 30, dc: 15, resist: 'Dex', save: 'half' },
        { group: 'Damage', kind: 'damage', name: 'Flame Burst Damage', n: 0, add: 10, type: 'burn', ability: 'spell' },
    ]), ['burst', ['5'], 'Flame Burst']);
    const st = pair(rules, a, sheet('Bo', []), D20);
    const w = st.combatants[0].weapons.find(x => x.name === 'Flame Burst');
    w.dc = 15; w.resist = 'Dex'; w.save = 'half';
    forceDice(20); // Bo's save: made
    execStep(st, { actor: 'ash', action: 'cast', target: 'bo', weapon: 'Flame Burst' }, 'user');
    clearForcedDice();
    assert.equal(st.combatants[1].hp, 25, logText(st));
    assert.match(logText(st), /saves with/);
});

test('B6: mods.resist counts on injury rolls', () => {
    const rules = { injuryRolls: [{ name: 'Shaken', minInjury: '1', stat: 'Will', onFailure: 'stun' }], macros: [{ name: 'steady', params: ['n'], defaults: { n: '3' }, mods: { resist: '{N}' } }] };
    const b = withMacros(sheet('Bo', []), ['steady', ['3']]);
    const st = pair(rules, sheet('Ash', []), b);
    const bo = st.combatants[1];
    assert.equal(condMod(bo, 'resist'), 3);
    forceDice(4, 4, 4); // 12 vs Will 10 + 3 = 13: made only with the bonus
    injuryRolls(st, bo, 5, null, { name: 'Club', damage: { type: 'cr' } });
    clearForcedDice();
    assert.ok(!bo.conditions.some(x => x.kind === 'stun'), logText(st));
});

test('B7: {LEVEL} includes always-on macro skill bonuses', () => {
    const rules = { abilityRules: [{ match: ['spell'], cost: '{COST} - floor(({LEVEL} - 10) / 5)' }], macros: [{ name: 'gift', params: ['n'], only: ['spell'], mods: { skill: '{N}' } }] };
    const a = withMacros(sheet('Ash', [{ group: 'Abilities', kind: 'roll', name: 'Ember', target: 15, ability: 'spell', attack: true, ranged: true, range: 30, cost: 4 }]), ['gift', ['5']]);
    const st = pair(rules, a, sheet('Bo', []));
    const ash = st.combatants[0];
    const w = ash.weapons.find(x => x.name === 'Ember');
    assert.equal(effectiveWeapon(st, ash, w).cost, 2); // level 20, not 15
});

test('B8: stuns from two sources apply their defense penalty once', () => {
    const st = pair({ stun: { defense: -4 } }, sheet('Ash', []), sheet('Bo', []));
    const bo = st.combatants[1];
    stunTarget(st, bo, 2, 'ash');
    stunTarget(st, bo, 2, 'someone else');
    assert.equal(condMod(bo, 'defense'), -4);
});

import { hitConditions } from '../../src/engine/resolve.js';
test('B10: a flat heal shows no empty dice', () => {
    const st = pair({}, sheet('Ash', []), sheet('Bo', []));
    const bo = st.combatants[1]; bo.hp = 10;
    hitConditions(st, st.combatants[0], bo, { name: 'Mend', ability: 'prayer', hb: { heal: '5' } });
    assert.match(logText(st), /bo heals 5 → HP 15/);
});

// ── G4 margin damage · G5 second track · G10 initiative ties ───────────
import { setupInitiative } from '../../src/engine/initiative.js';

test('G4: damage can add the margin the attack won by (rules damageMargin, or a macro\'s own)', () => {
    const a = sheet('Ash', [
        { group: 'Attack', name: 'Blade', target: 15 },
        { group: 'Damage', kind: 'damage', name: 'Blade', n: 0, add: 2, type: 'cut' },
    ]);
    const st = pair({ damageMargin: '{MARGIN}' }, a, sheet('Bo', []));
    const [ash, bo] = st.combatants;
    applyDamage(st, ash, bo, ash.weapons[0], { margin: 4 });
    assert.equal(bo.hp, 30 - 6, logText(st));
    // no margin known (a hit with no roll): nothing added
    applyDamage(st, ash, bo, ash.weapons[0]);
    assert.equal(bo.hp, 30 - 8);
});

test('G5: a macro track sends damage to a resource instead of HP; the first resource gets the fatigue rules', () => {
    const rules = { fatigue: { effects: [{ below: '1', status: 'down', text: 'out cold' }] }, macros: [{ name: 'dazing', track: 'Stamina' }] };
    const a = withMacros(sheet('Ash', [
        { group: 'Attack', name: 'Sap', target: 15 },
        { group: 'Damage', kind: 'damage', name: 'Sap', n: 0, add: 6, type: 'cr' },
    ]), ['dazing', [], 'Sap']);
    const b = sheet('Bo', [], { resources: [{ name: 'Stamina', max: 10 }, { name: 'Luck', max: 3 }] });
    const st = pair(rules, a, b);
    const [ash, bo] = st.combatants;
    applyDamage(st, ash, bo, ash.weapons[0]);
    assert.equal(bo.hp, 30);
    assert.equal(bo.fp, 4, logText(st));
    applyDamage(st, ash, bo, ash.weapons[0]);
    assert.equal(bo.status, 'down', logText(st));
});

test('G10: initiative ties: side (default), order, roll', () => {
    const mk = (ties) => {
        const st = pair({ initiative: { mode: 'stat', stat: 'Dex', ties } }, sheet('Ash', []), sheet('Bo', []));
        st.combatants.reverse(); // enemy listed first
        setupInitiative(st);
        return st.init.order;
    };
    assert.deepEqual(mk(undefined), ['ash', 'bo']);
    assert.deepEqual(mk('order'), ['bo', 'ash']);
    forceDice(900, 1, 1, 900); // the fight's own start, then the re-roll with the enemy listed first
    assert.deepEqual(mk('roll'), ['ash', 'bo']);
    clearForcedDice();
});

// ── G8 user-defined conditions ─────────────────────────────────────────
import { tickConditions, isStunned } from '../../src/engine/effects.js';

test('G8: an attack puts a rules condition on; it is shaken off by a roll at its own DC from the one who put it on', () => {
    const rules = {
        conditions: [{ name: 'Rooted', mods: { defense: '-3' }, stuck: true, noActions: true, turns: 0, recover: { stat: 'Will', dc: '{T_WILL} + 5' } }],
        macros: [{ name: 'roots', condition: 'Rooted' }],
    };
    const a = withMacros(sheet('Ash', [{ group: 'Attack', name: 'Vine Lash', target: 15 }, { group: 'Damage', kind: 'damage', name: 'Vine Lash', n: 0, add: 1, type: 'cr' }], { attrs: { Str: 10, Dex: 10, Will: 14 } }), ['roots', [], 'Vine Lash']);
    const st = pair(rules, a, sheet('Bo', []), D20);
    const [ash, bo] = st.combatants;
    forceDice(15); // the attack hits (no defense on Bo)
    execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Vine Lash' }, 'user');
    clearForcedDice();
    const x = bo.conditions.find(c => c.name === 'Rooted');
    assert.ok(x, logText(st));
    assert.equal(x.recover.dc, 19);
    assert.ok(isStunned(bo));
    assert.equal(condMod(bo, 'defense'), -3);
    // a second one from the same rules entry doesn't stack
    putCondition(st, ash, bo, 'rooted');
    assert.equal(bo.conditions.filter(c => c.name === 'Rooted').length, 1);
    // end of Bo's turn: 18 + 0 < 19 stays, then 19 shakes it off
    for (const roll of [18, 19]) { for (const c of bo.conditions) c.fresh = false; forceDice(roll); tickConditions(st, 'enemy', ['bo']); clearForcedDice(); }
    assert.ok(!bo.conditions.some(c => c.name === 'Rooted'), logText(st));
});

test('G8: a condition with `while` is on by itself, its mods follow the formula live', () => {
    const rules = { conditions: [{ name: 'Wounded', while: '{HP} < {HPMAX}', mods: { attack: '-floor(({HPMAX} - {HP}) / 3)', defense: '-floor(({HPMAX} - {HP}) / 3)' } }] };
    const st = pair(rules, sheet('Ash', []), sheet('Bo', []));
    const bo = st.combatants[1];
    assert.equal(condMod(bo, 'attack'), 0);
    bo.hp = 23;
    assert.equal(condMod(bo, 'attack'), -2);
    assert.equal(condMod(bo, 'defense'), -2);
});

test('G8: an injury roll can put a condition on when it fails', () => {
    const rules = { conditions: [{ name: 'Reeling', mods: { all: '-2' }, turns: 2 }], injuryRolls: [{ name: 'Big hit', minInjury: '5', stat: 'Will', condition: 'Reeling' }] };
    const st = pair(rules, sheet('Ash', []), sheet('Bo', []));
    const bo = st.combatants[1];
    forceDice(6, 6, 6);
    injuryRolls(st, bo, 8, null, { name: 'Club', damage: { type: 'cr' } });
    clearForcedDice();
    assert.equal(condMod(bo, 'attack'), -2, logText(st));
});

// ── G3 opposed defense · G1/G2/G7 extended dice in a fight ─────────────
import { finishDefense } from '../../src/engine/resolve.js';
import { GENERIC_D20 } from '../../../RollDice/tests/fixtures/packs.mjs';

const fighter = (name, atk, def) => sheet(name, [
    { group: 'Attack', name: 'Blade', target: atk },
    { group: 'Damage', kind: 'damage', name: 'Blade', n: 0, add: 1, type: 'cut' },
    { group: 'Defenses', name: 'Dodge', target: def },
], { dr: 0 });

test('G3: opposed defense (meet or beat): the defense roll is compared with the attack total, the margin is the difference', () => {
    const OPP = normalizePack({ id: 'opp', base: GENERIC_D20, defense: { model: 'opposed', names: ['dodge'] }, crit: { mode: 'none' }, checks: { normal: 10 } });
    const st = pair({ damageMargin: '{MARGIN}' }, fighter('Ash', 3, 0), fighter('Bo', 0, 2), OPP);
    const bo = st.combatants[1];
    // 8 + 3 = 11 (under the target 10? no: 11 ≥ 10) · Bo 7 + 2 = 9 < 11 → hit, margin 2 → 1 + 2 = 3 damage
    forceDice(8, 7);
    execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'user');
    clearForcedDice();
    assert.equal(bo.hp, 27, logText(st));
    // a missed target number doesn't stop it: 2 + 3 = 5 vs Bo 1 + 2 = 3 → still a hit by 2
    forceDice(2, 1);
    execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'user');
    clearForcedDice();
    assert.equal(bo.hp, 24, logText(st));
    // a tie goes to the defender (the pack default)
    forceDice(8, 9);
    execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'user');
    clearForcedDice();
    assert.equal(bo.hp, 24, logText(st));
    assert.match(logText(st), /→ stops it/);
});

test('G3: opposed defense, roll under: the better margin wins', () => {
    const OPP = normalizePack({ id: 'opp-u', test: 'under', dice: { count: 1, die: 100 }, defense: { model: 'opposed', names: ['dodge'] }, crit: { mode: 'none' } });
    const st = pair({}, fighter('Ash', 60, 0), fighter('Bo', 0, 50), OPP);
    const bo = st.combatants[1];
    forceDice(20, 40); // attack by 40, dodge by 10 → hit
    execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'user');
    forceDice(50, 10); // attack by 10, dodge by 40 → stopped
    execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'user');
    clearForcedDice();
    assert.equal(bo.hp, 29, logText(st));
});

test('G1: a pool pack in a fight: the value is the dice, net hits are the margin for damage; bonus dice from a macro', () => {
    const POOL = normalizePack({ id: 'pool', test: 'over', dice: { die: 6, pool: '{VALUE}', faces: [0, 0, 0, 0, 1, 1] }, defense: { model: 'opposed', names: ['dodge'] }, crit: { mode: 'none' }, checks: { normal: 1 } });
    const rules = { damageMargin: '{MARGIN}', macros: [{ name: 'keen', params: ['n'], defaults: { n: '1' }, mods: { dice: '{N}' } }] };
    const st = pair(rules, withMacros(fighter('Ash', 4, 0), ['keen', ['2']]), fighter('Bo', 0, 3), POOL);
    const bo = st.combatants[1];
    // Ash: 4 + 2 bonus = 6 dice → 6 5 5 1 1 2 = 3 hits · Bo: 3 dice → 6 1 1 = 1 hit · net 2 → 1 + 2 = 3 damage
    forceDice(6, 5, 5, 1, 1, 2, 6, 1, 1);
    execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'user');
    clearForcedDice();
    assert.equal(bo.hp, 27, logText(st));
    assert.match(logText(st), /6=1 5=1 5=1 1=0 1=0 2=0 → 3/);
});

test('G2/G7: symbols and levels of the attack roll are formula variables ({S_x}, {L_x})', () => {
    const SYM = normalizePack({
        id: 'sym', test: 'over', defense: { model: 'passive', passiveBase: 0, passiveStat: '' },
        dice: { need: '1', kinds: { good: { die: 3, count: '{VALUE}', faces: [{ hit: 1 }, { hit: 1, spark: 1 }, { star: 1, hit: 1 }] } } },
        symbols: { total: 'hit', cancel: [] }, crit: { mode: 'none' }, levels: [{ name: 'great', atLeast: '2' }],
    });
    const st = pair({ damageMargin: '{S_SPARK} + 10 * {L_GREAT} + 100 * {S_STAR}' }, fighter('Ash', 3, 0), sheet('Bo', [], { ac: 1 }), SYM);
    const bo = st.combatants[1];
    forceDice(2, 2, 3); // 3 hits, 2 spark, 1 star; need 1 → margin 2 → great
    execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'user');
    clearForcedDice();
    assert.equal(bo.hp, 30 - (1 + 2 + 10 + 100), logText(st));
});

// Rules that come from config only: low-HP rolls, turn order, ambush, extra actions, damage over time,
// resources, saves against a DC, flat damage, per-weapon damage stats and the pack's own stat roles.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../src/core/rules.js';
import { normalizePack } from '../../RollDice/src/system/packs.js';
import { buildCombatant, assignIds } from '../src/engine/combatants.js';
import { createCombat } from '../src/engine/state.js';
import { forceDice, clearForcedDice } from '../src/engine/dice.js';
import { playerAction, startPlayerTurn, setReview, endTurn, runPlan } from '../src/engine/turns.js';
import { afterHpChange, applyDamage } from '../src/engine/resolve.js';
import { parseReply } from '../src/llm/parse.js';
import { validateReview } from '../src/engine/validate.js';
import { buildPrompt } from '../src/llm/prompt.js';
import { attrValue } from '../src/engine/effects.js';
import { CLASSIC_3D6, GENERIC_D20 } from '../../RollDice/tests/fixtures/packs.mjs';

const byId = (st, id) => st.combatants.find(c => c.id === id);
const D20 = normalizePack({ id: 'd20-test', base: GENERIC_D20, damage: { bonus: { melee: 'strength', ranged: 'agility', weapons: [{ match: 'finesse', stats: ['strength', 'agility'] }] } } });
const D6 = normalizePack({ id: 'd6-test', base: CLASSIC_3D6, stats: { strength: ['Brawn'], agility: ['Grace'], health: ['Vigor'], presence: ['Cha'] } });

const hero = (over = {}) => ({
    key: 'npc-book-sheet:kara', sourceId: 'npc-book-sheet', name: 'Kara (you)', hp: 10, move: 6, speed: 6, ac: 12,
    attrs: { Str: 16, Dex: 12, Con: 14, Brawn: 12, Grace: 11, Vigor: 12, Cha: 15 },
    combat: [
        { group: 'Attack', name: 'Longsword Attack', target: 5 },
        { group: 'Damage', kind: 'damage', name: 'Longsword Damage', n: 1, sides: 8, add: 0, type: 'slashing' },
    ],
    ...over,
});
const goblin = (over = {}) => ({
    key: 'npc-book-sheet:gob', sourceId: 'npc-book-sheet', name: 'Goblin', hp: 7, move: 6, speed: 5, ac: 13,
    attrs: { Str: 8, Dex: 14, Con: 10, Brawn: 9, Grace: 12, Vigor: 10 },
    combat: [
        { group: 'Attack', name: 'Scimitar Attack', target: 4 },
        { group: 'Damage', kind: 'damage', name: 'Scimitar Damage', n: 1, sides: 6, add: 0, type: 'slashing', note: '1d6 slashing finesse' },
    ],
    ...over,
});

const EXTRA_TURN = { name: 'extra-turn', params: ['n'], defaults: { n: '1' }, text: '{N} extra action(s) a turn', actions: 'max(1, floor({N}))' };
function fight({ rules = {}, pack = D20, a = hero(), b = goblin(), ambush = '', start = true } = {}) {
    const r = normalizeRules(rules);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, r, pack));
    const st = createCombat({ title: 'T', scene: 'S', combatants, rules: r, pack, first: 'player', ambush });
    if (start && st.next === 'player') {
        setReview(st, validateReview(st, parseReply('NARRATION:\nGo.\nREACTIONS:\n', st)));
        startPlayerTurn(st);
    }
    return st;
}
const hurt = (st, c, hp) => { const before = c.hp; c.hp = hp; afterHpChange(st, c, before); };
/** Down since an earlier turn (the first death save comes on the turn after going down). */
const downBefore = (st, c, hp) => { hurt(st, c, hp); c.downTurn = -1; };

// ── low-HP rolls ──────────────────────────────────────────────────────

const DEATH_SAVES = {
    downAtHp: '0', deathAtHp: '-{HPMAX}',
    hpRolls: [{ name: 'Death save', applies: 'down', below: '0', when: 'turn', dc: '10', successes: 3, failures: 3, onSuccess: 'stable', onFailure: 'dead', critSuccess: 'wake', critFailure: 2, hitFailures: 1, wakeHp: '1' }],
};

test('death saves: no roll in the turn the character goes down', () => {
    const st = fight({ rules: DEATH_SAVES });
    const k = byId(st, 'kara');
    hurt(st, k, 0);
    endTurn(st);
    assert.equal(k.hpRollState?.['Death save']?.f ?? 0, 0);
    assert.ok(!st.lastResults.some(l => /Death save/.test(l)));
    st.phase = 'enemyDone'; endTurn(st);
    forceDice(5); st.phase = 'player'; endTurn(st); clearForcedDice();
    assert.equal(k.hpRollState['Death save'].f, 1, 'first roll on the next own turn');
});

test('death saves: three failures and the character dies', () => {
    const st = fight({ rules: DEATH_SAVES });
    const k = byId(st, 'kara');
    downBefore(st, k, 0);
    assert.equal(k.status, 'down');
    forceDice(5, 3, 8); // three misses against 10
    endTurn(st); // player turn ends: Kara rolls
    assert.equal(k.hpRollState['Death save'].f, 1);
    st.phase = 'enemyDone'; endTurn(st); // the enemy side's turn: no roll for Kara
    assert.equal(k.hpRollState['Death save'].f, 1);
    st.phase = 'player'; endTurn(st); st.phase = 'player'; endTurn(st);
    clearForcedDice();
    assert.equal(k.status, 'dead');
});

test('death saves: three successes and the character is stable, a natural 20 wakes it with 1 HP', () => {
    let st = fight({ rules: DEATH_SAVES });
    let k = byId(st, 'kara');
    downBefore(st, k, 0);
    forceDice(12, 15, 11);
    endTurn(st); st.phase = 'player'; endTurn(st); st.phase = 'player'; endTurn(st);
    clearForcedDice();
    assert.equal(k.status, 'down');
    assert.equal(k.hpRollState['Death save'].stable, true);
    st.phase = 'player'; forceDice(1); endTurn(st); clearForcedDice();
    assert.ok(!st.lastResults.some(l => /Death save/.test(l)), 'stable: no more rolls');

    st = fight({ rules: DEATH_SAVES });
    k = byId(st, 'kara');
    downBefore(st, k, 0);
    forceDice(20);
    endTurn(st);
    clearForcedDice();
    assert.equal(k.status, 'ok');
    assert.equal(k.hp, 1);
});

test('death saves: a natural 1 counts twice, and being hit while down is a failure', () => {
    const st = fight({ rules: DEATH_SAVES });
    const k = byId(st, 'kara');
    downBefore(st, k, 0);
    forceDice(1);
    endTurn(st);
    clearForcedDice();
    assert.equal(k.hpRollState['Death save'].f, 2);
    hurt(st, k, -2);
    assert.equal(k.status, 'dead', 'third failure from the hit');
});

const LIE_LOW = {
    downAtHp: '-{HPMAX} * 10', deathAtHp: '-{HPMAX} * 5',
    hpRolls: [
        { name: 'Stay conscious', applies: 'up', below: '0', when: 'act', stat: 'health', onFailure: 'down' },
        { name: 'Survive', applies: 'any', below: '-{HPMAX}', when: 'hit', every: '{HPMAX}', stat: 'health', onFailure: 'dead' },
        { name: 'Wake up', applies: 'down', when: 'turn', stat: 'health', onSuccess: 'wake' },
    ],
};

test('roll-under: acting at 0 HP or less needs a roll; holding still needs none', () => {
    let st = fight({ rules: LIE_LOW, pack: D6 });
    let k = byId(st, 'kara');
    hurt(st, k, -2);
    assert.equal(k.status, 'ok', 'still up below 0');
    playerAction(st, { actor: 'kara', action: 'hold' });
    assert.ok(!st.turnLog.some(l => /Stay conscious/.test(l)), 'lying low: no roll');
    forceDice(6, 6, 6); // 18 vs Vigor 12: fails
    playerAction(st, { actor: 'kara', action: 'attack', target: 'goblin' });
    clearForcedDice();
    assert.equal(k.status, 'down');
    assert.ok(st.turnLog.some(l => /kara Stay conscious \(Vigor 12\)/.test(l)), st.turnLog.join('\n'));

    st = fight({ rules: LIE_LOW, pack: D6 });
    k = byId(st, 'kara');
    hurt(st, k, -2);
    forceDice(2, 2, 2, 3, 3, 3);
    playerAction(st, { actor: 'kara', action: 'attack', target: 'goblin' });
    clearForcedDice();
    assert.equal(k.status, 'ok', 'made the roll and acted');
    assert.equal(st.turnLog.filter(l => /Stay conscious/.test(l)).length, 1);
});

test('roll-under: a survival roll at each full -HP step, and a roll to wake up', () => {
    const st = fight({ rules: LIE_LOW, pack: D6 });
    const k = byId(st, 'kara');
    forceDice(3, 3, 3);
    hurt(st, k, -10); // -1 × HP
    hurt(st, k, -12); // same step: no new roll
    clearForcedDice();
    assert.equal(st.turnLog.filter(l => /Survive/.test(l)).length, 1);
    forceDice(6, 6, 6);
    hurt(st, k, -21); // -2 × HP, failed
    clearForcedDice();
    assert.equal(k.status, 'dead');

    const st2 = fight({ rules: LIE_LOW, pack: D6 });
    const k2 = byId(st2, 'kara');
    k2.status = 'down';
    forceDice(2, 2, 2);
    endTurn(st2);
    clearForcedDice();
    assert.equal(k2.status, 'ok');
});

// ── turn order ────────────────────────────────────────────────────────

test('turn order by a stat: highest first, turns follow the order', () => {
    const st = fight({ rules: { initiative: { mode: 'stat', stat: 'speed' } }, b: goblin({ speed: 7 }), start: false });
    assert.deepEqual(st.init.order, ['goblin', 'kara']);
    assert.equal(st.next, 'enemy');
    assert.deepEqual(st.turnIds, ['goblin']);
});

test('turn order by a roll: dice + the stat modifier; an ambush gives one free turn first', () => {
    forceDice(10, 10);
    const st = fight({ rules: { initiative: { mode: 'roll', stat: 'Dex' } }, start: false });
    clearForcedDice();
    assert.equal(byId(st, 'kara').initiative, 11, '10 + Dex 12 → +1');
    assert.equal(byId(st, 'goblin').initiative, 12, '10 + Dex 14 → +2');
    assert.deepEqual(st.turnIds, ['goblin']);

    forceDice(10, 10);
    const amb = fight({ rules: { initiative: { mode: 'roll', stat: 'Dex' } }, ambush: 'player', start: false });
    clearForcedDice();
    assert.equal(amb.next, 'player');
    assert.deepEqual(amb.turnIds, ['kara']);
    assert.deepEqual(amb.init.script, ['kara', 'goblin', 'kara']);
});

test('turn order: only the combatants whose turn it is may act or be planned', () => {
    const st = fight({ rules: { initiative: { mode: 'stat', stat: 'speed' } }, b: goblin({ speed: 7 }), start: false });
    const rv = validateReview(st, parseReply('NARRATION:\n.\nPLAN:\n- goblin attack kara\nREACTIONS:\n', st));
    assert.ok(!rv.blocking);
    assert.match(buildPrompt(st), /YOUR combatants goblin/);
    setReview(st, rv);
    forceDice(15, 3);
    runPlan(st);
    clearForcedDice();
    endTurn(st);
    assert.equal(st.next, 'player');
    assert.deepEqual(st.turnIds, ['kara']);
    assert.equal(st.round, 1);
    setReview(st, validateReview(st, parseReply('NARRATION:\n.\nREACTIONS:\n', st)));
    startPlayerTurn(st);
    forceDice(2);
    playerAction(st, { actor: 'kara', action: 'attack', target: 'goblin' });
    clearForcedDice();
    endTurn(st);
    assert.equal(st.round, 2, 'a new round after the last in the order');
    assert.deepEqual(st.turnIds, ['goblin']);
});

// ── actions, effects, resources ───────────────────────────────────────

test('{{extra-turn}} on the sheet: two attacks a turn; the plan is held to the count', () => {
    const st = fight({ rules: { macros: [EXTRA_TURN] }, b: goblin({ macros: [{ name: 'extra-turn', arg: '', from: 'Haste' }] }) });
    endTurn(st);
    const rv = validateReview(st, parseReply('NARRATION:\n.\nPLAN:\n- goblin attack kara\n- goblin attack kara\n- goblin attack kara\nREACTIONS:\n', st));
    assert.match(rv.steps[2].flags.map(f => f.msg).join(' '), /2 actions a turn/);
    assert.match(buildPrompt(st), /2 actions a turn/);
    setReview(st, rv);
    forceDice(2, 2, 2);
    runPlan(st);
    clearForcedDice();
    assert.equal(st.turnLog.filter(l => /Scimitar Attack → kara/.test(l)).length, 2);
    assert.ok(st.turnLog.some(l => /no actions left this turn/.test(l)));
});

test('haste ability: extra actions for some turns; poison: damage at the end of each of the target\'s turns', () => {
    const caster = hero({ combat: [
        { group: 'Abilities', kind: 'roll', name: 'Quicken', target: 10, ability: 'spell', use: 'utility', fx: 'haste', aim: 'self', mod: 1, duration: 2 },
        { group: 'Abilities', kind: 'roll', name: 'Venom', target: 10, ability: 'spell', use: 'utility', fx: 'poison', aim: 'enemy', duration: 2, amount: { n: 0, sides: 6, add: 2 } },
    ] });
    const st = fight({ a: caster });
    forceDice(15);
    playerAction(st, { actor: 'kara', action: 'cast', weapon: 'Quicken' });
    clearForcedDice();
    assert.equal(byId(st, 'kara').conditions[0].kind, 'haste');
    forceDice(15);
    playerAction(st, { actor: 'kara', action: 'cast', weapon: 'Venom', target: 'goblin' });
    clearForcedDice();
    const g = byId(st, 'goblin');
    assert.equal(g.conditions[0].name, 'poisoned');
    endTurn(st); // player turn: goblin's poison waits for its own turn
    assert.equal(g.hp, 7);
    st.phase = 'enemyDone';
    endTurn(st);
    assert.equal(g.hp, 5, 'flat 2 poison damage');
});

test('resources: an ability spends from the pool it names', () => {
    const mage = hero({
        resources: [{ name: 'Mana', max: 10 }, { name: 'Slots', max: 2 }],
        combat: [{ group: 'Abilities', kind: 'roll', name: 'Bolt', target: 10, ability: 'spell', use: 'ranged', fx: 'damage', cost: 1, resource: 'Slots', range: 30 },
            { group: 'Damage', kind: 'damage', name: 'Bolt Damage', n: 0, sides: 6, add: 3, type: 'force', ability: 'spell' }],
    });
    const st = fight({ a: mage });
    const k = byId(st, 'kara');
    assert.equal(k.fpName, 'Mana');
    assert.equal(k.maxFp, 10);
    forceDice(15);
    playerAction(st, { actor: 'kara', action: 'cast', weapon: 'Bolt', target: 'goblin' });
    clearForcedDice();
    assert.equal(k.pools[0].cur, 1);
    assert.equal(k.fp, 10, 'mana untouched');
    assert.ok(st.turnLog.some(l => /spends 1 Slots on Bolt/.test(l)));
    assert.equal(byId(st, 'goblin').hp, 4, 'flat 3 damage');
});

test('save against a DC: no roll for the caster, half damage on a made save', () => {
    const mage = hero({ combat: [
        { group: 'Abilities', kind: 'roll', name: 'Fire Burst', target: 0, ability: 'spell', use: 'utility', fx: 'damage', resist: 'Dex', dc: 13, save: 'half' },
        { group: 'Damage', kind: 'damage', name: 'Fire Burst Damage', n: 2, sides: 6, add: 0, type: 'fire', ability: 'spell' },
    ] });
    const st = fight({ a: mage, b: goblin({ hp: 20 }) });
    forceDice(12, 4, 4); // save 12 + 2 = 14 vs 13: saved → (4 + 4) / 2
    playerAction(st, { actor: 'kara', action: 'cast', weapon: 'Fire Burst', target: 'goblin' });
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /goblin saves with Dex: 12 \+ 2 = 14 vs DC 13/.test(l)), st.turnLog.join('\n'));
    assert.equal(byId(st, 'goblin').hp, 16);
});

test('damage stat per weapon: a finesse weapon adds the better of Str and Dex', () => {
    const st = fight();
    const g = byId(st, 'goblin');
    const k = byId(st, 'kara');
    forceDice(4);
    applyDamage(st, g, k, g.weapons[0]);
    clearForcedDice();
    assert.equal(k.hp, 10 - 6, '4 + Dex +2 (Str would be -1)');
});

test('the pack names its own stat roles: none are added, custom ones can be rolled', () => {
    const st = fight({ pack: D6 });
    const k = byId(st, 'kara');
    assert.equal(k.statNames.agility, 'Grace', 'not Dex: the pack names Grace only');
    assert.equal(k.statNames.presence, 'Cha');
    assert.equal(attrValue(k, 'presence'), 15);
});

// ── hit locations and defenses against ranged attacks ──────────────────

const LOCS = { hitLocations: { random: '3d6', default: 'torso', list: [
    { name: 'skull', roll: '3-4', mod: -7, dr: 2, multOther: 4 },
    { name: 'vitals', roll: '', mod: -3, mult: { imp: 3, pi: 3 } },
    { name: 'arm', roll: '8', mod: -2, cap: '{HPMAX} / 2' },
    { name: 'torso', roll: '9-10', mod: 0 },
] } };
const D6R = normalizePack({ id: 'd6r', base: CLASSIC_3D6, stats: { strength: ['Brawn'], agility: ['Grace'], health: ['Vigor'] }, defense: { against: { ranged: ['dodge', 'block'] } } });
const brute = (over = {}) => goblin({ hp: 20, dr: 0, combat: [
    { group: 'Attack', name: 'Spear Attack', target: 12 },
    { group: 'Damage', kind: 'damage', name: 'Spear Damage', n: 1, sides: 6, add: 0, type: 'imp', mult: 2 },
    { group: 'Defense', name: 'Parry (Spear)', target: 9 }, { group: 'Defense', name: 'Dodge', target: 8 },
], ...over });

test('hit locations are off unless the rules list them', () => {
    const st = fight({ pack: D6R, b: brute() });
    forceDice(3, 3, 3, 6, 6, 6, 4);
    playerAction(st, { actor: 'kara', action: 'attack', target: 'goblin', weapon: 'Longsword', location: 'skull' });
    clearForcedDice();
    assert.ok(!st.turnLog.some(l => /skull/.test(l)));
});

test('an aimed blow: the penalty, extra armor and the location multiplier', () => {
    const st = fight({ rules: LOCS, pack: D6R, a: hero({ combat: [{ group: 'Attack', name: 'Spear Attack', target: 15 }, { group: 'Damage', kind: 'damage', name: 'Spear Damage', n: 1, sides: 6, add: 0, type: 'imp', mult: 2 }] }), b: brute() });
    forceDice(2, 2, 2, 6, 6, 6, 4); // 6 vs 15 - 3 = 12 hits; parry 18 fails; 4 imp × 3 at the vitals
    playerAction(st, { actor: 'kara', action: 'attack', target: 'goblin', location: 'vitals' });
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /at the vitals \(-3\)/.test(l)), st.turnLog.join('\n'));
    assert.equal(byId(st, 'goblin').hp, 20 - 12);
});

test('an unaimed hit lands where the random roll says; a cap limits damage there', () => {
    const st = fight({ rules: LOCS, pack: D6R, a: hero({ combat: [{ group: 'Attack', name: 'Axe Attack', target: 15 }, { group: 'Damage', kind: 'damage', name: 'Axe Damage', n: 0, sides: 6, add: 30, type: 'cut' }] }), b: brute() });
    forceDice(2, 2, 2, 6, 6, 6, 2, 3, 3); // location roll 8: the arm, at most 10
    playerAction(st, { actor: 'kara', action: 'attack', target: 'goblin' });
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /to the arm \(rolled 8\)/.test(l)), st.turnLog.join('\n'));
    assert.equal(byId(st, 'goblin').hp, 10);
});

test('defenses against ranged attacks come from the pack; an ability can name its own', () => {
    const caster = hero({ combat: [
        { group: 'Abilities', kind: 'roll', name: 'Fireball', target: 15, ability: 'spell', use: 'ranged', fx: 'damage', range: 30 },
        { group: 'Damage', kind: 'damage', name: 'Fireball Damage', n: 0, sides: 6, add: 3, type: 'burn', ability: 'spell' },
        { group: 'Abilities', kind: 'roll', name: 'Lance', target: 15, ability: 'spell', use: 'melee', fx: 'damage', defendWith: ['dodge'] },
        { group: 'Damage', kind: 'damage', name: 'Lance Damage', n: 0, sides: 6, add: 3, type: 'burn', ability: 'spell' },
    ] });
    let st = fight({ pack: D6R, a: caster, b: brute() });
    forceDice(3, 3, 3, 6, 6, 6);
    playerAction(st, { actor: 'kara', action: 'cast', weapon: 'Fireball', target: 'goblin' });
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /goblin Dodge/.test(l)) && !st.turnLog.some(l => /Parry/.test(l)), st.turnLog.join('\n'));
    st = fight({ pack: D6R, a: caster, b: brute() });
    forceDice(3, 3, 3, 6, 6, 6);
    playerAction(st, { actor: 'kara', action: 'cast', weapon: 'Lance', target: 'goblin' });
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /goblin Dodge/.test(l)), 'melee ability, but only dodge works on it');
});

test('the LLM writes "at <location>" and the step carries it', () => {
    const st = fight({ rules: LOCS, pack: D6R, b: brute() });
    endTurn(st);
    const rv = validateReview(st, parseReply('NARRATION:\n.\nPLAN:\n- goblin attack kara at the skull with Spear\nREACTIONS:\n', st));
    assert.equal(rv.steps[0].location, 'skull');
    assert.match(buildPrompt(st), /\[Hit locations\]/);
});

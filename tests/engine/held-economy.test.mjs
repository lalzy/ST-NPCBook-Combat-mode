// Held equipment (primary hand / off-hand), quick draw and the rule-defined action economy, with the generic rules.
// Only how rule data is read: every name and number here is made up, except the shipped generic ruleset.
import { withOldActions } from '../fixtures/old-actions.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { GENERIC_RULES } from '../fixtures/generic-rules.mjs';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { execStep, changePosture } from '../../src/engine/resolve.js';
import { setReview, startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { parseReply } from '../../src/llm/parse.js';
import { validateReview } from '../../src/engine/validate.js';
import { buildPrompt } from '../../src/llm/prompt.js';
import { usableDefenses } from '../../src/engine/lookup.js';
import { leftOf, readCost, resetUse } from '../../src/engine/economy.js';
import { CLASSIC_3D6 } from '../../../RollDice/tests/fixtures/packs.mjs';

const pack = normalizePack({ id: 'd6-held', base: CLASSIC_3D6, defense: { against: { melee: ['dodge', 'parry', 'block'], ranged: ['dodge', 'block'] } } });
const byId = (st, id) => st.combatants.find(c => c.id === id);
const logText = (st) => st.turnLog.join('\n');

// shortsword (held), dagger (not held), shield (never held: only weapons are; the sheet's old off-hand Shield is ignored)
const fighter = (over = {}) => ({
    key: 'npc-book-sheet:kara', sourceId: 'npc-book-sheet', name: 'Kara', hp: 30, move: 6, speed: 6, dr: 0,
    attrs: { Str: 12, Dex: 12, Will: 12 },
    combat: [
        { group: 'Attack', name: 'Shortsword', target: 14, item: 'Shortsword' },
        { group: 'Damage', kind: 'damage', name: 'Shortsword Damage', n: 1, sides: 6, add: 1, type: 'cut', item: 'Shortsword' },
        { group: 'Attack', name: 'Dagger', target: 13, item: 'Dagger' },
        { group: 'Damage', kind: 'damage', name: 'Dagger Damage', n: 1, sides: 6, add: 0, type: 'imp', item: 'Dagger' },
        { group: 'Attack', name: 'Greatsword', target: 12, item: 'Greatsword' },
        { group: 'Damage', kind: 'damage', name: 'Greatsword Damage', n: 2, sides: 6, add: 0, type: 'cut', item: 'Greatsword' },
        { group: 'Defense', name: 'Parry (Shortsword)', target: 10, item: 'Shortsword' },
        { group: 'Defense', name: 'Parry (Dagger)', target: 9, item: 'Dagger' },
        { group: 'Defense', name: 'Block (Shield)', target: 11, item: 'Shield' },
        { group: 'Defense', name: 'Dodge', target: 9 },
    ],
    holdable: [{ name: 'Shortsword', hands: 1 }, { name: 'Dagger', hands: 1 }, { name: 'Greatsword', hands: 2 }],
    held: { primary: 'Shortsword', off: 'Shield' },
    hands: { primary: 'Right hand', off: 'Left hand' },
    ...over,
});
const brute = () => ({
    key: 'npc-book-sheet:gob', sourceId: 'npc-book-sheet', name: 'Brute', hp: 60, move: 5, speed: 5, dr: 0, attrs: { Str: 12, Dex: 10 },
    combat: [{ group: 'Attack', name: 'Club', target: 11 }, { group: 'Damage', kind: 'damage', name: 'Club Damage', n: 1, sides: 6, add: 0, type: 'cr' }, { group: 'Defense', name: 'Dodge', target: 3 }],
});

function fight(rules, { a = fighter(), opts = {} } = {}) {
    const r = normalizeRules(withOldActions(rules));
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'llm', pos: 0, ...opts },
        { name: 'Brute', ch: brute(), side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, r, pack));
    return createCombat({ title: 'T', scene: 'S', combatants, rules: r, pack, first: 'player' });
}
const hit = () => forceDice(3, 3, 3);      // a 9: hits
const noDef = () => forceDice(6, 6, 6);    // an 18: the defense fails
const ready = (st, weapon, source = 'plan') => { st.turnLog = []; execStep(st, { actor: 'kara', action: 'ready', weapon }, source); return logText(st); };
const atk = (st, weapon, source = 'plan') => { st.turnLog = []; hit(); noDef(); forceDice(1, 1); execStep(st, { actor: 'kara', action: 'attack', target: 'brute', weapon }, source); clearForcedDice(); return logText(st); };

// ── what is held ───────────────────────────────────────────────────────

test('held: the sheet says what is in which hand; only that attacks and parries (a shield blocks without being held)', () => {
    const st = fight(GENERIC_RULES);
    const k = byId(st, 'kara');
    assert.deepEqual(k.inHand, { primary: 'Shortsword', off: '' }, 'only weapons are held');
    const club = byId(st, 'brute').weapons[0];
    const defs = usableDefenses(st, k, club).map(d => d.name);
    assert.ok(defs.includes('Parry (Shortsword)') && defs.includes('Block (Shield)'), defs.join(', '));
    assert.ok(!defs.includes('Parry (Dagger)'), 'the dagger is not in hand: no parry with it');
    // the fight setup overrides the sheet
    const st2 = fight(GENERIC_RULES, { opts: { held: { primary: 'Dagger', off: '', set: true } } });
    const k2 = byId(st2, 'kara');
    assert.deepEqual(k2.inHand, { primary: 'Dagger', off: '' });
    assert.ok(usableDefenses(st2, k2, club).some(d => d.name === 'Block (Shield)'), 'a shield is not held: it still blocks');
});

test('held: a two-handed item fills both hands; readying it puts the rest away', () => {
    const st = fight(GENERIC_RULES);
    const k = byId(st, 'kara');
    st.turnLog = [];
    execStep(st, { actor: 'kara', action: 'ready', weapon: 'Greatsword' }, 'plan');
    assert.deepEqual(k.inHand, { primary: 'Greatsword', off: '' }, logText(st));
    assert.match(logText(st), /puts away Shortsword\)/);
    // a setup that asks for a two-handed item and something in the off-hand: the off-hand stays empty
    const st2 = fight(GENERIC_RULES, { opts: { held: { primary: 'Greatsword', off: 'Shield', set: true } } });
    assert.deepEqual(byId(st2, 'kara').inHand, { primary: 'Greatsword', off: '' });
});

// ── the generic rules: a main action and a move action ────────────────

test('generic economy: one main and one move a turn; a move can use the main action, never the other way', () => {
    const st = fight(GENERIC_RULES);
    const k = byId(st, 'kara');
    assert.deepEqual(leftOf(st.rules, k), { main: 1, move: 1 });
    atk(st, 'Shortsword');
    assert.deepEqual(leftOf(st.rules, k), { main: 0, move: 1 });
    const second = atk(st, 'Shortsword');
    assert.match(second, /no main action left this turn/);
    st.turnLog = [];
    execStep(st, { actor: 'kara', action: 'retreat', yards: 1 }, 'plan');
    assert.deepEqual(leftOf(st.rules, k), { main: 0, move: 0 }, logText(st));
    // a fresh turn: two moves (the second one with the main action)
    resetUse(st.rules, k);
    execStep(st, { actor: 'kara', action: 'move', target: 'brute', yards: 1 }, 'plan');
    execStep(st, { actor: 'kara', action: 'retreat', yards: 1 }, 'plan');
    assert.deepEqual(leftOf(st.rules, k), { main: 0, move: 0 });
});

test('generic economy: changing posture is a move action; a fight starts in the character\'s posture', () => {
    const st = fight(GENERIC_RULES, { a: fighter({ posture: 'Lying down' }) });
    const k = byId(st, 'kara');
    assert.equal(k.posture.name, 'Lying down');
    assert.equal(changePosture(st, k, 'get up', 'plan'), true, logText(st));
    assert.deepEqual(leftOf(st.rules, k), { main: 1, move: 0 });
    assert.match(logText(st), /goes from Lying down to Standing.*1 move/);
    // NPC Book's other states count as Standing
    assert.equal(fight(GENERIC_RULES, { a: fighter({ posture: 'Leaning' }) }).combatants[0].posture.name, 'Standing');
});

test('generic economy: a weapon not in hand can\'t attack; Ready (a move) takes it up, then it attacks (the main)', () => {
    const st = fight(GENERIC_RULES);
    const k = byId(st, 'kara');
    const dry = atk(st, 'Dagger');
    assert.match(dry, /kara Dagger: not in hand \(use Ready first\) · step skipped/);
    assert.doesNotMatch(dry, /Dagger → brute/);
    assert.deepEqual(leftOf(st.rules, k), { main: 1, move: 1 }, 'nothing spent');
    const l = ready(st, 'Dagger');
    assert.match(l, /kara readies Dagger/);
    assert.doesNotMatch(l, /puts away/, 'the off-hand was free');
    assert.deepEqual(k.inHand, { primary: 'Shortsword', off: 'Dagger' });
    assert.match(atk(st, 'Dagger'), /kara Dagger → brute/);
    assert.deepEqual(leftOf(st.rules, k), { main: 0, move: 0 });
});

test('generic economy: the LLM prompt lists the economy, the hands and what each action costs', () => {
    const st = fight(GENERIC_RULES);
    const p = buildPrompt(st);
    assert.match(p, /\[Action economy\] each turn: 1 main, 1 move/);
    assert.match(p, /attack.*: 1 main/);
    assert.match(p, /in hand: Shortsword \(Right hand\)/);
    assert.doesNotMatch(p, /Shield \(Left hand\)/);
    assert.match(p, /actions left: 1 main, 1 move/);
});

test('stowed (the sheet\'s equipFlag: in the pack): readying it costs economy.costs.ready_stowed; out once, it costs the usual', () => {
    const R = structuredClone(GENERIC_RULES);
    R.economy = { ...R.economy, costs: { ...R.economy.costs, ready_stowed: 'main' } };
    const st = fight(R, { a: fighter({ stowed: ['Dagger'] }) });
    const k = byId(st, 'kara');
    assert.deepEqual(k.stowed, ['dagger']);
    assert.match(buildPrompt(st), /put away: Dagger \(readying one costs 1 main\)/);
    assert.match(ready(st, 'Dagger'), /kara readies Dagger/);
    assert.deepEqual(leftOf(st.rules, k), { main: 0, move: 1 }, 'out of the pack: the main action');
    assert.deepEqual(k.stowed, [], 'out of the pack for the rest of the fight');
    // no ready_stowed in the rules: the usual ready cost (a move)
    const st2 = fight(GENERIC_RULES, { a: fighter({ stowed: ['Dagger'] }) });
    ready(st2, 'Dagger');
    assert.deepEqual(leftOf(st2.rules, byId(st2, 'kara')), { main: 1, move: 0 });
    assert.match(buildPrompt(fight(GENERIC_RULES, { a: fighter({ stowed: ['Dagger'] }) })), /put away: Dagger\)/);
    // a sheet that sends no stowed list (no equipFlag): nothing changes
    assert.deepEqual(byId(fight(R), 'kara').stowed, []);
});

// ── a one-action economy with quick draw (fast-draw-like) ──────────────

const ONE_ACTION = {
    held: { weapons: 2, hands: 2, free: ['punch'] },
    macros: [
        { name: 'extra-attack', actions: '1' },
        { name: 'quick-ready', params: ['weapon'], only: ['{weapon}'], ready: { cost: 'free', roll: { stat: 'Dex', mod: '0' }, onFailure: 'turn' } },
    ],
};
const quick = () => ({ ...fighter(), macros: [{ name: 'extra-attack', args: [], from: 'Extra Attack' }, { name: 'quick-ready', args: ['dagger'], from: 'Quick-Draw (Dagger)' }] });

test('quick draw: shortsword attack, quick-ready the dagger (roll made, no action lost), extra attack with the dagger', () => {
    const st = fight(ONE_ACTION, { a: quick() });
    const k = byId(st, 'kara');
    assert.equal(atk(st, 'Shortsword').includes('kara Shortsword → brute'), true);
    forceDice(2, 2, 2);   // the Dex roll (6)
    const r = ready(st, 'Dagger');
    clearForcedDice();
    assert.match(r, /quick draw of Dagger: Dex .*success/i);
    assert.match(r, /kara readies Dagger/);
    assert.match(atk(st, 'Dagger'), /kara Dagger → brute/);
    assert.equal(k.used, 2);
});

test('quick draw: a failed roll loses what is left of the turn, and the dagger is not readied', () => {
    const st = fight(ONE_ACTION, { a: quick() });
    const k = byId(st, 'kara');
    atk(st, 'Shortsword');
    forceDice(6, 6, 6);
    const r = ready(st, 'Dagger');
    clearForcedDice();
    assert.match(r, /fumbles Dagger: not readied/);
    assert.deepEqual(k.inHand, { primary: 'Shortsword', off: '' });
    assert.equal(k.used, 2, 'the whole turn is gone');
});

test('without quick draw: readying the dagger is the action (one action economy); then no attack is left', () => {
    const st = fight(ONE_ACTION);
    assert.match(ready(st, 'Dagger'), /readies Dagger/);
    assert.doesNotMatch(atk(st, 'Dagger'), /Dagger → brute/);
});

test('off-hand: rules held.offHand modifies attacks from it; macros can name "off-hand"', () => {
    const rules = { ...ONE_ACTION, held: { ...ONE_ACTION.held, offHand: '-4' }, macros: [{ name: 'ambidextrous', only: ['off-hand'], mods: { attack: '3' } }] };
    const st = fight(rules, { opts: { held: { primary: 'Shortsword', off: 'Dagger', set: true } } });
    const l = atk(st, 'Dagger');
    assert.match(l, /kara Dagger → brute \(-4\)/, l);
    const st2 = fight(rules, { a: { ...fighter(), macros: [{ name: 'ambidextrous', args: [], from: 'Ambidexterity' }] }, opts: { held: { primary: 'Shortsword', off: 'Dagger', set: true } } });
    assert.match(atk(st2, 'Dagger'), /kara Dagger → brute \(-1\)/);
});

test('economy costs read from rules: kinds, "2 main", turn, never, unknown', () => {
    const R = normalizeRules({ economy: { kinds: [{ name: 'Main', per: 1 }, { name: 'move', per: 2 }], costs: { attack: 'main', aim: '2 move', flee: 'turn', ready: 'teleport' } } });
    assert.deepEqual(readCost(R, R.economy.costs.aim), { kind: 'move', n: 2 });
    assert.deepEqual(readCost(R, 'turn'), { turn: true });
    assert.equal(R.economy.costs.ready, 'never', 'an unknown kind is not allowed');
});

test('plan validation warns about steps that can\'t be paid', () => {
    const st = fight(GENERIC_RULES);
    st.phase = 'enemy';
    const brute = byId(st, 'brute');
    brute.weapons[0].reach = 1;
    const rv = validateReview(st, parseReply('NARRATION:\nGo.\nPLAN:\n1. brute attack kara with Club\n2. brute attack kara with Club\nREACTIONS:\n', st));
    assert.match(rv.steps[1].flags.map(f => f.msg).join(' '), /no main action left/);
});

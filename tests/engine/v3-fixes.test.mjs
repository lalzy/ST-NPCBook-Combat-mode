// Re-test v3 follow-ups and postures. Only how rule data is read: every name and number here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { execStep, changePosture } from '../../src/engine/resolve.js';
import { condMod, putCondition, tickConditions, applyEffect, noteLiveConditions } from '../../src/engine/effects.js';
import { postureCost, startPosture } from '../../src/engine/posture.js';
import { woundOutcome } from '../../src/engine/wounds.js';
import { parseReply } from '../../src/llm/parse.js';
import { validateReview } from '../../src/engine/validate.js';
import { buildPrompt } from '../../src/llm/prompt.js';
import { editCombatant } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { hooks, on } from '../../src/engine/hooks.js';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { GENERIC_D20 } from '../../../RollDice/tests/fixtures/packs.mjs';

const D20 = normalizePack({ id: 'd20-v3', base: GENERIC_D20, defense: { model: 'passive' } });
const sheet = (name, combat = [], over = {}) => ({ key: `npcbook:${name.toLowerCase()}`, name, hp: 30, fp: 20, move: 6, dr: 0, attrs: { Str: 10, Dex: 10, Will: 10 }, combat, ...over });
const withMacros = (ch, ...m) => ({ ...ch, macros: m.map(([name, args, from]) => ({ name, args, from: from || 'Trait' })) });
const BLADE = [{ group: 'Attack', name: 'Blade', target: 5 }, { group: 'Damage', kind: 'damage', name: 'Blade', n: 0, add: 3, type: 'cut' }];
const BOW = [{ group: 'Attack', name: 'Bow', target: 5, note: 'Range 50' }, { group: 'Damage', kind: 'damage', name: 'Bow', n: 0, add: 2, type: 'imp' }];

function pair(rules, a, b, { pack = D20, opts = [{}, {}] } = {}) {
    const R = normalizeRules(rules);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'llm', pos: 0, ...opts[0] },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1, ...opts[1] },
    ]);
    const cs = entries.map(e => buildCombatant(e.ch, e, R, pack));
    return createCombat({ title: 't', scene: 's', combatants: cs, rules: R, pack, first: 'player' });
}
const logText = (st) => st.turnLog.join('\n');
/** The rolls made while `fn` runs. */
function rolls(fn) {
    const out = [];
    const off = on('roll', (r) => out.push(r));
    try { fn(); } finally { off(); }
    return out;
}

// ── #3 / #1: a condition's own resist roll ─────────────────────────────

test('#3: conditions[].resist: a made roll keeps the condition off, the damage still lands', () => {
    const rules = { conditions: [{ name: 'Dazed', mods: { all: '-2' }, turns: 2, resist: { stat: 'Will', dc: '10 + {T_WILL} - 10' } }], macros: [{ name: 'daze', condition: 'Dazed' }] };
    const a = withMacros(sheet('Ash', BLADE), ['daze', [], 'Blade']);
    const st = pair(rules, a, sheet('Bo'));
    const bo = st.combatants[1];
    forceDice(15, 18); // the hit, then Bo's Will roll 18 + 0 vs DC 10: made
    execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'plan');
    clearForcedDice();
    assert.equal(bo.hp, 27, logText(st));
    assert.ok(!bo.conditions.some(x => x.name === 'Dazed'), logText(st));
    assert.match(logText(st), /bo resists Dazed: .* → not Dazed/);
    // failed: it is put on
    forceDice(3);
    putCondition(st, st.combatants[0], bo, 'Dazed');
    clearForcedDice();
    assert.equal(condMod(bo, 'attack'), -2, logText(st));
});

test('#1: an fx none ability that puts a condition on no longer says "no automatic effect"', () => {
    const rules = { conditions: [{ name: 'Marked', mods: { defense: '-1' } }], macros: [{ name: 'mark', condition: 'Marked' }] };
    const a = withMacros(sheet('Ash', [{ group: 'Abilities', kind: 'roll', name: 'Hex Mark', target: 20, ability: 'spell', attack: true, use: 'ranged', hits: 'direct', range: 30 }]), ['mark', [], 'Hex Mark']);
    const st = pair(rules, a, sheet('Bo'));
    forceDice(15);
    execStep(st, { actor: 'ash', action: 'cast', target: 'bo', weapon: 'Hex Mark' }, 'plan');
    clearForcedDice();
    assert.doesNotMatch(logText(st), /no automatic effect/);
    assert.equal(condMod(st.combatants[1], 'defense'), -1, logText(st));
    // without a condition the old line stays (the narration decides)
    const st2 = pair({}, sheet('Ash', [{ group: 'Abilities', kind: 'roll', name: 'Hex Mark', target: 20, ability: 'spell', attack: true, use: 'ranged', hits: 'direct' }]), sheet('Bo'));
    applyEffect(st2, st2.combatants[0], st2.combatants[1], st2.combatants[0].weapons[0]);
    assert.match(logText(st2), /no automatic effect/);
});

// ── #2 / #6: dice per kind of roll, dice against a target ──────────────

test('#2: dice_attack counts on attacks only, dice_defense on defenses, plain dice on both', () => {
    const rules = { conditions: [{ name: 'Keen', mods: { dice_attack: '1' } }, { name: 'Wary', mods: { dice_defense: '-1', dice: '1' } }] };
    const st = pair(rules, sheet('Ash', BLADE), sheet('Bo'));
    const [ash, bo] = st.combatants;
    putCondition(st, bo, ash, 'Keen');
    let r = rolls(() => { forceDice(10, 10, 10); execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'plan'); clearForcedDice(); });
    assert.equal(r[0].extraDice, 1, logText(st));
    // a save (resist) doesn't get the attack dice
    ash.weapons.push({ name: 'Ward', ability: 'spell', resist: 'Will', dc: 12, skill: 0 });
    r = rolls(() => { forceDice(10, 10); execStep(st, { actor: 'bo', action: 'cast', target: 'ash', weapon: 'Ward' }, 'plan'); clearForcedDice(); });
    assert.ok(r.every(x => !x.extraDice), logText(st));
    putCondition(st, ash, bo, 'Wary');
    assert.equal(condMod(bo, 'dice'), 1);
    assert.equal(condMod(bo, 'dice_defense'), -1);
});

test('#6: dice_attacked: whoever attacks the one who has it gets the dice; attacked is a flat bonus', () => {
    const rules = { conditions: [{ name: 'Exposed', mods: { dice_attacked: '1', attacked: '2' } }] };
    const st = pair(rules, sheet('Ash', BLADE), sheet('Bo'));
    const [ash, bo] = st.combatants;
    putCondition(st, ash, bo, 'Exposed');
    const r = rolls(() => { forceDice(10, 10); execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'plan'); clearForcedDice(); });
    assert.equal(r[0].extraDice, 1, logText(st));
    assert.match(logText(st), /\(\+2\)/);
    // its own attacks don't get them
    const r2 = rolls(() => { forceDice(10, 10); execStep(st, { actor: 'bo', action: 'attack', target: 'ash' }, 'plan'); clearForcedDice(); });
    assert.ok(r2.every(x => !x.extraDice), logText(st));
});

// ── #9: while conditions in the log ────────────────────────────────────

test('#9: a while condition logs when it starts and stops applying', () => {
    const rules = { conditions: [{ name: 'Reeling', while: '{HP} < {HPMAX} / 2', mods: { all: '-2' } }] };
    const st = pair(rules, sheet('Ash', BLADE), sheet('Bo'));
    const bo = st.combatants[1];
    editCombatant(st, 'bo', 'hp', 10);
    assert.match(logText(st), /bo is now Reeling: -2 all/);
    editCombatant(st, 'bo', 'hp', 25);
    assert.match(logText(st), /bo is no longer Reeling/);
    const n = st.turnLog.length;
    noteLiveConditions(st);
    assert.equal(st.turnLog.length, n, 'nothing new, nothing logged');
    assert.equal(bo.liveOn.length, 0);
});

// ── #4b: per-turn heal / harm ──────────────────────────────────────────

test('#4b: conditions[].perTurn heals (capped) or hurts at the end of its owner\'s turn, while ones too', () => {
    const rules = { conditions: [
        { name: 'Mending', turns: 3, perTurn: { hp: '2' } },
        { name: 'Smoldering', turns: 3, perTurn: { hp: '-1d6', fp: '-1' } },
        { name: 'Knitting', while: '{HP} < {HPMAX} / 2', perTurn: { hp: '1' } },
    ] };
    const st = pair(rules, sheet('Ash'), sheet('Bo'));
    const bo = st.combatants[1];
    bo.hp = 29;
    const tick = () => { for (const x of bo.conditions) x.fresh = false; tickConditions(st, 'enemy', ['bo']); };
    putCondition(st, st.combatants[0], bo, 'Mending');
    tick();
    assert.equal(bo.hp, 30, 'capped at the maximum');
    putCondition(st, st.combatants[0], bo, 'Smoldering');
    forceDice(4);
    tick();
    clearForcedDice();
    assert.equal(bo.hp, 26, logText(st)); // +2 (already full) then -4
    assert.equal(bo.fp, 19, logText(st));
    // a while condition heals every turn while it is true
    bo.conditions = [];
    bo.hp = 10;
    tickConditions(st, 'enemy', ['bo']);
    assert.equal(bo.hp, 11, logText(st));
    // only its owner's turns
    tickConditions(st, 'player', ['ash']);
    assert.equal(bo.hp, 11);
});

// ── postures ───────────────────────────────────────────────────────────

const POSTURES = {
    list: [
        { name: 'Standing', words: ['stand up', 'get up'] },
        { name: 'Crouching', words: ['crouch', 'kneel'], mods: { move: '-{MOVE} / 2' }, against: [{ only: ['ranged'], mods: { attacked: '-2' } }] },
        { name: 'Prone', words: ['go prone', 'lie down', 'drop'], mods: { attack: '-4', defense: '-3' }, against: [{ only: ['melee'], mods: { dice_attacked: '1' } }] },
    ],
    moves: [
        { from: 'standing', to: 'crouching', cost: 'free' },
        { from: 'crouching', to: 'standing', cost: 'free' },
        { from: '*', to: 'prone', cost: 'free' },
        { from: 'prone', to: 'crouching', cost: 'action' },
        { from: 'prone', to: 'standing', cost: 'turn' },
    ],
    knockdown: 'prone',
};

test('postures: normalized from the rules (names matched case ignored, unknown costs are "never")', () => {
    const R = normalizeRules({ postures: { ...POSTURES, moves: [...POSTURES.moves, { from: 'kneel', to: 'stand up', cost: 'sometimes' }] } });
    assert.equal(R.postures.default, 'Standing');
    assert.deepEqual(R.postures.moves[0], { from: 'Standing', to: 'Crouching', cost: 'free' });
    assert.deepEqual(R.postures.moves.at(-1), { from: 'Crouching', to: 'Standing', cost: 'never' });
    assert.equal(postureCost(R, 'Prone', 'Crouching'), 1);
    assert.equal(postureCost(R, 'Prone', 'Standing'), 'turn');
    assert.equal(postureCost(R, 'Crouching', 'Prone'), 'free');
    // no moves at all: every change costs one action
    assert.equal(postureCost(normalizeRules({ postures: { list: POSTURES.list } }), 'Prone', 'Standing'), 1);
    // off without a list
    assert.equal(startPosture(normalizeRules({}), 'prone'), null);
});

test('postures: a fighter starts in the posture its sheet (or the setup) says, else the default', () => {
    const st = pair({ postures: POSTURES }, sheet('Ash', BLADE, { posture: 'lie down' }), sheet('Bo'), { opts: [{}, { posture: 'kneel' }] });
    const [ash, bo] = st.combatants;
    assert.equal(ash.posture.name, 'Prone');
    assert.equal(bo.posture.name, 'Crouching');
    assert.match(logText(st), /ash starts Prone \(-4 attack, -3 defense/);
    const st2 = pair({ postures: POSTURES }, sheet('Ash', [], { posture: 'floating' }), sheet('Bo'));
    assert.equal(st2.combatants[0].posture.name, 'Standing');
});

test('postures: mods count live; against-lists count only for matching attacks', () => {
    const st = pair({ postures: POSTURES }, sheet('Ash', [...BLADE, ...BOW]), sheet('Bo', [], { posture: 'crouch' }));
    const [ash, bo] = st.combatants;
    assert.equal(condMod(bo, 'move'), -3);
    const bow = ash.weapons.find(w => w.name === 'Bow');
    const blade = ash.weapons.find(w => w.name === 'Blade');
    assert.equal(condMod(bo, 'attacked', bow), -2);
    assert.equal(condMod(bo, 'attacked', blade), 0);
    changePosture(st, bo, 'prone', 'plan');
    assert.equal(condMod(bo, 'attack'), -4);
    const r = rolls(() => { forceDice(10, 10); execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'plan'); clearForcedDice(); });
    assert.equal(r[0].extraDice, 1, logText(st));
});

test('postures: changing costs what the rules say; the plan is held to the actions left', () => {
    const st = pair({ postures: POSTURES }, sheet('Ash', BLADE, { posture: 'prone' }), sheet('Bo'));
    const ash = st.combatants[0];
    // free: no action used
    ash.used = 0; ash.usedBy = {};
    assert.equal(changePosture(st, ash, 'Crouching', 'plan'), true);
    assert.equal(ash.used, 1, 'prone → crouching costs one action');
    // standing from crouching is free
    assert.equal(changePosture(st, ash, 'get up', 'plan'), true);
    assert.equal(ash.used, 1);
    // prone → standing takes the whole turn: not after an action was used
    changePosture(st, ash, 'drop', 'plan');
    assert.equal(changePosture(st, ash, 'Standing', 'plan'), false, logText(st));
    ash.used = 0; ash.usedBy = {};
    assert.equal(changePosture(st, ash, 'Standing', 'plan'), true, logText(st));
    assert.equal(ash.used, 1);
    // an attack after that is skipped: no actions left
    forceDice(10);
    execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'plan');
    clearForcedDice();
    assert.match(logText(st), /no actions left/);
});

test('postures: not allowed moves are skipped; no moves listed = one action each', () => {
    const rules = { postures: { ...POSTURES, moves: [{ from: 'standing', to: 'prone', cost: 'free' }] } };
    const st = pair(rules, sheet('Ash', [], { posture: 'prone' }), sheet('Bo'));
    const ash = st.combatants[0];
    assert.equal(changePosture(st, ash, 'standing', 'plan'), false);
    assert.match(logText(st), /can't go from Prone to Standing/);
    const st2 = pair({ postures: { list: POSTURES.list } }, sheet('Ash', [], { posture: 'prone' }), sheet('Bo'));
    st2.combatants[0].used = 0;
    assert.equal(changePosture(st2, st2.combatants[0], 'standing', 'plan'), true);
    assert.equal(st2.combatants[0].used, 1);
});

test('postures: a knockdown puts the target in the rules\' knockdown posture', () => {
    const st = pair({ postures: POSTURES }, sheet('Ash'), sheet('Bo'));
    const bo = st.combatants[1];
    woundOutcome(st, bo, 'knockdown', 'big hit');
    assert.equal(bo.posture.name, 'Prone', logText(st));
});

test('postures: plans name them by their words or by "posture <name>"; review checks the cost', () => {
    const st = pair({ postures: POSTURES }, sheet('Ash', BLADE, { posture: 'prone' }), sheet('Bo'));
    st.next = 'player';
    const rv = parseReply('PLAN:\n- ash gets up\n- bo crouches then bo attacks ash\n- ash posture crouching\nREACTIONS:\n', st);
    assert.deepEqual(rv.steps.map(s => [s.actor, s.action, s.posture || null]), [['ash', 'posture', 'Standing'], ['bo', 'posture', 'Crouching'], ['bo', 'attack', null], ['ash', 'posture', 'Crouching']]);
    rv.next = 'enemy';
    validateReview(st, rv);
    // prone → standing takes the whole turn: fine as the first step; the later crouch is free from standing
    assert.equal(rv.steps[0].flags.filter(f => f.level !== 'info').length, 0, JSON.stringify(rv.steps[0].flags));
    assert.equal(rv.steps[3].flags.length, 0, JSON.stringify(rv.steps[3].flags));
    // the prompt lists postures and what changing costs
    const p = buildPrompt(st);
    assert.match(p, /\[Postures\] Standing \(stand up, get up\); Crouching/);
    assert.match(p, /posture: Prone \(-4 attack, -3 defense.*\) · can change to Standing \(the whole turn\), Crouching \(1 action\)/);
});

test('postures: a rules action can take one posture (effect posture)', () => {
    const rules = { postures: POSTURES, actions: [{ id: 'hit_the_dirt', effect: 'posture', posture: 'prone', aliases: ['hits the dirt'] }] };
    const st = pair(rules, sheet('Ash'), sheet('Bo'));
    execStep(st, { actor: 'ash', action: 'hit_the_dirt' }, 'plan');
    assert.equal(st.combatants[0].posture.name, 'Prone', logText(st));
});

test('postures: set by hand from the roster (no cost)', () => {
    const st = pair({ postures: POSTURES }, sheet('Ash'), sheet('Bo'));
    editCombatant(st, 'ash', 'posture', 'kneel');
    assert.equal(st.combatants[0].posture.name, 'Crouching');
});

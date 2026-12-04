// CORE-RULES-2.md (the pacifist's path) in a fight: the Peacekeeper's hold (peacekeeper: breaking free takes a Body roll
// at minus half its Brawling), the turns a hold has lasted ({HOLDING_PINNED_GOLEM}), its hidden trial (stone-vow at 5
// turns, stone-bound at 10 or when the hold is lost) and the Part-golem's club hands (no-hold). Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../src/core/rules.js';
import { buildCombatant, assignIds } from '../src/engine/combatants.js';
import { createCombat } from '../src/engine/state.js';
import { startPlayerTurn, playerAction, endTurn, setReview, runPlan } from '../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../src/engine/dice.js';
import { conditions, putCondition } from '../src/engine/effects.js';
import { killNow } from '../src/engine/resolve.js';
import { formulaVars } from '../src/core/formula.js';
import { hooks, on } from '../src/engine/hooks.js';
import { bindFight } from '../src/engine/vars.js';
import { CORE_RULES, CORE_EFFECTS } from '../src/core/core.js';
import { CORE_D100, normalizePack } from '../../RollDice/src/system/packs.js';
import { soldier } from './core-sim.mjs';

const trait = (name, from) => ({ name, args: [], from, row: 'trait' });
const PEACE = [trait('peacekeeper', 'Peacekeeper'), { ...trait('stone-vow', 'Peacekeeper'), hidden: true }];
const HALF = [...PEACE, { ...trait('stone-bound', 'Half-stone'), hidden: true }, trait('no-hold', 'Clubbish hands')];
const plain = (name, macros = [], o = {}) => ({ ...soldier(name), macros, ...o });
const keeper = (macros) => ({ ...plain('ash', macros), held: { set: true, primary: '', off: '' },
    rollables: [{ group: 'Skills & spells', name: 'Brawling', target: 80 }], skills: [{ name: 'Brawling', value: 80 }] });
const golem = () => plain('stone', [], { race: 'Golem', attrs: { Body: 15, Mind: 2, Personality: 2 } });

function setup(list) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds(list.map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    bindFight(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
/** One round: the player's turn ends, the enemy's plan runs (steps), its turn ends, the player's next turn starts. */
function round(st, steps = [], ...dice) {
    endTurn(st);
    st.turnLog = [];
    forceDice(...dice);
    setReview(st, { steps, reactions: [], narration: '' });
    runPlan(st);
    clearForcedDice();
    const log = st.turnLog.join('\n');
    endTurn(st);
    startPlayerTurn(st);
    return log;
}
function withSignals(fn) {
    const got = [];
    const off = on('signal', (st, s) => { got.push(s.name); return null; });
    try { return fn(got); } finally { off(); }
}

test('a hold counts the turns the held one has ended in it ({HOLDING_PINNED_GOLEM}); renewed by the same one, the count is kept', () => {
    const st = setup([[keeper(PEACE), 'player', 0], [golem(), 'enemy', 1]]);
    const ash = by(st, 'ash'), stone = by(st, 'stone');
    putCondition(st, ash, stone, 'Pinned');
    assert.equal(formulaVars(ash).HOLDING_PINNED_GOLEM, 0);
    round(st); round(st);
    assert.equal(formulaVars(ash).HOLDING_PINNED_GOLEM, 2);
    assert.equal(formulaVars(ash).HOLDING_PINNED, 2);
    putCondition(st, ash, stone, 'Pinned');
    assert.equal(formulaVars(ash).HOLDING_PINNED_GOLEM, 2, 'pinned again: kept');
    // what the golem holds is its own, not the keeper's
    assert.equal(formulaVars(stone).HOLDING_PINNED || 0, 0);
});

test('Peacekeeper: breaking out of its pin takes a Body roll at minus half its Brawling (a plain pin needs none)', () => {
    let st = setup([[keeper(PEACE), 'player', 0], [golem(), 'enemy', 1]]);
    putCondition(st, by(st, 'ash'), by(st, 'stone'), 'Pinned');
    let log = round(st, [{ actor: 'stone', action: 'break_free' }], 99);
    assert.match(log, /tries to break free of Pinned: Body -40/, log);
    assert.ok(conditions(by(st, 'stone')).some(x => x.name === 'Pinned'), `failed: still pinned\n${log}`);
    st = setup([[keeper([]), 'player', 0], [golem(), 'enemy', 1]]);
    putCondition(st, by(st, 'ash'), by(st, 'stone'), 'Pinned');
    log = round(st, [{ actor: 'stone', action: 'break_free' }]);
    assert.doesNotMatch(log, /tries to break free/, log);
    assert.ok(!conditions(by(st, 'stone')).some(x => x.name === 'Pinned'), log);
});

test('the trial: a Golem kept pinned 5 turns sends stone-vow once; not before, not for another race; nothing is logged', () => withSignals((got) => {
    let st = setup([[keeper(PEACE), 'player', 0], [golem(), 'enemy', 1]]);
    putCondition(st, by(st, 'ash'), by(st, 'stone'), 'Pinned');
    let log = '';
    for (let i = 0; i < 4; i++) log += round(st);
    assert.deepEqual(got, []);
    log += round(st);
    assert.deepEqual(got, ['stone-vow']);
    for (let i = 0; i < 3; i++) log += round(st);
    assert.deepEqual(got, ['stone-vow'], 'once a fight');
    assert.doesNotMatch(log, /stone|vow/i, 'hidden');
    got.length = 0;
    st = setup([[keeper(PEACE), 'player', 0], [plain('bo'), 'enemy', 1]]);
    putCondition(st, by(st, 'ash'), by(st, 'bo'), 'Pinned');
    for (let i = 0; i < 6; i++) round(st);
    assert.deepEqual(got, [], 'only a Golem');
}));

test('the trial past 5 (Half-stone): held to 10, golemhood; the Golem dead or broken free before that, stone-vow-broken', () => withSignals((all) => {
    // (the Peacekeeper's own stone-vow still goes out: Progression's milestone ignores it for a Half-stone)
    const got = () => all.filter(x => x !== 'stone-vow');
    // the fight's first turn started before the pin (a Half-stone holding nothing there has lost it): start the count clean
    const fresh = (st) => { by(st, 'ash').trigFight = {}; all.length = 0; };
    let st = setup([[keeper(HALF), 'player', 0], [golem(), 'enemy', 1]]);
    putCondition(st, by(st, 'ash'), by(st, 'stone'), 'Pinned');
    by(st, 'stone').conditions.find(x => x.name === 'Pinned').held = 5;
    fresh(st);
    for (let i = 0; i < 4; i++) round(st);
    assert.deepEqual(got(), []);
    round(st);
    assert.deepEqual(got(), ['golemhood']);
    // the golem dies at 7: the hold is gone
    all.length = 0;
    st = setup([[keeper(HALF), 'player', 0], [golem(), 'enemy', 1], [plain('foe'), 'enemy', 3]]);
    putCondition(st, by(st, 'ash'), by(st, 'stone'), 'Pinned');
    by(st, 'stone').conditions.find(x => x.name === 'Pinned').held = 6;
    fresh(st);
    round(st);
    killNow(st, by(st, 'stone'));
    assert.equal(by(st, 'stone').status, 'dead');
    round(st);
    assert.deepEqual(got(), ['stone-vow-broken']);
    // broken free at 6 and pinned again: the count starts over, so it is lost
    all.length = 0;
    st = setup([[keeper(HALF), 'player', 0], [golem(), 'enemy', 1]]);
    putCondition(st, by(st, 'ash'), by(st, 'stone'), 'Pinned');
    by(st, 'stone').conditions.find(x => x.name === 'Pinned').held = 6;
    fresh(st);
    round(st, [{ actor: 'stone', action: 'break_free' }], 1);
    assert.ok(!conditions(by(st, 'stone')).some(x => x.name === 'Pinned'));
    assert.deepEqual(got(), ['stone-vow-broken']);
}));

test('a Half-stone that starts a later fight with no Golem in its hold has lost the trial: stone-vow-broken', () => withSignals((all) => {
    setup([[keeper(HALF), 'player', 0], [plain('bo'), 'enemy', 1]]);
    assert.deepEqual(all, ['stone-vow-broken']);
}));

test('Clubbish hands (no-hold): nothing in hand, and readying a weapon is refused', () => {
    const st = setup([[{ ...keeper(HALF), held: { primary: 'Sword', off: '' } }, 'player', 0], [golem(), 'enemy', 1]]);
    const ash = by(st, 'ash');
    assert.deepEqual(ash.held, []);
    st.turnLog = [];
    playerAction(st, { actor: 'ash', action: 'swap', weapon: 'Sword Attack' });
    assert.match(st.turnLog.join('\n'), /hands can't hold anything/);
    assert.deepEqual(ash.held, []);
});

test('the Part-golem and Golemhood conditions: for good, own rows kept; only Golemhood refreshes', () => {
    hooks.form = (c, race, opts) => ({ ...plain(c.name), name: c.name, race, hp: 40, _keepOwn: opts.keepOwn });
    try {
        const st = setup([[keeper(PEACE), 'player', 0], [golem(), 'enemy', 1]]);
        const ash = by(st, 'ash');
        ash.hp = 5;
        putCondition(st, ash, ash, 'Part-golem');
        assert.equal(ash.shape?.race, 'Part-golem');
        assert.ok(ash.hp < ash.maxHp, 'no refresh');
        putCondition(st, ash, ash, 'Golemhood');
        assert.equal(ash.shape?.race, 'Golem');
        assert.equal(ash.hp, ash.maxHp, 'refreshed');
        assert.ok(conditions(ash).filter(x => x.race).every(x => x.irreversible));
    } finally { hooks.form = null; }
});

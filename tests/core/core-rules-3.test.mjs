// The third batch of Core spells in a fight (CORE-RULES-2.md, Batch 3). Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat, sideOut } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction, endTurn, setReview, runPlan } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { putCondition, conditions } from '../../src/engine/effects.js';
import { cancelForm, syncRaceForm, lastingRace } from '../../src/engine/transform.js';
import { hooks } from '../../src/engine/hooks.js';
import { bindFight } from '../../src/engine/vars.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const fx = (name, args = [], from = 'Trait') => ({ name, args, from, row: 'trait' });
const plain = (name, macros = [], opts = {}) => ({ ...soldier(name, opts), macros });
const spell = (ch, name, effect, args, row = {}) => ({ ...ch, macros: [...ch.macros, { name: effect, args, from: name, row: 'ability' }],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 90, ability: 'spell', attack: true, use: 'ranged', aim: 'any', range: 20, hits: 'auto', cost: 1, resource: 'Fatigue', ...row }] });

/** ash (and more of the player's side) against bo, turns by side. */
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
const logOf = (st) => st.turnLog.join('\n');
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return logOf(st); };
const enemyTurn = (st) => { setReview(st, { steps: [], reactions: [], narration: '' }); runPlan(st); endTurn(st); startPlayerTurn(st); };

test('Stop-time: one more turn right after this one, once a round', () => {
    const st = setup([[spell(plain('ash'), 'Stop-time', 'stop-time', [], { aim: 'self' }), 'player', 0], [plain('bo'), 'enemy', 5]]);
    assert.match(act(st, { action: 'attack', weapon: 'Stop-time' }), /ash gets another turn after this one/);
    endTurn(st);
    assert.equal(st.next, 'player', 'ash goes again before the enemy');
    assert.deepEqual(st.turnIds, ['ash']);
    const round = st.round;
    startPlayerTurn(st);
    assert.match(act(st, { action: 'attack', weapon: 'Stop-time' }), /already used once this round/);
    endTurn(st);
    assert.equal(st.next, 'enemy');
    assert.equal(st.round, round, 'the extra turn is in the same round');
    assert.equal(st.turnIds, undefined);
});

test('Resurrect: a fresh body lives again with a share of its Health; a destroyed one does not', () => {
    const st = setup([[spell(plain('ash'), 'Resurrect', 'resurrect', ['0.5']), 'player', 0], [plain('cy'), 'player', 1], [plain('bo'), 'enemy', 5]]);
    const cy = by(st, 'cy');
    cy.status = 'dead'; cy.hp = -10; cy.corpse = 'fresh';
    assert.match(act(st, { action: 'attack', target: 'cy', weapon: 'Resurrect' }), /cy lives again \(Resurrect by ash\): HP 5\/10/);
    assert.equal(cy.status, 'ok');
    const st2 = setup([[spell(plain('ash'), 'Resurrect', 'resurrect', ['0.5']), 'player', 0], [plain('cy'), 'player', 1], [plain('bo'), 'enemy', 5]]);
    const cy2 = by(st2, 'cy');
    cy2.status = 'dead'; cy2.hp = -10; cy2.corpse = 'destroyed';
    act(st2, { action: 'attack', target: 'cy', weapon: 'Resurrect' });
    assert.equal(cy2.status, 'dead', 'ash to cinders: no coming back');
});

test('Wall of Ice: placed on an empty spot only; nobody walks through it; it keeps no side in the fight', () => {
    hooks.summon = (name) => (name === 'Ice Wall' ? { ...plain('Ice Wall', [fx('wall', [], 'Ice Wall')]), name: 'Ice Wall', hp: 15, combat: [], rollables: [] } : null);
    try {
        const st = setup([[spell(plain('ash'), 'Wall of Ice', 'place', ['Ice Wall', '0'], { anywhere: true }), 'player', 0], [plain('bo'), 'enemy', 6]]);
        assert.match(act(st, { action: 'attack', target: 'bo', spot: 6, weapon: 'Wall of Ice' }), /bo stands there · the spot is taken/);
        assert.match(act(st, { action: 'attack', target: 'bo', spot: 3, weapon: 'Wall of Ice' }), /ice_wall stands at 3/);
        const wall = st.combatants.find(c => c.homebrew?.wall);
        assert.ok(wall);
        st.turnLog = [];
        playerAction(st, { actor: 'ash', action: 'move', target: 'bo', yards: 5 });
        assert.match(logOf(st), /stopped by ice_wall/);
        assert.equal(by(st, 'ash').pos, 2);
        by(st, 'ash').status = 'dead';
        assert.equal(sideOut(st, 'player'), true, 'a wall alone is no side');
    } finally { hooks.summon = null; }
});

test('Rotting Flesh: in 3 turns the target dies and rises as the caster\'s skeleton; Cleanse cures it; an Awesome Beast is immune', () => {
    hooks.summon = (name) => (name === 'Skeleton' ? { ...plain('Skeleton'), name: 'Skeleton' } : null);
    try {
        const st = setup([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 5], [plain('cy'), 'enemy', 6]]);
        forceDice(99, 99, 99); // bo fails its Vigor roll
        putCondition(st, by(st, 'ash'), by(st, 'bo'), 'Rotting flesh');
        clearForcedDice();
        assert.ok(conditions(by(st, 'bo')).some(x => x.name === 'Rotting flesh'));
        for (let i = 0; i < 3; i++) { endTurn(st); enemyTurn(st); }
        assert.equal(by(st, 'bo').status, 'dead');
        const sk = st.combatants.find(c => c.raisedFrom === 'bo');
        assert.ok(sk, 'a skeleton rose');
        assert.equal(sk.side, 'player');
        assert.ok(CORE_EFFECTS.find(e => e.name === 'cleanse').ends.includes('Rotting flesh'));
        const st2 = setup([[plain('ash'), 'player', 0], [plain('bo', [fx('deathless', [], 'Awesome Beast')]), 'enemy', 5]]);
        assert.equal(putCondition(st2, by(st2, 'ash'), by(st2, 'bo'), 'Rotting flesh'), null);
    } finally { hooks.summon = null; }
});

test('Living Lightning: a form for good: no cancelling, no changing back when beaten, the race to write back', () => {
    const was = hooks.form;
    hooks.form = () => ({ ...plain('ash'), hp: 20, fp: 15, resources: [{ name: 'Fatigue', max: 15 }] });
    try {
        const st = setup([[spell(plain('ash'), 'Living Lightning', 'living-lightning', [], { aim: 'self' }), 'player', 0], [plain('bo'), 'enemy', 5]]);
        act(st, { action: 'attack', weapon: 'Living Lightning' });
        const ash = by(st, 'ash');
        assert.equal(ash.shape?.race, 'Greater Lightning Elemental');
        assert.equal(cancelForm(st, ash), false);
        assert.equal(lastingRace(ash), 'Greater Lightning Elemental');
        ash.hp = 0;
        syncRaceForm(st, ash);
        assert.equal(ash.shape?.race, 'Greater Lightning Elemental', 'beaten, it stays what it became');
    } finally { hooks.form = was; }
});

test('Fatherland: 10 yards around the caster both ways burn for 6 rounds; ground zero is spared until the caster leaves it', () => {
    const ch = spell(plain('ash'), 'Fatherland', 'hellscape', ['10', '6', '1d6'], { aim: 'self', hits: 'direct' });
    ch.macros.push({ name: 'damage', args: ['1d6', 'damage-fire'], from: 'Fatherland', row: 'ability' });
    const st = setup([[ch, 'player', 0], [plain('bo'), 'enemy', 8], [plain('cy'), 'enemy', 15]]);
    const log = act(st, { action: 'attack', weapon: 'Fatherland' }, 5, 3, 3, 3, 3);
    assert.match(log, /10 yd around/, log);
    assert.ok(!/ash \(0 yd\)/.test(log), 'ground zero is no part of it');
    assert.match(log, /bo \(8 yd\)/);
    assert.ok(!/cy \(/.test(log), 'cy at 15 yd is outside');
    const z = st.zones?.[0];
    assert.equal(z?.radius, 10);
    assert.equal(z?.left, 6);
    assert.equal(z?.inner, 0.5);
    st.turnLog = [];
    playerAction(st, { actor: 'ash', action: 'move', target: 'bo', yards: 2 });
    endTurn(st); setReview(st, { steps: [], reactions: [], narration: '' }); runPlan(st); endTurn(st);
    assert.match(st.lastResults.join('\n'), /Fatherland \(zone, 6 rounds left\): ash, bo/, 'off ground zero, ash is in it');
});

test('Fatherland with Controlled Chaos: neither the blast nor the hellscape harms the caster or its side', () => {
    const ch = spell(plain('ash', [fx('spare-allies', ['spell'], 'Controlled Chaos')]), 'Fatherland', 'hellscape', ['10', '6', '1d6'], { aim: 'self', hits: 'direct' });
    ch.macros.push({ name: 'damage', args: ['1d6', 'damage-fire'], from: 'Fatherland', row: 'ability' });
    const st = setup([[ch, 'player', 0], [plain('cy'), 'player', 3], [plain('bo'), 'enemy', 8]]);
    const log = act(st, { action: 'attack', weapon: 'Fatherland' }, 5, 3, 3, 3, 3);
    assert.ok(!/cy \(/.test(log), log);
    assert.equal(st.zones?.[0]?.spares, 'player');
    st.turnLog = [];
    playerAction(st, { actor: 'ash', action: 'move', target: 'bo', yards: 2 });
    endTurn(st); setReview(st, { steps: [], reactions: [], narration: '' }); runPlan(st); endTurn(st);
    assert.match(st.lastResults.join('\n'), /Fatherland \(zone, 6 rounds left\): bo\n/);
});

test('the immaterial pass through solid things (an ice wall, a living tree)', () => {
    hooks.summon = (name) => ({ ...plain(name, [fx(name === 'Ice Wall' ? 'wall' : 'solid', [], name)]), name, combat: [], rollables: [] });
    try {
        const ghost = spell(plain('ash', [fx('immaterial', [], 'Immaterial')]), 'Wall of Ice', 'place', ['Ice Wall', '0'], { anywhere: true });
        const st = setup([[ghost, 'player', 0], [plain('bo'), 'enemy', 6]]);
        act(st, { action: 'attack', target: 'bo', spot: 3, weapon: 'Wall of Ice' });
        st.turnLog = [];
        playerAction(st, { actor: 'ash', action: 'move', target: 'bo', yards: 5 });
        assert.ok(!/stopped by/.test(logOf(st)), logOf(st));
        assert.equal(by(st, 'ash').pos, 5);
    } finally { hooks.summon = null; }
});

test('Stop-time with Core initiative (each creature its own turn): the caster goes again before the next in the order', () => {
    const rules = normalizeRules({ ...CORE_RULES, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds([
        { name: 'ash', ch: spell(plain('ash'), 'Stop-time', 'stop-time', [], { aim: 'self' }), side: 'player', controller: 'user', pos: 0 },
        { name: 'bo', ch: plain('bo'), side: 'enemy', controller: 'llm', pos: 5 },
    ]);
    forceDice(6, 1);
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    clearForcedDice();
    bindFight(st);
    assert.deepEqual(st.turnIds, ['ash'], 'ash rolled higher');
    startPlayerTurn(st);
    const round = st.round;
    act(st, { action: 'attack', weapon: 'Stop-time' });
    endTurn(st);
    assert.deepEqual(st.turnIds, ['ash']);
    assert.equal(st.round, round);
    startPlayerTurn(st);
    assert.match(act(st, { action: 'attack', weapon: 'Stop-time' }), /already used once this round/);
    endTurn(st);
    assert.deepEqual(st.turnIds, ['bo']);
});

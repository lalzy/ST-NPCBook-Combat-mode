import { packFor } from '../../src/engine/system.js';
// The test report's items (A1–A13, B2–B7) and choices (B1). Earlier header: reactions and home-brew callbacks at every stage, condition forms, concentration, countdowns, summons, auto-hit
// conditions and armor on damage tracks. Every behavior here comes from rule data in the test, none from the engine.
import { withOldActions } from '../fixtures/old-actions.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { attack, applyDamage, execStep } from '../../src/engine/resolve.js';
import { putCondition, conditions, dropOrphans } from '../../src/engine/effects.js';
import * as awaitTriggers from '../../src/engine/triggers.js';
import { inReach } from '../../src/engine/geometry.js';
import { tickCountdowns, startCountdown, addCombatant } from '../../src/engine/scenario.js';
import { hooks } from '../../src/engine/hooks.js';
import { buildPrompt } from '../../src/llm/prompt.js';
import { parseReply } from '../../src/llm/parse.js';
import { setReview, runPlan } from '../../src/engine/turns.js';

const D20 = normalizePack({ id: 'd20-trig', base: GENERIC_D20 });
const CLASSIC = packFor(normalizeRules({}), 'classic-3d6');

const hero = (over = {}) => ({
    key: 'npc-book-sheet:kara', sourceId: 'npc-book-sheet', name: 'Kara (you)', hp: 20, move: 6, speed: 6, ac: 12,
    attrs: { Str: 10, Dex: 10, Con: 10, Will: 14 },
    combat: [
        { group: 'Attack', name: 'Mace Attack', target: 5 },
        { group: 'Damage', kind: 'damage', name: 'Mace Damage', n: 0, sides: 6, add: 6, type: 'bludgeoning' },
    ],
    ...over,
});
const foe = (over = {}) => ({
    key: 'npc-book-sheet:ogre', sourceId: 'npc-book-sheet', name: 'Ogre', hp: 30, move: 6, speed: 5, ac: 12, dr: 0,
    attrs: { Str: 10, Dex: 10, Con: 10, Will: 10 },
    combat: [{ group: 'Attack', name: 'Club Attack', target: 4 }, { group: 'Damage', kind: 'damage', name: 'Club Damage', n: 0, sides: 6, add: 3, type: 'bludgeoning' }],
    ...over,
});

function fight(rules = {}, { a = hero(), b = foe(), pack = D20, countdowns = [], gap = 1 } = {}) {
    const r = normalizeRules(withOldActions(rules));
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: gap },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, r, pack));
    return createCombat({ title: 'T', scene: 'S', combatants, rules: r, pack, first: 'player', countdowns });
}

const by = (st, id) => st.combatants.find(c => c.id === id);
const weapon = (c, name) => c.weapons.find(w => w.name.startsWith(name));
const logText = (st) => st.turnLog.join('\n');

test('A1 strike at "move": an opportunity attack is a real attack roll against the mover', () => {
    const rules = { reactions: { stages: ['move'], list: [{ name: 'Opportunity attack', at: 'move', who: 'enemy', reaction: true, perTurn: 1, effect: { strike: true } }] } };
    const st = fight(rules);
    forceDice(15); // the ogre's club: 15 + 4 vs AC 12
    execStep(st, { actor: 'kara', action: 'retreat', target: 'ogre', yards: 5 }, 'player');
    clearForcedDice();
    assert.match(logText(st), /ogre reacts: Opportunity attack/);
    assert.match(logText(st), /ogre Club Attack → kara/);
    assert.ok(by(st, 'kara').hp < 20, logText(st));
});

test('A2 dice in hp; A3 {T_AC}; A8 pay needs the resource', () => {
    const rules = { hooks: [
        { name: 'Drain', at: 'turnStart', who: 'self', effect: { hp: '-1d6 - 2' } },
        { name: 'Check AC', at: 'turnStart', who: 'self', if: '{T_AC} == 0', effect: { text: 'never' } },
    ] };
    const st = fight(rules);
    const k = by(st, 'kara');
    forceDice(4);
    awaitTriggers.runTriggers(st, 'turnStart', { subject: k, other: by(st, 'ogre') });
    clearForcedDice();
    assert.equal(k.hp, 14, logText(st));
    // pay from a resource with max 0: it doesn't fire
    const st2 = fight({ hooks: [{ name: 'Take it', at: 'turnStart', who: 'self', pay: { Severe: '1' }, effect: { text: 'took a severe one' } }] }, { a: hero({ resources: [{ name: 'FP', max: 5 }, { name: 'Severe', max: 0 }] }) });
    awaitTriggers.runTriggers(st2, 'turnStart', { subject: by(st2, 'kara') });
    assert.ok(!/took a severe one/.test(logText(st2)), logText(st2));
});

test('A4 a condition put on mid-stage answers that stage; A7 {DAMAGE} chains', () => {
    const rules = {
        conditions: [{ name: 'Tagged', turns: 1, on: [{ name: 'Tag lands', at: 'move', who: 'self', effect: { text: 'tag lands now' } }] }],
        reactions: { stages: ['move'], list: [{ name: 'Tag', at: 'move', who: 'enemy', reaction: true, effect: { condition: 'Tagged', conditionOn: 'other' } }] },
        hooks: [
            { name: 'Mild', at: 'damage', who: 'self', if: '{DAMAGE} > 0', effect: { damage: 'max(0, {DAMAGE} - 2)' } },
            { name: 'Moderate', at: 'damage', who: 'self', if: '{DAMAGE} > 0', effect: { damage: 'max(0, {DAMAGE} - 4)' } },
        ],
    };
    const st = fight(rules);
    execStep(st, { actor: 'kara', action: 'retreat', target: 'ogre', yards: 2 }, 'player');
    assert.match(logText(st), /tag lands now/, logText(st));
    applyDamage(st, by(st, 'kara'), by(st, 'ogre'), weapon(by(st, 'kara'), 'Mace')); // 6 − 2 − 4 = 0
    assert.equal(by(st, 'ogre').hp, 30, logText(st));
});

test('A5 a countered summon does not arrive', () => {
    const wolf = foe({ key: 'npc-book-sheet:wolf', name: 'Wolf', hp: 8 });
    hooks.summon = () => wolf;
    try {
        const rules = {
            macros: [{ name: 'call', params: ['who'], on: [{ at: 'cast', who: 'self', effect: { summon: { name: '{who}' } } }] }],
            reactions: { stages: ['cast'], list: [{ name: 'Counter', at: 'cast', who: 'enemy', reaction: true, only: ['spell'], effect: { cancel: true } }] },
        };
        const k = hero({ macros: [{ name: 'call', args: ['Wolf'], arg: 'Wolf', from: 'Call', row: 'ability' }], combat: [{ group: 'Abilities', kind: 'roll', name: 'Call', target: 5, ability: 'spell', attack: true, aim: 'self', hits: 'auto' }, ...hero().combat] });
        const st = fight(rules, { a: k });
        execStep(st, { actor: 'kara', action: 'cast', target: 'kara', weapon: 'Call' }, 'player');
        assert.match(logText(st), /is countered/);
        assert.ok(!st.combatants.some(c => c.name === 'Wolf'), logText(st));
    } finally { hooks.summon = null; }
});

test('A9 dice in a condition dr; A10 a param that clashes is refused; A11 a row trigger answers its own row only', () => {
    const st = fight({ conditions: [{ name: 'Ward', turns: 3, mods: { dr: '1d6' } }] });
    forceDice(4);
    putCondition(st, null, by(st, 'kara'), 'Ward');
    clearForcedDice();
    assert.equal(conditions(by(st, 'kara'))[0].mods.dr, 4);
    const bad = [];
    normalizeRules({ macros: [{ name: 'mp-cost', params: ['n'], scale: { max: '3', cost: '{N}' } }] }, bad);
    const rr = normalizeRules({ macros: [{ name: 'mp-cost', params: ['n'], scale: { max: '3', cost: '{N}' } }] });
    assert.equal(rr.macros.length, 0);
    // a trigger written on one spell answers that spell's casts, not the sword's attacks
    const k = hero({ macros: [{ name: 'chant', args: [], from: 'Chant', row: 'ability' }], combat: [{ group: 'Abilities', kind: 'roll', name: 'Chant', target: 5, ability: 'spell', attack: true, aim: 'self', hits: 'auto' }, ...hero().combat] });
    const s2 = fight({ macros: [{ name: 'chant', on: [{ at: 'declare', who: 'self', effect: { text: 'chanting' } }] }] }, { a: k });
    forceDice(15);
    execStep(s2, { actor: 'kara', action: 'attack', target: 'ogre', weapon: 'Mace' }, 'player');
    clearForcedDice();
    assert.ok(!/chanting/.test(logText(s2)), logText(s2));
    execStep(s2, { actor: 'kara', action: 'cast', target: 'kara', weapon: 'Chant' }, 'player');
    assert.match(logText(s2), /chanting/);
});

test('A6 an extra action ends with the concentration that holds it; A12/A13 phases before any roll, defenses too', () => {
    const rules = { conditions: [{ name: 'Hasted', turns: 10, concentration: true, mods: { actions: '1' } }, { name: 'Ethereal', turns: 10, phase: 'ethereal', affects: ['ethereal'] }],
        macros: [{ name: 'haste-cond', attack: { condition: ['Hasted'] } }] };
    const k = hero({ macros: [{ name: 'haste-cond', args: [], from: 'Haste', row: 'ability' }], combat: [{ group: 'Abilities', kind: 'roll', name: 'Haste', target: 20, ability: 'spell', attack: true, aim: 'ally', hits: 'auto' }, ...hero().combat] });
    const st = fight(rules, { a: k });
    execStep(st, { actor: 'kara', action: 'cast', target: 'kara', weapon: 'Haste' }, 'player');
    const kk = by(st, 'kara');
    assert.ok(conditions(kk).some(x => x.name === 'Hasted'), logText(st));
    kk.conditions = conditions(kk).filter(x => x.name !== 'Hasted');
    dropOrphans(st);
    assert.ok(!conditions(kk).some(x => x.name === 'Hasted'), logText(st));
    // ethereal: no roll at all
    putCondition(st, null, by(st, 'ogre'), 'Ethereal');
    st.turnLog = [];
    execStep(st, { actor: 'kara', action: 'attack', target: 'ogre', weapon: 'Mace' }, 'player');
    assert.match(logText(st), /can't reach ogre · step skipped/);
    assert.ok(!/vs AC/.test(logText(st)), logText(st));
});

// ── B1: the player's choice (react or not, what symbols buy) ──

import { enqueue, runQueue } from '../../src/engine/resolve.js';
import { choose } from '../../src/engine/turns.js';
import { runUnit, resume } from '../../src/engine/choices.js';
import { runTriggers } from '../../src/engine/triggers.js';

const SHIELD_ME = {
    macros: [{ name: 'shield-spell', on: [{ name: 'Shield', at: 'hit', reaction: true, perTurn: 1, effect: { mod: '5' } }] }],
};
const shieldKara = () => hero({ macros: [{ name: 'shield-spell', args: [], from: 'Shield', row: 'ability' }] });
const clubKara = (st) => { enqueue(st, { t: 'step', step: { actor: 'ogre', action: 'attack', target: 'kara', weapon: 'Club' }, source: 'plan' }); runQueue(st); };

test('B1 reactions.ask: the player is asked, the step waits, and runs on with the same dice', () => {
    const st = fight({ ...SHIELD_ME, reactions: { stages: ['hit'], ask: true } }, { a: shieldKara() });
    forceDice(10); // 10 + 4 = 14 vs AC 12: hits by 2
    clubKara(st);
    clearForcedDice();
    assert.equal(st.pending?.type, 'react', logText(st));
    assert.equal(st.pending.owner, 'kara');
    assert.match(st.pending.what, /ogre's Club.* would hit kara by 2/);
    assert.deepEqual(st.pending.options.map(o => o.name), ['Shield']);
    assert.match(st.pending.options[0].does, /\+5/);
    assert.ok(!/ogre Club/.test(logText(st)), 'nothing of the step is logged while it waits');
    // plain JSON: a reload in the middle keeps the question
    const saved = JSON.parse(JSON.stringify(st));
    choose(saved, 0);
    assert.equal(saved.pending, null);
    assert.match(logText(saved), /ogre Club Attack → kara.*14/);
    assert.match(logText(saved), /kara reacts: Shield/);
    assert.equal(by(saved, 'kara').hp, 20, logText(saved));
    // "Don't react": the blow lands (0d6 + 3)
    choose(st, -1);
    assert.match(logText(st), /kara doesn't react/);
    assert.equal(by(st, 'kara').hp, 17, logText(st));
});

test('B1 no ask: automatic as before; a trigger\'s own ask overrides; LLM-controlled owners are never asked', () => {
    let st = fight({ ...SHIELD_ME, reactions: { stages: ['hit'] } }, { a: shieldKara() });
    forceDice(10); clubKara(st); clearForcedDice();
    assert.equal(st.pending, null);
    assert.match(logText(st), /kara reacts: Shield/);
    const askOff = { macros: [{ name: 'shield-spell', on: [{ ...SHIELD_ME.macros[0].on[0], ask: false }] }], reactions: { stages: ['hit'], ask: true } };
    st = fight(askOff, { a: shieldKara() });
    forceDice(10); clubKara(st); clearForcedDice();
    assert.equal(st.pending, null);
    assert.match(logText(st), /kara reacts: Shield/);
    const askOn = { macros: [{ name: 'shield-spell', on: [{ ...SHIELD_ME.macros[0].on[0], ask: true }] }], reactions: { stages: ['hit'] } };
    st = fight(askOn, { a: shieldKara() });
    forceDice(10); clubKara(st); clearForcedDice();
    assert.equal(st.pending?.type, 'react');
    // the ogre (LLM) has Shield and kara attacks it: no question
    const ogre = foe({ macros: [{ name: 'shield-spell', args: [], from: 'Shield', row: 'ability' }] });
    st = fight({ ...SHIELD_ME, reactions: { stages: ['hit'], ask: true } }, { b: ogre });
    forceDice(9);
    enqueue(st, { t: 'step', step: { actor: 'kara', action: 'attack', target: 'ogre', weapon: 'Mace' }, source: 'player' }); runQueue(st);
    clearForcedDice();
    assert.ok(st.pending?.type !== 'react', logText(st));
    assert.match(logText(st), /ogre reacts: Shield/);
});

test('B1 spend: the roller picks what the left-over symbols buy; an LLM-controlled roller spends in list order', () => {
    const rules = { conditions: [{ name: 'Inspired', turns: 1 }], spend: [{ name: 'Inspire', at: 'roll', effect: { condition: 'Inspired' } }, { name: 'Recover', at: 'roll', effect: { text: 'recovers' } }] };
    const st = fight(rules);
    const roll = (s) => { const k = by(s, 'kara'); k.lastRoll = { symbols: { boon: 3 }, level: '', spendable: [{ name: 'Inspire', symbol: 'boon', cost: 2 }, { name: 'Recover', symbol: 'boon', cost: 1 }] }; runTriggers(s, 'roll', { subject: k, other: by(s, 'ogre'), w: weapon(k, 'Mace') }); };
    const unit = (s) => runUnit(s, { t: 'test' }, () => roll(s));
    assert.equal(unit(st), true);
    assert.equal(st.pending.type, 'spend');
    assert.deepEqual(st.pending.left, { boon: 3 });
    assert.deepEqual(st.pending.options.map(o => `${o.name}:${o.max}`), ['Inspire:1', 'Recover:3']);
    resume(st, { Inspire: 1, Recover: 5 }, (s) => unit(s));
    assert.match(logText(st), /kara spends 2 boon: Inspire/);
    assert.match(logText(st), /kara spends 1 boon: Recover/);
    assert.ok(conditions(by(st, 'kara')).some(c => c.name === 'Inspired'));
    // LLM-controlled: as much as it can, in list order
    const s2 = fight(rules);
    by(s2, 'kara').controller = 'llm';
    roll(s2);
    assert.match(logText(s2), /kara spends 2 boon: Inspire/);
    assert.match(logText(s2), /kara spends 1 boon: Recover/);
});

import { choiceModal, choiceClick } from '../../src/ui/views/choice.js';

test('B1 the pop-up: reactions with their costs and "Don\'t react"; spend with +/− and Done', () => {
    const st = fight({ ...SHIELD_ME, reactions: { stages: ['hit'], ask: true } }, { a: shieldKara() });
    forceDice(10); clubKara(st); clearForcedDice();
    const html = choiceModal(st, {});
    assert.match(html, /React\?/);
    assert.match(html, /would hit kara by 2/);
    assert.match(html, /Shield/);
    assert.match(html, /Don't react/);
    assert.deepEqual(choiceClick(st, {}, { act: 'choose', i: '-1' }), { value: -1 });
    const sp = { pending: { type: 'spend', owner: 'kara', what: 'kara rolled Mace', left: { boon: 3 }, options: [{ name: 'Inspire', symbol: 'boon', cost: 2, max: 1 }] } };
    const ui = {};
    assert.deepEqual(choiceClick(sp, ui, { act: 'spend-more', name: 'Inspire' }), { redraw: true });
    assert.match(choiceModal(sp, ui), /Left: 1 boon/);
    assert.deepEqual(choiceClick(sp, ui, { act: 'spend-done' }), { value: { Inspire: 1 } });
});

// ── B2–B6 ──

const BOB = { key: 'npcbook:bob', name: 'Bob (you)', hp: 12, move: 5, dr: 0, combat: [{ group: 'Melee', name: 'Sword', target: 14 }, { kind: 'damage', name: 'Sword', n: 1, add: 0, type: 'cut' }] };
const DUEL = { key: 'npcbook:duelist', name: 'Duelist', hp: 12, move: 5, dr: 0, combat: [{ group: 'Melee', name: 'Rapier', target: 14 }, { kind: 'damage', name: 'Rapier', n: 0, add: 4, type: 'imp' }, { group: 'Defenses', name: 'Parry (Rapier)', target: 16 }, { group: 'Defenses', name: 'Dodge', target: 16 }] };

test('B3 at "defended": only names the defense used, {D_<NAME>} is 1 for it', () => {
    const rules = { hooks: [
        { name: 'Riposte', at: 'defended', who: 'self', only: ['parry'], effect: { text: 'riposte!' } },
        { name: 'Sidestep', at: 'defended', who: 'self', if: '{D_DODGE}', effect: { text: 'sidestep!' } },
    ] };
    let st = fight(rules, { pack: CLASSIC, a: BOB, b: DUEL });
    forceDice(3, 3, 3, 3, 3, 3);
    attack(st, by(st, 'bob'), by(st, 'duelist'), weapon(by(st, 'bob'), 'Sword'), 0); // the duelist parries (its best)
    clearForcedDice();
    const parried = /duelist Parry/.test(logText(st));
    assert.equal(/riposte!/.test(logText(st)), parried, logText(st));
    assert.equal(/sidestep!/.test(logText(st)), !parried, logText(st));
});

test('B4 {LEVEL} and {COST} at "cast"', () => {
    const k = hero({ combat: [{ group: 'Abilities', kind: 'roll', name: 'Bolt', target: 7, ability: 'spell', attack: true, aim: 'self', hits: 'auto', cost: 3 }, ...hero().combat], resources: [{ name: 'FP', max: 10 }] });
    const st = fight({ hooks: [{ name: 'Echo', at: 'cast', who: 'self', if: '{LEVEL} == 7', effect: { text: 'cast at level 7' } }, { name: 'Cost', at: 'cast', who: 'self', if: '{COST} > 0', effect: { text: 'it cost something' } }] }, { a: k });
    execStep(st, { actor: 'kara', action: 'cast', target: 'kara', weapon: 'Bolt' }, 'player');
    assert.match(logText(st), /cast at level 7/, logText(st));
    assert.match(logText(st), /it cost something/, logText(st));
});

test('B6 var_<NAME> mods add to the pack\'s dice variables; rangeMods with "to"', async () => {
    const { poolOpts } = await import('../../src/engine/effects.js');
    const pk = normalizePack({ id: 'pool-v', test: 'over', dice: { need: '1', vars: ['SKILL', 'UPGRADE'], kinds: { good: { die: 6, faces: [{}, { hit: 1 }], count: '{SKILL}' }, bad: { die: 6, faces: [{}, { miss: 1 }], count: '{DC}' } } }, symbols: { total: 'hit', cancel: [['hit', 'miss']] }, crit: { mode: 'none' } });
    const st = fight({ conditions: [{ name: 'Focused', turns: 2, mods: { var_upgrade: '1' } }], rangeMods: [{ to: 'pool_bad', table: [{ upTo: 5, mod: 0 }, { upTo: 50, mod: 2 }] }] }, { pack: pk });
    const k = by(st, 'kara');
    putCondition(st, null, k, 'Focused');
    const w = { ...weapon(k, 'Mace'), ranged: true };
    const o = poolOpts(st, k, w, 20);
    assert.equal(o.vars.UPGRADE, 1);
    assert.equal(o.kinds.bad, 2);
    assert.equal(poolOpts(st, k, w, 3).kinds.bad, undefined);
});

test('B2 defense.compare "levels": the higher level stops the attack, a tie goes by the margins', async () => {
    const { opposedRoll } = await import('../../src/engine/resolve.js');
    const pk = normalizePack({ id: 'lv', test: 'under', dice: { count: 1, die: 100 }, crit: { mode: 'none' }, defense: { model: 'opposed', compare: 'levels' },
        levels: [{ name: 'hard', atLeast: '{VALUE} - floor({VALUE} / 2)' }, { name: 'extreme', atLeast: '{VALUE} - floor({VALUE} / 5)' }, { name: 'regular', atLeast: '0' }] });
    const st = fight({}, { pack: pk });
    // the attack: regular, by 10. A hard defense (30 under 60, by 30) stops it.
    forceDice(30);
    assert.equal(opposedRoll(st, 60, { total: 40, margin: 10, success: true, rank: 1 }).success, true);
    // the attack: extreme (rank 3). A hard defense (rank 2) doesn't, whatever its margin.
    forceDice(30);
    assert.equal(opposedRoll(st, 60, { total: 5, margin: 55, success: true, rank: 3 }).success, false);
    // the same level: the bigger margin
    forceDice(50);
    assert.equal(opposedRoll(st, 60, { total: 55, margin: 5, success: true, rank: 1 }).success, true);
    clearForcedDice();
});

// ── your turn: a move is a move ──

import { GENERIC_RULES } from '../fixtures/generic-rules.mjs';
import { putInPosture } from '../../src/engine/posture.js';
import { leftText } from '../../src/engine/economy.js';
import { playerAction } from '../../src/engine/turns.js';
import { playerView } from '../../src/ui/views/player.js';
import { GENERIC, GENERIC_D20 } from '../../../RollDice/tests/fixtures/packs.mjs';

function genericFight() {
    const r = normalizeRules(GENERIC_RULES);
    const pack = normalizePack({ id: 'g', base: GENERIC });
    const a = { key: 'x:user', name: 'user', hp: 10, move: 5, attrs: { Body: 10, Agility: 10 }, combat: [{ group: 'Melee', name: 'Punch', target: 10 }, { kind: 'damage', name: 'Punch', n: 1, add: 0, type: 'cr' }] };
    const b = { key: 'x:gob', name: 'goblin_scout', hp: 10, move: 5, attrs: {}, combat: [{ group: 'Melee', name: 'Knife', target: 10 }] };
    const e = assignIds([{ name: 'user', ch: a, side: 'player', controller: 'user', pos: 0 }, { name: 'goblin_scout', ch: b, side: 'enemy', controller: 'llm', pos: 20 }]);
    const st = createCombat({ title: 'T', scene: 'S', combatants: e.map(x => buildCombatant(x.ch, x, r, pack)), rules: r, pack, first: 'player' });
    st.phase = 'player';
    return st;
}

test('move: its own form (yards; ability and mod behind [+]), it costs the move action only', () => {
    const st = genericFight();
    const u = st.combatants[0];
    putInPosture(st.rules, u, 'Lying down');
    const html = playerView(st, { actor: u.id, action: 'move' });
    assert.ok(!/data-form="target"/.test(html), 'a move shows no target (it goes toward the nearest opponent)');
    assert.match(html, /data-form="yards"[^>]*placeholder="Move 1"/);
    assert.ok(!/data-form="weapon"|data-form="mod"|data-form="location"/.test(html), 'no attack fields on a move');
    assert.match(html, /data-act="form-add" data-field="weapon">[^<]*<[^>]*><\/i> Ability|data-act="form-add" data-field="weapon"[\s\S]*Ability/, 'ability behind [+]');
    assert.match(html, /data-act="form-add" data-field="mod"/, 'mod behind [+]');
    // added from [+]: it shows
    assert.match(playerView(st, { actor: u.id, action: 'move', extra: ['mod'] }), /data-form="mod"/);
    assert.match(html, /Costs 1 move/);
    playerAction(st, { actor: u.id, action: 'move', target: 'goblin_scout', yards: null });
    assert.match(logText(st), /user moves 1 yd toward goblin_scout/);
    assert.equal(leftText(st.rules, u), '1 main, 0 move');
    // posture: only the posture to pick
    const ph = playerView(st, { actor: u.id, action: 'posture' });
    assert.match(ph, /data-form="posture"/);
    assert.match(ph, /Standing · /);
    assert.ok(!/data-form="weapon"|data-form="yards"|data-form="target"/.test(ph));
    // standing up with the move action used: the main action pays for it
    playerAction(st, { actor: u.id, action: 'posture', posture: 'Standing' });
    assert.equal(u.posture.name, 'Standing', logText(st));
    assert.equal(leftText(st.rules, u), '0 main, 0 move');
    // the attack form: target and weapon; aim and mod behind [+]
    const ah = playerView(st, { actor: u.id, action: 'attack' });
    assert.match(ah, /data-form="target"[\s\S]*data-form="weapon"/);
    assert.match(ah, /data-act="form-add" data-field="mod"/);
    // both of its action resources are spent: the button says so and is off, until "override resource" is ticked
    assert.match(ah, /<button[^>]*data-act="do"[^>]*disabled[^>]*>.*Main \+ move spent|<button[^>]*data-act="do"[^>]*disabled/);
    assert.match(ah, /data-override="user"/);
    u.overrideUse = true;
    assert.match(playerView(st, { actor: u.id, action: 'attack' }), /Do it anyway/);
});

test('an attack out of range is still tried: it fails and its action is spent, and the form warns first', () => {
    const st = genericFight();
    const u = st.combatants[0];
    putInPosture(st.rules, u, 'Lying down');
    const html = playerView(st, { actor: u.id, action: 'attack', target: 'goblin_scout' });
    assert.match(html, /gc-range-warn[^<]*<[^>]*><\/i>[^<]*Doing it anyway spends the action and fails/);
    assert.match(html, /Do it \(out of range\)/);
    playerAction(st, { actor: u.id, action: 'attack', target: 'goblin_scout', weapon: null, mod: 0 });
    assert.match(logText(st), /out of range .* fails, the action is spent/);
    assert.equal(leftText(st.rules, u), '0 main, 1 move');
});

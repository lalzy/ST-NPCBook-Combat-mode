// CORE-RULES-2.md (the ghoul's path) in a fight: Endless Hunger (no-heal, no-temp-health), The Last Supper
// (last-supper: a corpse it eats gives it the corpse's max health, uncapped, kept after the fight), the Maw (its maw
// body, Tongue's pull, ancient-maw: deathless while its health is above 30). Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { conditions, putCondition } from '../../src/engine/effects.js';
import { killNow } from '../../src/engine/resolve.js';
import { locationList } from '../../src/engine/locations.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { spentBack } from '../../src/ui/heldBack.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const trait = (name, ...args) => ({ name, args, from: 'Trait', row: 'trait' });
const plain = (name, macros = [], o = {}) => ({ ...soldier(name), macros, ...o });
const ability = (ch, name, effects, row = {}) => ({ ...ch, macros: [...ch.macros, ...effects.map(([e, args = []]) => ({ name: e, args, from: name, row: 'ability' }))],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 80, ability: 'spell', attack: true, use: 'ranged', aim: 'any', range: 20, hits: 'auto', ...row }] });
const HUNGER = [trait('no-heal'), trait('no-temp-health')];
const SUPPER = [...HUNGER, trait('last-supper')];

function setup(list) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds(list.map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return st.turnLog.join('\n'); };

test('Endless Hunger: no heal, no regeneration and no temporary health reach it', () => {
    const healer = (macros) => ability(plain('ash', macros), 'Mend', [['heal', ['2d6']]], { aim: 'self' });
    let st = setup([[healer(HUNGER), 'player', 0], [plain('bo'), 'enemy', 2]]);
    by(st, 'ash').hp = 3;
    let log = act(st, { action: 'cast', target: 'ash', weapon: 'Mend' }, 5, 6, 6);
    assert.equal(by(st, 'ash').hp, 3, log);
    assert.match(log, /no healing reaches ash/, log);
    st = setup([[healer([]), 'player', 0], [plain('bo'), 'enemy', 2]]);
    by(st, 'ash').hp = 3;
    log = act(st, { action: 'cast', target: 'ash', weapon: 'Mend' }, 5, 6, 6);
    assert.ok(by(st, 'ash').hp > 3, `without it the heal lands\n${log}`);
    // temporary health (a meal's Fed) holds nothing for it
    st = setup([[plain('ash', HUNGER), 'player', 0], [plain('bo'), 'enemy', 2]]);
    putCondition(st, by(st, 'ash'), by(st, 'ash'), 'Fed');
    assert.ok(!conditions(by(st, 'ash')).some(x => Number(x.absorb) > 0));
    st = setup([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 2]]);
    putCondition(st, by(st, 'ash'), by(st, 'ash'), 'Fed');
    assert.ok(conditions(by(st, 'ash')).some(x => Number(x.absorb) > 0), 'without it: the absorb');
});

test('The Last Supper: eating a corpse gives its max health on top, past the max; no Fed absorb; the next fight starts from it', () => {
    const eater = ability(plain('ash', SUPPER, { hp: 1 }), 'Eat Corpse', [['eat-corpse']], { aim: 'any', range: 1, use: 'melee' });
    const st = setup([[eater, 'player', 0], [plain('bo', [], { hp: 12 }), 'enemy', 1]]);
    const ash = by(st, 'ash'), bo = by(st, 'bo');
    assert.equal(ash.maxHp, 1);
    killNow(st, bo, 'slain');
    const log = act(st, { action: 'cast', target: 'bo', weapon: 'Eat Corpse' }, 5);
    assert.equal(ash.hp, 13, log);
    assert.equal(ash.maxHp, 1);
    assert.match(log, /devours bo: \+12/, log);
    assert.ok(!conditions(ash).some(x => Number(x.absorb) > 0), 'no temporary health on top');
    // End & send summary: the sheet is told 13 (above its max: written all the same)
    const calls = [];
    ash.npcId = 'user'; ash.hpName = 'Health';
    window.NPCBookSheet = { setCurrent: (k, v) => { calls.push([k, v]); return true; } };
    try { spentBack(st); } finally { delete window.NPCBookSheet; }
    assert.deepEqual(calls.find(c => c[0] === 'user')?.[1]?.Health, 13);
    // what the sheet stored (13 of 1) is where the next fight starts (overfill); without last-supper, capped
    const next = setup([[{ ...plain('ash', SUPPER, { hp: 1 }), current: { hp: 13 } }, 'player', 0], [plain('bo'), 'enemy', 2]]);
    assert.equal(by(next, 'ash').hp, 13);
    const capped = setup([[{ ...plain('ash', [], { hp: 10 }), current: { hp: 13 } }, 'player', 0], [plain('bo'), 'enemy', 2]]);
    assert.equal(by(capped, 'ash').hp, 10);
});

test('the Maw: one location (the maw); Tongue pulls from 6 yards right up to it and pins; deathless while above 30 health', () => {
    const maw = ability(plain('ash', [trait('body', 'maw'), trait('ancient-maw', '30'), ...SUPPER], { hp: 1, held: { primary: '', off: '' }, holdable: [] }), 'Tongue', [['pull', ['6']], ['pin']], { range: 6, hits: 'auto', aim: 'enemy' });
    const st = setup([[maw, 'player', 0], [plain('bo'), 'enemy', 6]]);
    const ash = by(st, 'ash'), bo = by(st, 'bo');
    ash.held = []; ash.inHand = { primary: '', off: '' }; // a maw holds nothing (no arms)
    assert.deepEqual(locationList(st, ash).map(l => l.name), ['maw']);
    const log = act(st, { action: 'cast', target: 'bo', weapon: 'Tongue' }, 5);
    assert.equal(Math.abs(ash.pos - bo.pos), 1, log);
    assert.ok(conditions(bo).some(x => x.name === 'Pinned'), log);
    ash.hp = 31;
    assert.equal(putCondition(st, bo, ash, 'Frozen'), null, 'an old maw: nothing kills it outright');
    ash.hp = 30;
    forceDice(100); // its Vigor resist fails: only the immunity could stop it
    assert.notEqual(putCondition(st, bo, ash, 'Frozen'), null, 'at 30: no more');
    clearForcedDice();
});

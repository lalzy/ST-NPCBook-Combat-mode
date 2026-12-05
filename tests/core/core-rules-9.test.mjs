// Batch 9 Core changes in a fight (CORE-RULES-2.md): Field medic, Madman, Juggler, Ninja, Feint (Magic trick), Spellsword's
// Channel, Standing-wall, and the wall spells (wall-line). Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction, endTurn, setReview, runPlan } from '../../src/engine/turns.js';
import { execStep } from '../../src/engine/resolve.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { conditions } from '../../src/engine/effects.js';
import { leftOf } from '../../src/engine/economy.js';
import { actionCostFor } from '../../src/engine/homebrew.js';
import { isReady } from '../../src/engine/lookup.js';
import { hooks } from '../../src/engine/hooks.js';
import { bindFight } from '../../src/engine/vars.js';
import { setSpace } from '../../src/engine/space.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const fx = (name, args = [], from = 'Trait') => ({ name, args, from, row: 'trait' });
const plain = (name, macros = []) => ({ ...soldier(name), macros });
/** An ability row on `ch` with its effects (macros written on it). */
const ability = (ch, name, effects, row = {}) => ({ ...ch, macros: [...ch.macros, ...effects.map(([e, args = []]) => ({ name: e, args, from: name, row: 'ability' }))],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 90, ability: 'ability', attack: true, use: 'ranged', aim: 'any', range: 20, hits: 'auto', ...row }] });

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
const nextTurn = (st) => { endTurn(st); setReview(st, { steps: [], reactions: [], narration: '' }); runPlan(st); endTurn(st); startPlayerTurn(st); };
const wpn = (c, name) => c.weapons.find(w => w.name === name);

test('Field medic: one bandage a turn is free, the next costs as usual; a new turn frees it again', () => {
    const medic = ability(plain('ash', [fx('field-medic')]), 'Bandage', [['bandage'], ['first-aid']], { aim: 'ally', range: 1 });
    const st = setup([[medic, 'player', 0], [plain('cy'), 'player', 0], [plain('bo'), 'enemy', 5]]);
    const ash = by(st, 'ash');
    assert.equal(actionCostFor(ash, { effect: 'ability' }, wpn(ash, 'Bandage')), 'free');
    const before = leftOf(st.rules, ash);
    act(st, { action: 'cast', target: 'cy', weapon: 'Bandage' });
    assert.deepEqual(leftOf(st.rules, ash), before, logOf(st));
    assert.notEqual(actionCostFor(ash, { effect: 'ability' }, wpn(ash, 'Bandage')), 'free', 'the second one this turn costs');
    act(st, { action: 'cast', target: 'cy', weapon: 'Bandage' });
    assert.notDeepEqual(leftOf(st.rules, ash), before, logOf(st));
    nextTurn(st);
    assert.equal(actionCostFor(ash, { effect: 'ability' }, wpn(ash, 'Bandage')), 'free', 'a new turn');
    const other = setup([[ability(plain('ash'), 'Bandage', [['bandage'], ['first-aid']]), 'player', 0], [plain('bo'), 'enemy', 5]]);
    assert.notEqual(actionCostFor(by(other, 'ash'), { effect: 'ability' }, wpn(by(other, 'ash'), 'Bandage')), 'free', 'not without the trait');
});

test('Madman: drinking a potion and coating a weapon are free; other abilities are not', () => {
    let ch = ability(plain('ash', [fx('madman')]), 'Drink', [['potion'], ['heal']], { aim: 'self' });
    ch = ability(ch, 'Coat weapon', [['coating'], ['venom-coat']], { aim: 'self' });
    ch = ability(ch, 'Kick dirt', [['blind']]);
    const st = setup([[ch, 'player', 0], [plain('bo'), 'enemy', 5]]);
    const ash = by(st, 'ash');
    assert.equal(actionCostFor(ash, { effect: 'ability' }, wpn(ash, 'Drink')), 'free');
    assert.equal(actionCostFor(ash, { effect: 'ability' }, wpn(ash, 'Coat weapon')), 'free');
    assert.notEqual(actionCostFor(ash, { effect: 'ability' }, wpn(ash, 'Kick dirt')), 'free');
    assert.equal(actionCostFor(ash, { effect: 'ability' }, wpn(ash, 'Drink')), 'free', 'no limit a turn');
});

test('Juggler: throws what it does not hold; Ninja: throwing is the minor action', () => {
    const thrower = (macros) => ({ ...plain('ash', macros), combat: [...soldier('ash').combat,
        { group: 'Attack', kind: 'roll', name: 'Knife Attack', target: 60, item: 'Throwing knife', use: 'ranged', ranged: true, range: 10, skillName: 'Throwing' },
        { group: 'Damage', kind: 'damage', name: 'Knife Damage', n: 1, sides: 4, add: 0, type: 'pierce', mult: 1, item: 'Throwing knife' }],
        holdable: [...soldier('ash').holdable, { name: 'Throwing knife', hands: 1 }] });
    const plainSt = setup([[thrower([]), 'player', 0], [plain('bo'), 'enemy', 5]]);
    assert.equal(isReady(plainSt.rules, by(plainSt, 'ash'), wpn(by(plainSt, 'ash'), 'Knife Attack')), false, 'not held: not ready');
    const st = setup([[thrower([fx('juggler')]), 'player', 0], [plain('bo'), 'enemy', 5]]);
    const ash = by(st, 'ash');
    assert.equal(isReady(st.rules, ash, wpn(ash, 'Knife Attack')), true);
    assert.equal(isReady(st.rules, ash, wpn(ash, 'Sword Attack')), true, 'the sword in hand still');
    assert.notEqual(actionCostFor(ash, { effect: 'attack' }, wpn(ash, 'Knife Attack')), 'minor');
    const ninja = setup([[thrower([fx('juggler'), fx('ninja')]), 'player', 0], [plain('bo'), 'enemy', 5]]);
    const n = by(ninja, 'ash');
    assert.equal(actionCostFor(n, { effect: 'attack' }, wpn(n, 'Knife Attack')), 'minor');
    assert.notEqual(actionCostFor(n, { effect: 'attack' }, wpn(n, 'Sword Attack')), 'minor', 'only throwing');
});

test('Feint: rolled against Defense, no damage; the target is Feinted (no block, parry or dodge) for a turn', () => {
    const st = setup([[ability(plain('ash'), 'Feint', [['minor-action'], ['feint']], { hits: 'defense', use: 'melee', range: 1 }), 'player', 0], [plain('bo'), 'enemy', 1]]);
    const hp = by(st, 'bo').hp;
    act(st, { action: 'cast', target: 'bo', weapon: 'Feint' }, 5, 99, 99, 99);
    const bo = by(st, 'bo');
    assert.equal(bo.hp, hp, logOf(st));
    const f = conditions(bo).find(c => c.name === 'Feinted');
    assert.ok(f, logOf(st));
    assert.deepEqual(f.noReactions, ['block', 'parry', 'dodge']);
    assert.equal(actionCostFor(by(st, 'ash'), { effect: 'ability' }, wpn(by(st, 'ash'), 'Feint')), 'minor');
});

test('Channel Fire to weapon: +1d6 fire on the melee weapon\'s hits for 3 turns', () => {
    const st = setup([[ability(plain('ash'), 'Channel Fire to weapon', [['minor-action'], ['channel-fire']], { ability: 'spell', aim: 'self' }), 'player', 0], [plain('bo'), 'enemy', 1]]);
    act(st, { action: 'cast', target: 'ash', weapon: 'Channel Fire to weapon' }, 5);
    const ch = conditions(by(st, 'ash')).find(c => c.name === 'Channelled fire');
    assert.ok(ch, logOf(st));
    assert.equal(ch.turns, 3);
    const log = act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 5, 3, 4);
    assert.match(log, /fire/, log);
    assert.equal(by(st, 'bo').hp, 10 - 5 - 4, log);
});

test('Standing-wall on the line: an enemy can\'t walk past it; once it is down, it can', () => {
    const st = setup([[plain('ash'), 'player', 0], [plain('wa', [fx('standing-wall')]), 'enemy', 3], [plain('bo'), 'enemy', 6]]);
    const log = act(st, { action: 'move', target: 'bo', yards: 5 });
    assert.match(log, /ash is stopped by wa \(it can't get past\)/, log);
    assert.equal(by(st, 'ash').pos, 2);
    const st2 = setup([[plain('ash'), 'player', 0], [plain('wa', [fx('standing-wall')]), 'enemy', 3], [plain('bo'), 'enemy', 6]]);
    by(st2, 'wa').status = 'down';
    act(st2, { action: 'move', target: 'bo', yards: 5 });
    assert.equal(by(st2, 'ash').pos, 5, logOf(st2));
    const st3 = setup([[plain('ash'), 'player', 0], [plain('wa', [fx('standing-wall')]), 'player', 3], [plain('bo'), 'enemy', 6]]);
    act(st3, { action: 'move', target: 'bo', yards: 5 });
    assert.equal(by(st3, 'ash').pos, 5, 'an ally walks past');
});

/** A small square grid (1 square = 1 yd). */
const GRID = {
    id: 'grid', label: 'Grid',
    distance: (a, b) => Math.max(Math.abs(a.pos.x - b.pos.x), Math.abs(a.pos.y - b.pos.y)),
    distanceTo: (c, p) => Math.max(Math.abs(c.pos.x - p.x), Math.abs(c.pos.y - p.y)),
    stepTo(c, p, yards) { let n = 0; while (n < yards && (c.pos.x !== p.x || c.pos.y !== p.y)) { c.pos = { x: c.pos.x + Math.sign(p.x - c.pos.x), y: c.pos.y + Math.sign(p.y - c.pos.y) }; n++; } return n; },
    moveTo(c, p, yards) { return GRID.stepTo(c, p, yards); },
    moveToward(c, t, yards) { let n = 0; while (n < yards && GRID.distance(c, t) > 1) n += GRID.stepTo(c, { x: c.pos.x + Math.sign(t.pos.x - c.pos.x), y: c.pos.y + Math.sign(t.pos.y - c.pos.y) }, 1); return n; },
    moveAway(c, f, yards) { const dx = Math.sign(c.pos.x - f.pos.x) || 1; c.pos = { x: c.pos.x + dx * yards, y: c.pos.y }; return yards; },
    spot: (c, ref, yards) => ({ x: c.pos.x + Math.sign((ref?.pos.x ?? c.pos.x + 1) - c.pos.x) * yards, y: c.pos.y }),
    scatter: (p, yards) => ({ pos: { x: p.x, y: p.y + yards }, text: 'north of' }),
    place(st, c) { if (!c.pos || typeof c.pos !== 'object') c.pos = c.side === 'enemy' ? { x: 5, y: 0 } : { x: 0, y: 0 }; },
    // a wall across the caster's line of sight (from → center): `thick` along that line, `span` across it (straight
    // walls only, a caster on a row or a column: enough for the test)
    inWall(c, center, wall) {
        const along = wall.from && wall.from.x === center.x ? 'y' : 'x', across = along === 'x' ? 'y' : 'x';
        return Math.abs(c.pos[along] - center[along]) <= Number(wall.thick) / 2 && Math.abs(c.pos[across] - center[across]) <= Number(wall.span) / 2;
    },
    parsePos: (s) => { const [x, y] = String(s).split(',').map(Number); return { x, y }; },
    posText: (p) => `${p.x},${p.y}`,
};

test('Standing-wall elsewhere: an enemy next to it can\'t move away; one further off can', () => {
    setSpace(GRID);
    try {
        const st = setup([[plain('ash'), 'player', 0], [plain('wa', [fx('standing-wall')]), 'enemy', 1], [plain('bo'), 'enemy', 6]]);
        const ash = by(st, 'ash'), wa = by(st, 'wa'), bo = by(st, 'bo');
        ash.pos = { x: 0, y: 0 }; wa.pos = { x: 1, y: 0 }; bo.pos = { x: 6, y: 3 };
        st.turnLog = [];
        execStep(st, { actor: 'ash', action: 'move', target: 'bo', yards: 5 }, 'player');
        assert.match(logOf(st), /ash can't move: wa stands in the way \(it holds the line\)/, logOf(st));
        assert.deepEqual(ash.pos, { x: 0, y: 0 });
        execStep(st, { actor: 'ash', action: 'move', to: { x: 0, y: 3 } }, 'player');
        assert.deepEqual(ash.pos, { x: 0, y: 0 }, 'not to a square either');
        wa.pos = { x: 3, y: 0 };
        execStep(st, { actor: 'ash', action: 'move', target: 'bo', yards: 1 }, 'player');
        assert.notDeepEqual(ash.pos, { x: 0, y: 0 }, logOf(st));
    } finally { setSpace(null); }
});

test('wall-line on the line: Wall of Fire is 1 yard wide (thick 1), not the whole blast', () => {
    const fire = (extra) => ability(plain('ash'), 'Wall of Fire', [...extra, ['blast', ['3']], ['zone', ['3', '3', '1d6']]], { ability: 'spell', anywhere: true, hits: 'auto' });
    const st = setup([[fire([['wall-line']]), 'player', 0], [plain('bo'), 'enemy', 10], [plain('cy'), 'enemy', 11]]);
    const log = act(st, { action: 'cast', target: 'bo', weapon: 'Wall of Fire' }, 5, 3, 3, 3, 3);
    assert.match(log, /a wall 1 yd thick .* at 10 · bo \(0 yd\)$/m, log);
    assert.ok(!/cy \(1 yd\)/.test(log), log);
    assert.match(log, /leaves a zone: a wall 1 yd thick/, log);
    const wide = setup([[fire([]), 'player', 0], [plain('bo'), 'enemy', 10], [plain('cy'), 'enemy', 11]]);
    assert.match(act(wide, { action: 'cast', target: 'bo', weapon: 'Wall of Fire' }, 5, 3, 3, 3, 3), /cy \(1 yd\)/, 'without wall-line the blast is 3');
});

test('wall-line elsewhere: 1 yard thick and 10 long (the space\'s inWall); a placed Ice Wall carries its wall before place()', () => {
    setSpace(GRID);
    hooks.summon = (name) => (name === 'Ice Wall' ? { ...plain('Ice Wall', [fx('wall', [], 'Ice Wall')]), name: 'Ice Wall', hp: 15, combat: [], rollables: [] } : null);
    try {
        const fire = ability(plain('ash'), 'Wall of Fire', [['wall-line'], ['blast', ['1']]], { ability: 'spell', anywhere: true, hits: 'auto' });
        const st = setup([[fire, 'player', 0], [plain('bo'), 'enemy', 1], [plain('cy'), 'enemy', 1], [plain('dy'), 'enemy', 1]]);
        by(st, 'ash').pos = { x: 0, y: 0 };
        by(st, 'bo').pos = { x: 5, y: 0 }; by(st, 'cy').pos = { x: 5, y: 4 }; by(st, 'dy').pos = { x: 7, y: 0 };
        const log = act(st, { action: 'cast', target: 'bo', weapon: 'Wall of Fire' }, 5, 3, 3, 3, 3, 3, 3);
        const caught = /at 5,0 · (.*)$/m.exec(log)?.[1] || '';
        assert.match(caught, /bo \(0 yd\)/, log);
        assert.match(caught, /cy \(4 yd\)/, `4 yards along the wall: in it\n${log}`);
        assert.ok(!/dy|ash/.test(caught), `2 yards behind it, or the caster: not in it\n${log}`);
        const ice = ability(plain('ash'), 'Wall of Ice', [['place', ['Ice Wall', '0']], ['wall-line']], { ability: 'spell', anywhere: true, hits: 'auto' });
        let seen = null;
        setSpace({ ...GRID, place: (s, c) => { if (c.name === 'Ice Wall') seen = structuredClone({ pos: c.pos, wall: c.wall }); GRID.place(s, c); } });
        {
            const s2 = setup([[ice, 'player', 0], [plain('bo'), 'enemy', 1]]);
            by(s2, 'ash').pos = { x: 0, y: 0 }; by(s2, 'bo').pos = { x: 8, y: 0 };
            s2.turnLog = [];
            forceDice(5);
            execStep(s2, { actor: 'ash', action: 'attack', target: 'bo', spot: 4, weapon: 'Wall of Ice' }, 'player');
            clearForcedDice();
            assert.ok(seen, logOf(s2));
            assert.deepEqual(seen, { pos: { x: 4, y: 0 }, wall: { thick: 1, span: 10, from: { x: 0, y: 0 } } }, logOf(s2));
            assert.match(logOf(s2), /ice_wall stands at 4,0 \(1 yd thick, 10 yd long off the line\)/);
        }
    } finally { setSpace(null); hooks.summon = null; }
});

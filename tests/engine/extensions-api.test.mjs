// The extension API (EXTENSIONS.md): spaces, asks and events, driven through the engine as another extension would.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { execStep, checkOver } from '../../src/engine/resolve.js';
import { editCombatant } from '../../src/engine/turns.js';
import { buildPrompt } from '../../src/llm/prompt.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { on } from '../../src/engine/hooks.js';
import { setSpace, space } from '../../src/engine/space.js';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { GENERIC_D20 } from '../../../RollDice/tests/fixtures/packs.mjs';

const D20 = normalizePack({ id: 'd20-api', base: GENERIC_D20, defense: { model: 'passive' } });
const sheet = (name, combat = []) => ({ key: `npcbook:${name.toLowerCase()}`, name, hp: 30, fp: 20, move: 6, dr: 0, attrs: { Str: 10, Dex: 10, Will: 10 }, combat });
const BLADE = [{ group: 'Attack', name: 'Blade', target: 5 }, { group: 'Damage', kind: 'damage', name: 'Blade', n: 0, add: 3, type: 'cut' }];

function pair(rules = {}) {
    const R = normalizeRules(rules);
    const entries = assignIds([
        { name: 'Ash', ch: sheet('Ash', BLADE), side: 'player', controller: 'llm', pos: 0 },
        { name: 'Bo', ch: sheet('Bo', BLADE), side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    return createCombat({ title: 't', scene: 's', combatants: entries.map(e => buildCombatant(e.ch, e, R, D20)), rules: R, pack: D20, first: 'player' });
}
const logText = (st) => st.turnLog.join('\n');

/** A small square grid: 1 square = 1 yd, diagonal moves count 1; a wall on column 3 blocks sight. */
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
    place(st, c) { c.pos = c.side === 'enemy' ? { x: 5, y: 0 } : { x: 0, y: 0 }; },
    blocked: (a, t) => (Math.min(a.pos.x, t.pos.x) < 3 && Math.max(a.pos.x, t.pos.x) > 3 ? 'a wall is in the way' : ''),
    posText: (p) => `${p.x},${p.y}`,
    parsePos: (s) => { const [x, y] = String(s).split(',').map(Number); return { x, y }; },
};

test('space: a grid places, measures, moves to a square and blocks reach', () => {
    setSpace(GRID);
    try {
        assert.equal(space().id, 'grid');
        const st = pair();
        const [ash, bo] = st.combatants;
        assert.deepEqual(ash.pos, { x: 0, y: 0 });
        assert.deepEqual(bo.pos, { x: 5, y: 0 });
        // a move to a square (step.to), Move 6 at most
        execStep(st, { actor: 'ash', action: 'move', to: { x: 4, y: 1 } }, 'plan');
        assert.deepEqual(ash.pos, { x: 4, y: 1 }, logText(st));
        assert.match(logText(st), /ash moves 4 yd · 0,0 → 4,1/);
        assert.equal(bo.pos.x, 5);
        // within reach, no wall: the attack is rolled
        forceDice(15);
        execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'plan');
        clearForcedDice();
        assert.match(logText(st), /ash Blade → bo/);
        // the wall: in range but blocked, the reason in the log
        ash.pos = { x: 2, y: 0 }; bo.pos = { x: 4, y: 0 };
        ash.weapons.find(w => w.name === 'Blade').reach = 3;
        execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'player'); // you decide: no action count
        assert.match(logText(st), /a wall is in the way/);
        // a hand edit goes through parsePos / posText
        editCombatant(st, 'bo', 'pos', '7,2');
        assert.deepEqual(bo.pos, { x: 7, y: 2 });
        assert.match(logText(st), /bo position → 7,2/);
    } finally { setSpace(null); }
    assert.equal(space().id, 'line');
});

test('asks: gate vetoes a step, attackMods adds named modifiers, prompt adds lines', () => {
    const st = pair();
    const offs = [
        on('gate', (s, step) => (step.action === 'move' ? 'the floor is lava' : '')),
        on('attackMods', (s, a, t) => (t.id === 'bo' ? { label: 'cover', n: -2 } : null)),
        on('prompt', () => '[Map] Bo stands behind a low wall.'),
    ];
    const rolls = [];
    offs.push(on('roll', (r) => rolls.push(r)));
    try {
        execStep(st, { actor: 'ash', action: 'move', target: 'bo', yards: 2 }, 'plan');
        assert.match(logText(st), /ash move: the floor is lava · step skipped/);
        assert.equal(st.combatants[0].pos, 0);
        forceDice(15);
        execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'plan');
        clearForcedDice();
        assert.ok(rolls.some(r => r.parts?.some(p => p.label === 'cover' && p.n === -2)), JSON.stringify(rolls.map(r => r.parts)));
        assert.match(buildPrompt(st), /\[Map\] Bo stands behind a low wall\./);
    } finally { offs.forEach(f => f()); }
});

test('events: stage can cancel before the combatants\' triggers; step and over are told', () => {
    const st = pair();
    const seen = [];
    const offs = [
        on('stage', (s, stage, ctx) => { seen.push(stage); if (stage === 'move') ctx.cancel = true; }),
        on('step', (s, step, source) => seen.push(`step:${step.action}:${source}`)),
        on('over', () => seen.push('over')),
    ];
    try {
        execStep(st, { actor: 'ash', action: 'move', target: 'bo', yards: 2 }, 'plan');
        assert.match(logText(st), /ash can't move/);
        assert.ok(seen.includes('move'));
        const bo = st.combatants[1];
        bo.hp = 1;
        forceDice(20, 1, 6, 6, 6);
        execStep(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Blade' }, 'plan');
        clearForcedDice();
        checkOver(st); // runQueue does this after every task
        assert.ok(seen.includes('over'), logText(st));
        // 'step' comes from the queue (runQueue), not from execStep called directly
        assert.ok(!seen.some(x => x.startsWith('step:')));
    } finally { offs.forEach(f => f()); }
});

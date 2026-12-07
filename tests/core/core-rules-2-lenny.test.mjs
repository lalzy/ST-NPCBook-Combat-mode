// Lenny, NO! (CORE-RULES-2.md): a melee attack of its that a shield blocks destroys that shield. Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { triggersOf } from '../../src/engine/triggers.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';
import { spentBack } from '../../src/ui/heldBack.js';

const lenny = { name: 'lenny-no', args: [], from: 'Lenny, NO!', row: 'trait' };
function fight(withLenny) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const a = soldier('ash', { skill: 90 });
    if (withLenny) a.macros = [...a.macros, lenny];
    const b = soldier('bo', { shield: true });
    b.macros = b.macros.filter(m => m.name === 'block');
    const entries = assignIds([[a, 'player', 0], [b, 'enemy', 1]].map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'T', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    return st;
}
const swing = (st, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Sword Attack' }); clearForcedDice(); return st.turnLog.join('\n'); };
const bo = (st) => st.combatants.find(c => c.id === 'bo');

test('Lenny, NO!: its melee attack blocked by a shield destroys the shield (out of hand, no more blocks); without it the shield stays', () => {
    let st = fight(false);
    let log = swing(st, 10, 10);
    assert.match(log, /reacts: Block/, log);
    assert.ok(bo(st).held.includes('Shield'), log);
    st = fight(true);
    log = swing(st, 10, 10);
    assert.match(log, /reacts: Block/, log);
    assert.match(log, /bo's Shield is destroyed/, log);
    assert.ok(!bo(st).held.includes('Shield'), log);
    assert.deepEqual(bo(st).wreckedNames, ['Shield']);
    assert.equal(triggersOf(st, bo(st)).some(t => t.name === 'Block'), false, 'no shield, no block');
});

test('Lenny, NO!: a hit that is not blocked destroys nothing', () => {
    const st = fight(true);
    const log = swing(st, 10, 99);
    assert.doesNotMatch(log, /destroyed/, log);
    assert.ok(bo(st).held.includes('Shield'), log);
});

test('Lenny, NO!: after the fight the sheet loses the destroyed item (one fewer of several, else the row)', () => {
    const st = fight(true);
    swing(st, 10, 10);
    const b = bo(st);
    b.npcId = 'n1';
    const run = (qty) => {
        const calls = [];
        window.NPCBookSheet = { getSheet: () => ({ equipment: [{ name: 'Shield', qty }] }), setItemQty: (id, item, n) => { calls.push(['qty', item, n]); return true; }, applyChanges: (id, ch) => { if (ch.items) calls.push(['items', ch.items]); return { ok: true }; } };
        try { spentBack(st); } finally { delete window.NPCBookSheet; }
        return calls;
    };
    assert.deepEqual(run(1), [['items', { remove: ['Shield'] }]]);
    assert.deepEqual(run(2), [['qty', 'Shield', 1]]);
});

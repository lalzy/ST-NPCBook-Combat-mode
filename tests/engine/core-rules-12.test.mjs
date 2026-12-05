// Batch 12 Core changes in a fight (CORE-RULES-2.md): summons roll at the cast level, Sermon (burst-allies) and Maiden
// Song (raise-fallen, regrow), once-a-fight, a hidden ambush, armor on every spell, lost / regrown limbs back to the
// sheet. Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { conditions } from '../../src/engine/effects.js';
import { hooks } from '../../src/engine/hooks.js';
import { bindFight } from '../../src/engine/vars.js';
import { lostTraits, spentBack } from '../../src/ui/heldBack.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const plain = (name, macros = []) => ({ ...soldier(name), macros });
const ability = (ch, name, effects, row = {}) => ({ ...ch, macros: [...ch.macros, ...effects.map(([e, args = []]) => ({ name: e, args, from: name, row: 'ability' }))],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 80, ability: 'spell', attack: true, use: 'ranged', aim: 'self', range: 20, hits: 'auto', ...row }] });

function setup(list, o = {}) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds(list.map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack, ...o });
    if (!o.ambush) startPlayerTurn(st);
    bindFight(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const logOf = (st) => st.turnLog.join('\n');
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return logOf(st); };
const kill = (c, corpse = 'fresh') => { c.hp = -c.maxHp; c.status = 'dead'; c.corpse = corpse; };




test('lost limbs go to the sheet as Missing Arm; regrown ones come off', () => {
    const calls = [];
    globalThis.window = globalThis;
    globalThis.NPCBookSheet = { applyChanges: (id, p) => { calls.push([id, p]); return { ok: true }; } };
    try {
        const c = { npcId: 'n1', wounds: { 'left arm': { state: 'severed' } }, lastingTraits: [{ trait: 'Missing Arm', loc: 'left arm' }, { trait: 'Missing Leg', loc: 'right leg' }], regrownTraits: ['Missing Leg'] };
        assert.deepEqual(lostTraits(c), ['Missing Arm']);
        spentBack({ combatants: [c] });
        assert.deepEqual(calls, [['n1', { traits: { add: ['Missing Arm'] } }], ['n1', { traits: { remove: ['Missing Leg'] } }]]);
    } finally { delete globalThis.NPCBookSheet; }
});






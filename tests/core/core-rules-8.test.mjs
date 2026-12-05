// Batch 8 Core changes in a fight: Heavy-feet, Bunny lover, and area spells cast over several turns.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { bindFight } from '../../src/engine/vars.js';
import { actionCostFor } from '../../src/engine/homebrew.js';
import { effectiveWeapon } from '../../src/engine/abilityRules.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const withFx = (c, ...names) => ({ ...c, macros: [...(c.macros || []), ...names.map(n => ({ name: n, args: [], from: 'Trait', row: 'trait' }))] });
function duel(a, b) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const st = createCombat({ title: 'Duel', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st); bindFight(st);
    return st;
}

test('Heavy-feet: moving costs the primary action', () => {
    const st = duel(withFx(soldier('ash'), 'heavy-feet'), soldier('bo'));
    const ash = st.combatants.find(c => c.id === 'ash');
    for (const effect of ['move_toward', 'move_away', 'flee']) assert.equal(actionCostFor(ash, { effect }), 'primary', effect);
    assert.equal(actionCostFor(ash, { effect: 'reload' }), '', 'only moving');
    const bo = st.combatants.find(c => c.id === 'bo');
    assert.equal(actionCostFor(bo, { effect: 'move_toward' }), '', 'without it: the rules\' cost (minor)');
});

test('Bunny lover: a melee attack costs 8 Fatigue and its damage is doubled', () => {
    const st = duel(withFx(soldier('ash'), 'bunny-lover'), soldier('bo'));
    const ash = st.combatants.find(c => c.id === 'ash');
    const sword = ash.weapons.find(w => w.name === 'Sword Attack');
    assert.equal(effectiveWeapon(st, ash, sword).cost, 8);
    const fp = ash.fp;
    st.turnLog = []; forceDice(5, 99, 1, 1, 1, 1, 1, 1); playerAction(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Sword Attack' }); clearForcedDice();
    const log = st.turnLog.join('\n');
    assert.equal(ash.fp, fp - 8, log);
    assert.match(log, /hits twice as hard/, log);
    const plain = duel(soldier('ash'), soldier('bo'));
    const s2 = plain.combatants.find(c => c.id === 'ash').weapons.find(w => w.name === 'Sword Attack');
    assert.equal(effectiveWeapon(plain, plain.combatants[0], s2).cost || 0, 0);
});

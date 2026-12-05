// One action is one hit: an attack with several damage parts (Glacial Spike: 1d6 cold + 2d6 pierce + impale) runs its
// triggers once, not once a part.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { bindFight } from '../../src/engine/vars.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

function setup(ch) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const bo = { ...soldier('bo'), hp: 60 };
    const entries = assignIds([[ch, 'player', 0], [bo, 'enemy', 5]].map(([c, side, pos]) => ({ name: c.name, ch: c, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    bindFight(st);
    return st;
}

test('Glacial Spike: two damage parts and an impale are one hit: it impales once, both parts still land', () => {
    const base = soldier('ash');
    const ch = { ...base,
        macros: [...(base.macros || []), { name: 'damage', args: ['2d6', 'damage-pierce'], from: 'Glacial Spike', row: 'ability' }, { name: 'impale', args: ['60', '10'], from: 'Glacial Spike', row: 'ability' }],
        combat: [...base.combat, { group: 'Abilities', kind: 'roll', name: 'Glacial Spike', target: 90, ability: 'spell', attack: true, use: 'ranged', aim: 'enemy', range: 30, hits: 'auto', cost: 1, resource: 'Fatigue' },
            { group: 'Damage', kind: 'damage', name: 'Glacial Spike Damage', n: 1, sides: 6, add: 0, type: 'cold', mult: 1, ability: 'Glacial Spike' }] };
    const st = setup(ch);
    st.turnLog = [];
    forceDice(5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1);
    playerAction(st, { actor: 'ash', action: 'attack', weapon: 'Glacial Spike', target: 'bo' });
    clearForcedDice();
    const log = st.turnLog.join('\n');
    assert.equal((log.match(/impales/g) || []).length, 1, log);
    assert.equal((log.match(/is Impaled/g) || []).length, 1, log);
    assert.equal((log.match(/^Damage /gm) || []).length, 2, log);
});

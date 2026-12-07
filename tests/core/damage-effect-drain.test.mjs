import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { FIXTURE_PACKS } from '../../../RollDice/tests/fixtures/packs.mjs';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { applyDamage } from '../../src/engine/resolve.js';
import { CORE_EFFECTS } from '../../src/core/core.js';
const PACK = normalizePack(structuredClone(FIXTURE_PACKS.find(p => p.id === 'generic-default')));
test('a spell whose damage is a damage effect still drains (Grave Touch)', () => {
  const r = normalizeRules({ macros: CORE_EFFECTS });
  const mk = (key, hp, combat, macros) => ({ key: 'npc-book-sheet:'+key, sourceId: 'npc-book-sheet', name: key, hp, move: 6, speed: 6, attrs: { Vigor: 5 }, combat, macros });
  const entries = assignIds([
    { name: 'Lich', ch: mk('lich', 20, [{ group: 'Attack', name: 'Grave Touch', target: 15 }], [
      { name: 'damage', args: ['1d6','damage-necrotic'], from: 'Grave Touch', row: 'attack' }, { name: 'drain', args: [], from: 'Grave Touch', row: 'attack' }]), side: 'player', controller: 'user', pos: 0 },
    { name: 'Foe', ch: mk('foe', 30, [{ group: 'Attack', name: 'Claw', target: 4 }], []), side: 'enemy', controller: 'llm', pos: 1 },
  ]);
  const st = createCombat({ title: 'T', scene: 'S', combatants: entries.map(e => buildCombatant(e.ch, e, r, PACK)), rules: r, pack: PACK, first: 'player' });
  const L = st.combatants.find(c => c.id === 'lich'), F = st.combatants.find(c => c.id === 'foe');
  L.hp = 10;
  forceDice(4); applyDamage(st, L, F, L.weapons[0]); clearForcedDice();
  assert.equal(F.hp, 26); assert.equal(L.hp, 14);
});

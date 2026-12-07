// The immaterial effect (immune to physical damage, deals none), and a sheet damage roll plus damage effects judged part by part.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { FIXTURE_PACKS } from '../../../RollDice/tests/fixtures/packs.mjs';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { applyDamage, immune } from '../../src/engine/resolve.js';
import { CORE_EFFECTS } from '../../src/core/core.js';

const PACK = normalizePack(structuredClone(FIXTURE_PACKS.find(p => p.id === 'generic-default')));
const mk = (key, combat, macros) => ({ key: `npc-book-sheet:${key}`, sourceId: 'npc-book-sheet', name: key, hp: 30, move: 6, speed: 6, dr: 0, attrs: { Vigor: 5 }, combat, macros });
const trait = (name, ...args) => ({ name, args, from: 'Trait', row: 'trait' });
// Sword of cold: the sheet's own damage 1d8 cut, plus an effect damage 3 cold
const KNIGHT = [{ group: 'Attack', name: 'Swing', target: 15, item: 'Sword of cold' }, { group: 'Damage', kind: 'damage', name: 'Swing Damage', n: 1, sides: 8, add: 0, type: 'cut', item: 'Sword of cold' }];
const COLD = [{ name: 'damage', args: ['3', 'damage-cold'], from: 'Swing', row: 'attack' }];
function fight(a, b) {
    const r = normalizeRules({ macros: CORE_EFFECTS });
    const es = assignIds([{ name: 'A', ch: a, side: 'player', controller: 'user', pos: 0 }, { name: 'B', ch: b, side: 'enemy', controller: 'llm', pos: 1 }]);
    const st = createCombat({ title: 'T', scene: 'S', combatants: es.map(e => buildCombatant(e.ch, e, r, PACK)), rules: r, pack: PACK, first: 'player' });
    return [st, st.combatants[0], st.combatants[1]];
}
const hit = (st, a, b, ...dice) => { forceDice(...dice); if (!immune(st, a, b, a.weapons[0])) applyDamage(st, a, b, a.weapons[0]); clearForcedDice(); };

test('a cut-immune foe hit by the sword of cold takes only the cold', () => {
    const [st, a, b] = fight(mk('knight', KNIGHT, COLD), mk('golem', [], [trait('immune', 'cut')]));
    hit(st, a, b, 5);
    assert.equal(b.hp, 30 - 3);
});

test('immaterial: a physical weapon does nothing, its magic part still hurts', () => {
    const [st, a, b] = fight(mk('knight', KNIGHT, COLD), mk('ghost', [], [trait('immaterial')]));
    hit(st, a, b, 5);
    assert.equal(b.hp, 30 - 3);
    const [st2, a2, b2] = fight(mk('knight', KNIGHT, []), mk('ghost', [], [trait('immaterial')]));
    hit(st2, a2, b2, 5);
    assert.equal(b2.hp, 30);
});

test('immaterial: it deals no physical damage, but its cold touch works', () => {
    const claw = [{ group: 'Attack', name: 'Claw', target: 15 }, { group: 'Damage', kind: 'damage', name: 'Claw Damage', n: 1, sides: 6, add: 0, type: 'cut' }];
    const [st, g, k] = fight(mk('ghost', claw, [trait('immaterial')]), mk('knight', [], []));
    hit(st, g, k, 4);
    assert.equal(k.hp, 30);
    assert.match(st.turnLog.join('\n'), /can't deal physical damage/);
    const touch = [{ group: 'Attack', name: 'Chill Touch', target: 15 }];
    const [st2, g2, k2] = fight(mk('ghost', touch, [trait('immaterial'), { name: 'damage', args: ['1d6', 'damage-cold'], from: 'Chill Touch', row: 'attack' }]), mk('knight', [], []));
    hit(st2, g2, k2, 4);
    assert.equal(k2.hp, 26);
});

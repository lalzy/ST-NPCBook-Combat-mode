// Spells apart from the other abilities (CORE-RULES-2.md): Core's Spell action takes only spells, its Ability action the
// rest (a prayer, a power, a natural attack), and each is offered only to one that has an ability of its kinds.
// Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { effectOf, pickAbility, abilitiesFor, fitsAbility } from '../../src/engine/lookup.js';
import { offeredWeapons, playerView } from '../../src/ui/views/player.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { bindFight } from '../../src/engine/vars.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const ab = (name, kind, group = kind === 'spell' ? 'Spells' : 'Abilities') => [
    { group, kind: 'roll', name, target: 60, ability: kind, attack: true, use: 'ranged', aim: 'enemy', range: 20, cost: 1, resource: 'Fatigue' },
    { group: 'Damage', kind: 'damage', name: `${name} Damage`, n: 1, sides: 6, add: 0, type: 'fire', mult: 1, item: name }];
const caster = (name, kinds) => ({ ...soldier(name), macros: [], combat: [...soldier(name).combat, ...kinds.flatMap(([n, k]) => ab(n, k))] });
function fight(ash) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const list = [[ash, 'player', 0], [{ ...soldier('bo'), macros: [] }, 'enemy', 5]];
    const entries = assignIds(list.map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    bindFight(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const names = (list) => list.map(w => w.name).sort();

test('Spell offers only spells, Ability only the other abilities', () => {
    const st = fight(caster('ash', [['Emberdart', 'spell'], ['Fang', 'innate'], ['Vow', 'prayer']]));
    const a = by(st, 'ash');
    const spell = effectOf(st.rules, 'cast'), other = effectOf(st.rules, 'ability');
    assert.deepEqual(names(offeredWeapons(st, a, 'ability', spell)), ['Emberdart']);
    assert.deepEqual(names(offeredWeapons(st, a, 'ability', other)), ['Fang', 'Vow']);
    assert.ok(fitsAbility(spell, a.weapons.find(w => w.name === 'Emberdart')) && !fitsAbility(other, a.weapons.find(w => w.name === 'Emberdart')));
    assert.equal(pickAbility(st, a, by(st, 'bo'), spell).name, 'Emberdart');
    assert.notEqual(pickAbility(st, a, by(st, 'bo'), other).name, 'Emberdart');
});

test('the action menu shows Spell only with a spell, Ability only with another ability', () => {
    const menu = (ash) => { const st = fight(ash); const html = playerView(st, { actor: 'ash' }); return { spell: />Spell</.test(html), ability: />Ability</.test(html) }; };
    assert.deepEqual(menu(caster('ash', [['Emberdart', 'spell']])), { spell: true, ability: false });
    assert.deepEqual(menu(caster('ash', [['Fang', 'innate']])), { spell: false, ability: true });
    assert.deepEqual(menu(caster('ash', [['Emberdart', 'spell'], ['Fang', 'innate']])), { spell: true, ability: true });
    assert.deepEqual(menu({ ...soldier('ash'), macros: [] }), { spell: false, ability: false });
});

test('Spell with no ability named casts a spell, Ability uses the other one', () => {
    const st = fight(caster('ash', [['Emberdart', 'spell'], ['Fang', 'innate']]));
    st.turnLog = []; forceDice(10, 3); playerAction(st, { actor: 'ash', action: 'cast', target: 'bo' }); clearForcedDice();
    assert.match(st.turnLog.join('\n'), /Emberdart/, st.turnLog.join('\n'));
    assert.deepEqual(names(abilitiesFor(by(st, 'ash'), effectOf(st.rules, 'ability'))), ['Fang']);
});

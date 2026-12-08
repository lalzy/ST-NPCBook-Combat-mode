// Decapitation (CORE-RULES-2.md): a head is severed like a limb, and the one who loses it is dead. Skeletons and liches
// fight on without it (survive-sever) and put lost bones back (Reattach: regrow); a war god incarnate that loses its head
// is dead for good (final-sever: Beyond Return). Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { killNow } from '../../src/engine/resolve.js';
import { locationList } from '../../src/engine/locations.js';
import { locationWound } from '../../src/engine/wounds.js';
import { bindFight } from '../../src/engine/vars.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const fx = (name, args = [], from = 'Trait') => ({ name, args, from, row: 'trait' });
const plain = (name, macros = [], opts = {}) => ({ ...soldier(name, opts), macros });
const spell = (ch, name, effect, args, row = {}) => ({ ...ch, macros: [...ch.macros, { name: effect, args, from: name, row: 'ability' }],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 90, ability: 'spell', attack: true, use: 'ranged', aim: 'any', range: 20, hits: 'auto', cost: 1, resource: 'Fatigue', ...row }] });

function fight(list) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds(list.map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    bindFight(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return st.turnLog.join('\n'); };
const headOf = (st, c) => locationList(st, c).find(l => l.name === 'head');
const cut = { name: 'Axe', damage: { type: 'cut' }, hitLoc: 'head' };
/** One hit to the head: twice its Limb Health (a decapitation), or less. */
const chop = (st, c, injury, crit = null) => { st.turnLog = []; locationWound(st, c, headOf(st, c), injury, cut, injury, crit, by(st, 'bo')); return st.turnLog.join('\n'); };

test('the Core head is severed like a limb: twice its Limb Health in one hit, or an aimed critical; then it is dead', () => {
    const st = fight([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 1]]);
    const ash = by(st, 'ash');
    const h = headOf(st, ash);
    assert.equal(h.sever, '2 * {A_LIMBHEALTH}');
    assert.equal(h.severOnCrit, true);
    assert.equal(h.onSever.dead, true);
    assert.equal(h.cripple, '{A_LIMBHEALTH}', 'a head is crippled at Limb Health (cut damage then severs it)');
    let log = chop(st, ash, 1);
    assert.equal(ash.status, 'ok', log);
    log = chop(st, ash, 99);
    assert.equal(ash.wounds.head.state, 'severed', log);
    assert.equal(ash.status, 'dead', log);
    assert.match(log, /decapitated/, log);
    // an aimed critical takes it off whatever the injury
    const st2 = fight([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 1]]);
    log = chop(st2, by(st2, 'ash'), 1, 'success');
    assert.equal(by(st2, 'ash').status, 'dead', log);
    // a beast's head too
    const beast = fight([[plain('ash', [fx('body', ['beast'], 'Wolf')]), 'player', 0], [plain('bo'), 'enemy', 1]]);
    assert.equal(headOf(beast, by(beast, 'ash')).onSever.dead, true);
});

test('Skeleton and Lich (survive-sever: head): decapitated, they fight on; Reattach puts the head and limbs back', () => {
    const bones = spell(plain('ash', [fx('survive-sever', ['head'], 'Skeleton')]), 'Reattach', 'regrow', [], { aim: 'self', range: 0, cost: 0 });
    const st = fight([[bones, 'player', 0], [plain('bo'), 'enemy', 1]]);
    const ash = by(st, 'ash');
    let log = chop(st, ash, 99);
    assert.equal(ash.wounds.head.state, 'severed', log);
    assert.equal(ash.status, 'ok', log);
    assert.match(log, /fights on without its head/, log);
    ash.wounds['off arm'] = { injury: 99, state: 'severed' };
    log = act(st, { action: 'cast', target: 'ash', weapon: 'Reattach' }, 5);
    assert.ok(!ash.wounds.head?.state && !ash.wounds['off arm']?.state, log);
    // other wounds still kill it: its Health
    killNow(st, ash, 'test');
    assert.equal(ash.status, 'dead');
});

test('War God Incarnate (final-sever: head): decapitated, it is dead for good; Beyond Return goes to its sheet', () => {
    const god = plain('ash', [fx('final-sever', ['head'], 'War God Incarnate'), fx('deathless', [], 'Deathless')]);
    const st = fight([[god, 'player', 0], [plain('bo'), 'enemy', 2]]);
    const ash = by(st, 'ash');
    const log = chop(st, ash, 99);
    assert.equal(ash.status, 'dead', log);
    assert.equal(ash.noReturn, true, log);
    assert.deepEqual(ash.gainedTraits, ['Beyond Return']);
    // a lost arm is not its end
    const st2 = fight([[god, 'player', 0], [plain('bo'), 'enemy', 2]]);
    const a2 = by(st2, 'ash');
    st2.turnLog = [];
    locationWound(st2, a2, locationList(st2, a2).find(l => l.name === 'off arm'), 99, cut, 99, null, by(st2, 'bo'));
    assert.ok(!a2.noReturn && a2.status === 'ok', st2.turnLog.join('\n'));
});

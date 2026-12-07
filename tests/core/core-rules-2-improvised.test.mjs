// Improvised weapons in the Core rules (CORE-RULES-2.md): the object's size needs Vigor (small > 2, medium > 6,
// large > 12), the attack rolls Vigor, and the object's own dice are the damage (small 1d3, medium 1d6, large 1d6+4),
// with no Vigor bonus. Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn } from '../../src/engine/turns.js';
import { proposeCheck, narrativeAction, improvisedWeapon } from '../../src/engine/narrative.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { bindFight } from '../../src/engine/vars.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const withBody = (name, Vigor) => ({ ...soldier(name), attrs: { Vigor, Acuity: 5, Guile: 5 }, macros: [] });
function fight(body) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const list = [[withBody('ash', body), 'player', 0], [withBody('bo', 5), 'enemy', 1]];
    const entries = assignIds(list.map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    bindFight(st);
    return st;
}
const N = () => normalizeRules({ ...CORE_RULES, macros: CORE_EFFECTS }).narrative;
const ash = (st) => st.combatants.find(c => c.id === 'ash');

test('Core improvised sizes: small 1d3, medium 1d6, large 1d6+4; no Vigor bonus, whatever the Vigor', () => {
    for (const body of [3, 7, 13, 20]) {
        const st = fight(body);
        const dmg = (words) => { const d = improvisedWeapon(ash(st), words, {}, N()).damage; return `${d.n}d${d.sides}${d.add ? `+${d.add}` : ''}`; };
        assert.equal(dmg('I throw a pebble at it'), '1d3', `Vigor ${body}`);
        assert.equal(dmg('I swing a stick at it'), '1d6', `Vigor ${body}`);
        assert.equal(dmg('I smash a chair on it'), '1d6+4', `Vigor ${body}`);
        assert.equal(dmg('I hurl a barrel at it'), '1d6+4', 'a heavy thing is large');
    }
});

test('Core improvised: a small object needs Vigor over 2, a medium one over 6, a large one over 12', () => {
    const blocked = (body, words) => proposeCheck(fight(body), 'ash', 'bo', words).blocked;
    assert.match(blocked(2, 'I throw a pebble at bo'), /not strong enough for a small object \(it needs Vigor > 2; Vigor 2\)/);
    assert.equal(blocked(3, 'I throw a pebble at bo'), '');
    assert.match(blocked(6, 'I swing a stick at bo'), /not strong enough for a medium object/);
    assert.equal(blocked(7, 'I swing a stick at bo'), '');
    assert.match(blocked(12, 'I smash a chair on bo'), /not strong enough for a large object/);
    assert.equal(blocked(13, 'I smash a chair on bo'), '');
});

test('Core improvised: the attack rolls Vigor (x5 on d100), with no size penalty', () => {
    const st = fight(7);
    const ck = proposeCheck(st, 'ash', 'bo', 'I swing a stick at bo');
    assert.equal(ck.roll.name, 'Vigor');
    assert.equal(ck.roll.value, 35);
    assert.ok(ck.mods.every(m => !m.value), JSON.stringify(ck.mods));
});

test('Core improvised: a hit deals the object\'s dice only (a stick: 1d6, Vigor 13 adds nothing)', () => {
    const st = fight(13);
    const ck = proposeCheck(st, 'ash', 'bo', 'I swing a stick at bo');
    st.turnLog = [];
    forceDice(20, 4);
    narrativeAction(st, ck);
    clearForcedDice();
    const log = st.turnLog.join('\n');
    assert.match(log, /Damage 1d6 blunt to [^:]+: 4 = 4/, log);
});

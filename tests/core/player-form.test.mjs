import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { isReady } from '../../src/engine/lookup.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';
import { playerView, normalizeForm, dirTurn, offeredWeapons } from '../../src/ui/views/player.js';
test('player form: Move +/− toggle resets on a new turn; no weapon picked = previous used', () => {
  const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, macros: CORE_EFFECTS }); const pack = normalizePack(CORE_D100);
  const es = assignIds([{ name: 'ash', ch: soldier('ash'), side: 'player', controller: 'user', pos: 0 }, { name: 'bo', ch: soldier('bo'), side: 'enemy', controller: 'llm', pos: 3 }]);
  const st = createCombat({ title: 'x', combatants: es.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
  startPlayerTurn(st);
  const h = playerView(st, { action: 'move' });
  assert.match(h, /data-act="form-dir"[^>]*>\+</);
  const h2 = playerView(st, { action: 'move', actor: 'ash', dir: '-', dirTurn: dirTurn(st, 'ash') });
  assert.match(h2, /form-dir[^>]*>−</);
  assert.equal(normalizeForm(st, { action: 'move', actor: 'ash', dir: '-', dirTurn: '0:ash' }).dir, '+');
  // no "previous used" entry: the one used last is simply the one picked
  const ash = st.combatants.find(c => c.id === 'ash');
  const weapons = ash.weapons.filter(w => !w.ability);
  assert.doesNotMatch(playerView(st, { action: 'attack' }), /previous used/, 'nothing used yet');
  assert.ok(normalizeForm(st, { action: 'attack' }).weapon, 'a weapon is picked');
  const keep = ash.weapons;
  const held = keep.find(w => !w.ability && isReady(st.rules, ash, w));
  ash.weapons = [...keep, { ...held, name: 'Dagger' }];
  ash.held = [...(ash.held || []), 'Dagger'];
  ash.lastWeapon = 'Dagger';
  const h3 = playerView(st, { action: 'attack' });
  assert.doesNotMatch(h3, /previous used/, 'used before: still no extra entry');
  assert.equal(normalizeForm(st, { action: 'attack' }).weapon, 'Dagger', 'the one used last is preselected');
  assert.equal((h3.match(/data-form="weapon">([\s\S]*?)<\/select>/)[1].match(/<option/g) || []).length, offeredWeapons(st, ash, 'attack').length, 'one entry per weapon');
  ash.weapons = keep;
});

test('player form: Swap held picks among weapons not in hand (never keeps the attack\'s pick); several attacks of one weapon get an Attack list, remembered per weapon', () => {
  const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, macros: CORE_EFFECTS }); const pack = normalizePack(CORE_D100);
  const a = { ...soldier('ash'), combat: [
    { group: 'Attack', kind: 'roll', name: 'Shortbow Shoot', target: 50, item: 'Shortbow', use: 'ranged', ranged: true, range: 50 },
    { group: 'Damage', kind: 'damage', name: 'Shortbow Shoot Damage', n: 1, sides: 6, add: 0, type: 'pierce', mult: 1, item: 'Shortbow' },
    { group: 'Attack', kind: 'roll', name: 'Broadsword Swing', target: 45, item: 'Broadsword', use: 'melee' },
    { group: 'Damage', kind: 'damage', name: 'Broadsword Swing Damage', n: 1, sides: 8, add: 0, type: 'cut', mult: 1, item: 'Broadsword' },
    { group: 'Attack', kind: 'roll', name: 'Broadsword Thrust', target: 40, item: 'Broadsword', use: 'melee' },
    { group: 'Damage', kind: 'damage', name: 'Broadsword Thrust Damage', n: 1, sides: 6, add: 1, type: 'pierce', mult: 1, item: 'Broadsword' },
  ], held: { primary: 'Shortbow', off: '' }, holdable: [{ name: 'Shortbow', hands: 2 }, { name: 'Broadsword', hands: 1 }] };
  const es = assignIds([{ name: 'ash', ch: a, side: 'player', controller: 'user', pos: 0 }, { name: 'bo', ch: soldier('bo'), side: 'enemy', controller: 'llm', pos: 1 }]);
  const st = createCombat({ title: 'x', combatants: es.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
  startPlayerTurn(st);
  const ash = st.combatants.find(c => c.id === 'ash');
  // the attack form had the bow picked; switching to Swap held must not keep it
  const f = normalizeForm(st, { actor: 'ash', action: 'swap', weapon: 'Shortbow Shoot' });
  assert.ok(/^Broadsword/.test(f.weapon), f.weapon);
  st.turnLog = [];
  playerAction(st, { actor: 'ash', action: 'swap', weapon: f.weapon });
  assert.match(st.turnLog.join('\n'), /ash readies Broadsword/);
  assert.ok(isReady(st.rules, ash, ash.weapons.find(w => w.name === 'Broadsword Swing')));
  // Weapon: one entry for the broadsword, and an Attack list with Swing and Thrust
  const h = playerView(st, { actor: 'ash', action: 'attack', weapon: 'Broadsword Thrust' });
  assert.match(h, /data-form="item">[\s\S]*Broadsword/);
  assert.match(h, /<label>Attack<select class="text_pole" data-form="weapon">[\s\S]*Swing[\s\S]*Thrust/);
  // remembered per weapon: picking the broadsword again picks the attack used last with it
  ash.lastAttackOf = { Broadsword: 'Broadsword Thrust' };
  assert.equal(normalizeForm(st, { actor: 'ash', action: 'attack', weapon: 'Shortbow Shoot', item: 'Broadsword' }).weapon, 'Broadsword Thrust');
});

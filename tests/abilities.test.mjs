import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMageCombat } from './fixtures.mjs';
import { forceDice, clearForcedDice } from '../src/engine/dice.js';
import { parseReply } from '../src/llm/parse.js';
import { validateReview } from '../src/engine/validate.js';
import { playerAction, startPlayerTurn, editCombatant } from '../src/engine/turns.js';
import { buildPrompt } from '../src/llm/prompt.js';
import { pickWeapon, pickAbility } from '../src/engine/lookup.js';

const byId = (st, id) => st.combatants.find(c => c.id === id);

test('abilities become attack options next to weapons, with their own damage, range and FP', () => {
    const st = makeMageCombat();
    const mira = byId(st, 'mira');
    assert.deepEqual(mira.weapons.map(w => w.name), ['Dagger Attack', 'Fireball', 'Claws']);
    const fb = mira.weapons.find(w => w.name === 'Fireball');
    assert.equal(fb.ability, 'spell');
    assert.equal(fb.ranged, true);
    assert.equal(fb.range, 25);
    assert.equal(fb.cost, 4);
    assert.deepEqual(fb.damage, { n: 3, sides: 6, add: 0, type: 'burn', mult: 1 });
    const claws = mira.weapons.find(w => w.name === 'Claws');
    assert.equal(claws.ranged, false);
    assert.equal(claws.reach, 2);
    assert.equal(claws.damage.type, 'cut');
    // weapon damage never links to an ability's damage
    assert.equal(mira.weapons[0].damage.type, 'imp');
    // utility abilities are rolls, not attacks
    assert.ok(!mira.weapons.some(w => w.name === 'Heal'));
    assert.ok(mira.skills.some(s => s.name === 'Heal'));
    assert.equal(mira.fp, 6);
    assert.equal(mira.maxFp, 6);
});

test('casting spends FP, and is skipped without enough FP', () => {
    const st = makeMageCombat();
    startPlayerTurn(st);
    // Fireball 9 vs 15 hits; goblin blocks 18 vs 10 fails; 4+4+4 = 12 − DR 2 = 10
    forceDice(3, 3, 3, 6, 6, 6, 4, 4, 4);
    playerAction(st, { actor: 'mira', action: 'attack', target: 'goblin', weapon: 'Fireball' });
    clearForcedDice();
    assert.equal(byId(st, 'mira').fp, 2);
    assert.equal(byId(st, 'goblin').hp, 1);
    assert.ok(st.turnLog.some(l => /mira spends 4 FP on Fireball · FP 2\/6/.test(l)));

    byId(st, 'mira').acted = false;
    playerAction(st, { actor: 'mira', action: 'attack', target: 'goblin', weapon: 'Fireball' });
    assert.ok(st.turnLog.some(l => /not enough FP \(needs 4, has 2\)/.test(l)));
    assert.equal(byId(st, 'goblin').hp, 1);

    editCombatant(st, 'mira', 'fp', 5);
    assert.equal(byId(st, 'mira').fp, 5);
});

test('auto pick is memory: the weapon or ability used last, not the best in reach', () => {
    const st = makeMageCombat();
    const mira = byId(st, 'mira');
    const gob = byId(st, 'goblin');
    assert.equal(pickWeapon(mira, gob).name, 'Dagger Attack'); // nothing used yet: its weapon, though only Fireball reaches
    mira.lastAbility = 'Claws';
    assert.equal(pickAbility(st, mira, gob).name, 'Claws'); // used last, even out of reach
    const w = { name: 'Club', skill: 10, damage: { n: 1, sides: 6 }, fx: 'damage' };
    const k = { name: 'Knife', skill: 15, damage: { n: 1, sides: 4 }, fx: 'damage' };
    const c = { weapons: [w, k], held: [] };
    assert.equal(pickWeapon(c, gob).name, 'Club'); // the first weapon, not the best skill
    c.held = ['Knife'];
    assert.equal(pickWeapon(c, gob).name, 'Knife'); // the one in hand
    c.lastWeapon = 'Club';
    assert.equal(pickWeapon(c, gob).name, 'Club'); // memory
});

test('LLM sees abilities and FP, and "casts" maps to the cast action with the ability', () => {
    const st = makeMageCombat();
    st.next = 'enemy';
    const prompt = buildPrompt(st);
    assert.match(prompt, /hexer \(Hexer\) · YOURS · ok · HP 10\/10 · FP 6\/6/);
    assert.match(prompt, /abilities: Fireball \(spell, 3d6 burn, range 25, 4 FP\); Claws \(power, 1d6 cut, reach 2\)/);
    assert.match(prompt, /weapons: Dagger Attack/);

    const rv = validateReview(st, parseReply('NARRATION: Sparks.\nPLAN:\n- hexer casts fireball at mira\n- hexer casts fireball at mira\nREACTIONS:\n- hexer if_attacked -> dodge', st));
    assert.deepEqual(rv.steps.map(s => [s.actor, s.action, s.target, s.weapon?.toLowerCase()]), [['hexer', 'cast', 'mira', 'fireball'], ['hexer', 'cast', 'mira', 'fireball']]);
    assert.ok(!rv.steps[0].flags.some(f => /FP/.test(f.msg)));
    assert.ok(rv.steps[1].flags.some(f => /has 2 FP, Fireball needs 4/.test(f.msg)));
    assert.equal(rv.blocking, false);
});

test('LLM-played ally caster: sides grouped, and the spell in range is offered as "can hit now"', () => {
    const st = makeMageCombat();
    const mira = byId(st, 'mira');
    mira.controller = 'llm'; mira.role = 'ally';
    st.next = 'enemy';
    const prompt = buildPrompt(st);
    assert.match(prompt, /\[Player's side\] foes: the enemy side/);
    assert.match(prompt, /mira \(Mira\) · YOURS · ALLY of the player/);
    assert.match(prompt, /\[Enemy side\] YOURS\. Foes: the player's side\./);
    assert.match(prompt, /can hit now: cast Fireball → goblin \(20 yd\)/);
    assert.match(prompt, /hexer \(Hexer\)[\s\S]*?can hit now: nothing in reach/);
    assert.ok(prompt.indexOf('mira (Mira)') < prompt.indexOf('[Enemy side]'), 'ally listed under the player side');
});

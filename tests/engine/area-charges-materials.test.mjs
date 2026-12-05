// The sheet's [+] Can target anywhere (an ability aimed at a spot), [+] Charges (one cast, a target each charge) and an
// ability's material cost (inventory items used up by each cast).
import test from 'node:test';
import assert from 'node:assert/strict';
import { packFor } from '../../src/engine/system.js';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { playerAction, startPlayerTurn } from '../../src/engine/turns.js';
import { parseReply } from '../../src/llm/parse.js';
import { validateReview } from '../../src/engine/validate.js';
import { buildPrompt } from '../../src/llm/prompt.js';
import { chargesOf } from '../../src/engine/multi.js';
import { SPEARMAN } from '../fixtures.mjs';

const byId = (st, id) => st.combatants.find(c => c.id === id);

const CASTER = {
    key: 'npcbook:wiz', name: 'Wiz', hp: 10, fp: 10, move: 5, dr: 0,
    combat: [
        { group: 'Abilities', kind: 'roll', name: 'Magic Missile', target: 14, ability: 'spell', attack: true, ranged: true, range: 30, hits: 'auto', cost: 1, targets: '2+{N}' },
        { group: 'Damage', kind: 'damage', name: 'Magic Missile Damage', n: 1, sides: 4, add: 1, type: 'force', mult: 1, ability: 'spell' },
        { group: 'Abilities', kind: 'roll', name: 'Thunderclap', target: 14, ability: 'spell', attack: true, ranged: true, range: 30, hits: 'auto', cost: 1, anywhere: true },
        { group: 'Damage', kind: 'damage', name: 'Thunderclap Damage', n: 1, sides: 6, add: 0, type: 'force', mult: 1, ability: 'spell' },
        { group: 'Abilities', kind: 'roll', name: 'Ruby Bolt', target: 14, ability: 'spell', attack: true, ranged: true, range: 30, hits: 'auto', cost: 0, materials: [{ item: 'Ruby dust', qty: 1, left: 1 }] },
        { group: 'Damage', kind: 'damage', name: 'Ruby Bolt Damage', n: 1, sides: 6, add: 0, type: 'force', mult: 1, ability: 'spell' },
        { group: 'Abilities', kind: 'roll', name: 'Pearl Ward', target: 14, ability: 'spell', attack: true, ranged: true, range: 30, hits: 'auto', cost: 0, materials: [{ item: 'Pearl', qty: 1, left: 0 }] },
        { group: 'Damage', kind: 'damage', name: 'Pearl Ward Damage', n: 1, sides: 6, add: 0, type: 'force', mult: 1, ability: 'spell' },
        { group: 'Abilities', kind: 'roll', name: 'Spark', target: 14, ability: 'spell', attack: true, ranged: true, range: 30, hits: 'auto', cost: 0, anywhere: true },
        { group: 'Damage', kind: 'damage', name: 'Spark Damage', n: 1, sides: 6, add: 0, type: 'force', mult: 1, ability: 'spell' },
    ],
    // the area comes from an effect (the rules' macro), never from the sheet
    macros: [{ name: 'burst', args: ['3'], from: 'Thunderclap' }],
};

function fight({ wizController = 'user' } = {}) {
    const rules = normalizeRules({ macros: [{ name: 'burst', params: ['r'], defaults: { r: '2' }, area: { radius: '{R}', hits: 'all' } }] });
    const pack = packFor(rules, 'classic-3d6');
    const entries = assignIds([
        { name: CASTER.name, ch: CASTER, side: wizController === 'user' ? 'player' : 'enemy', controller: wizController, pos: 0 },
        { name: SPEARMAN.name, ch: SPEARMAN, side: wizController === 'user' ? 'enemy' : 'player', controller: wizController === 'user' ? 'llm' : 'user', pos: 20, count: 2 },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, rules, pack));
    byId({ combatants }, 'goblin#2').pos = 22;
    const st = createCombat({ title: 'Test', scene: 'Field', combatants, rules, pack, first: 'player' });
    if (wizController === 'user') startPlayerTurn(st);
    return st;
}

test('charges: one cast, paid once, then a target for each charge; more power, more charges', () => {
    const st = fight();
    const wiz = byId(st, 'wiz');
    const mm = wiz.weapons.find(w => w.name === 'Magic Missile');
    assert.equal(chargesOf(wiz, mm), 2);
    assert.equal(chargesOf(wiz, { ...mm, power: 2 }), 4);
    forceDice(4, 4, 4);
    playerAction(st, { actor: 'wiz', action: 'attack', target: 'goblin#1', targets: ['goblin#1', 'goblin#2', 'goblin#1'], weapon: 'Magic Missile' });
    clearForcedDice();
    assert.equal(wiz.fp, 9, 'the cost is paid once');
    assert.ok(st.turnLog.some(l => /wiz Magic Missile: 2 charges → goblin#1, goblin#2/.test(l)), st.turnLog.join('\n'));
    assert.equal(st.turnLog.filter(l => /Magic Missile → goblin#1: hits automatically/.test(l)).length, 1);
    assert.equal(st.turnLog.filter(l => /Magic Missile → goblin#2: hits automatically/.test(l)).length, 1);
    assert.ok(byId(st, 'goblin#1').hp < 11 && byId(st, 'goblin#2').hp < 11);
});

test('charges: the LLM names a target per charge; the prompt says how', () => {
    const st = fight({ wizController: 'llm' });
    st.next = 'enemy';
    assert.match(buildPrompt(st), /Magic Missile \([^)]*charges 2 a cast/);
    const rv = validateReview(st, parseReply('NARRATION: x\nPLAN:\n- wiz cast Magic Missile at goblin#2, goblin#1, goblin#2', st));
    assert.deepEqual(rv.steps[0].targets, ['goblin#2', 'goblin#1', 'goblin#2']);
    assert.ok(rv.steps[0].flags.some(f => f.level === 'warn' && /2 charges: only the first 2 targets/.test(f.msg)));
});

test('target anywhere: an area ability aimed at a spot yards away, toward the target', () => {
    const st = fight();
    const tc = byId(st, 'wiz').weapons.find(w => w.name === 'Thunderclap');
    assert.equal(tc.anywhere, true);
    assert.match(tc.hb.area.radius, /3/);
    forceDice(3, 3, 3, 3);
    // goblins at 20 and 22: a spot 24 yd away catches goblin#2 (2 yd) only... and goblin#1 at 4 yd is out
    playerAction(st, { actor: 'wiz', action: 'attack', target: 'goblin#1', spot: 24, weapon: 'Thunderclap' });
    clearForcedDice();
    const log = st.turnLog.join('\n');
    assert.match(log, /Thunderclap: 3 yd around 24 · goblin#2 \(2 yd\)/);
    assert.ok(!/goblin#1 \(/.test(log), log);
    assert.equal(byId(st, 'goblin#1').hp, 11);
});

test('target anywhere with no target named: the spot is toward the nearest foe', () => {
    const st = fight();
    forceDice(3, 3, 3, 3);
    playerAction(st, { actor: 'wiz', action: 'attack', target: null, spot: 21, weapon: 'Thunderclap' });
    clearForcedDice();
    assert.match(st.turnLog.join('\n'), /Thunderclap: 3 yd around 21 · goblin#1 \(1 yd\), goblin#2 \(1 yd\)/);
});

test('target anywhere: out of range is checked at the spot; with no area, whoever stands there is hit', () => {
    const st = fight();
    const wiz = byId(st, 'wiz');
    playerAction(st, { actor: 'wiz', action: 'attack', target: 'goblin#1', spot: 40, weapon: 'Thunderclap' });
    assert.match(st.turnLog.join('\n'), /Thunderclap at 40 yd: out of range/);
    wiz.acted = false;
    forceDice(3);
    playerAction(st, { actor: 'wiz', action: 'attack', target: 'goblin#1', spot: 10, weapon: 'Spark' });
    assert.match(st.turnLog.join('\n'), /Spark → a spot 10 yd away: nobody there/);
    wiz.acted = false;
    playerAction(st, { actor: 'wiz', action: 'attack', target: 'goblin#1', spot: 22, weapon: 'Spark' });
    clearForcedDice();
    assert.match(st.turnLog.join('\n'), /Spark → a spot 22 yd away: goblin#2 stands there/);
});

test('target anywhere: the LLM writes "N yd toward id"; the prompt says how', () => {
    const st = fight({ wizController: 'llm' });
    st.next = 'enemy';
    assert.match(buildPrompt(st), /Thunderclap \([^)]*can target a spot/);
    const rv = validateReview(st, parseReply('NARRATION: x\nPLAN:\n- wiz cast Thunderclap 18 yd toward goblin#1', st));
    assert.equal(rv.steps[0].spot, 18);
    assert.equal(rv.steps[0].target, 'goblin#1');
});

test('material cost: the item is used up by the cast, and without it the ability can\'t be cast', () => {
    const st = fight();
    const wiz = byId(st, 'wiz');
    assert.deepEqual(wiz.pools.filter(p => ['Ruby dust', 'Pearl'].includes(p.name)).map(p => [p.name, p.cur, p.max, p.kind]), [['Ruby dust', 1, 1, 'ammo'], ['Pearl', 0, 1, 'ammo']]);
    forceDice(3);
    playerAction(st, { actor: 'wiz', action: 'attack', target: 'goblin#1', weapon: 'Ruby Bolt' });
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /wiz uses 1 Ruby dust on Ruby Bolt/.test(l)), st.turnLog.join('\n'));
    wiz.acted = false;
    playerAction(st, { actor: 'wiz', action: 'attack', target: 'goblin#1', weapon: 'Pearl Ward' });
    assert.ok(st.turnLog.some(l => /Pearl Ward: out of Pearl \(needs 1, has 0\)/.test(l)), st.turnLog.join('\n'));
});

test('charges at the player\'s side: each one waits for its defense, then the next goes', async () => {
    const { setReview, runPlan, defend } = await import('../../src/engine/turns.js');
    const st = fight({ wizController: 'llm' });
    const wiz = byId(st, 'wiz');
    const mm = wiz.weapons.find(w => w.name === 'Magic Missile');
    mm.hits = 'roll'; // dodgeable darts
    st.next = 'enemy';
    const rv = validateReview(st, parseReply('NARRATION: x\nPLAN:\n- wiz cast Magic Missile at goblin#1, goblin#2', st));
    setReview(st, rv);
    forceDice(3, 3, 3);
    runPlan(st);
    assert.equal(st.pending?.target, 'goblin#1');
    forceDice(6, 6, 6, 3, 3, 3);
    defend(st, 'Dodge', {});
    assert.equal(st.pending?.target, 'goblin#2', 'the second charge comes after the first defense');
    forceDice(6, 6, 6);
    defend(st, 'Dodge', {});
    clearForcedDice();
    assert.equal(st.pending, null);
    assert.equal(st.phase, 'enemyDone');
});

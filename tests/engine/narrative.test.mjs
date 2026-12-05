import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCombat } from '../fixtures.mjs';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { byId } from '../../src/engine/state.js';
import { startPlayerTurn } from '../../src/engine/turns.js';
import { guessIntent, proposeCheck, checkTarget, narrativeAction, applyJudgement, parseJudgement, judgePrompt, capsOf, buildImprovised } from '../../src/engine/narrative.js';
import { NARRATIVE } from '../../src/core/narrativeRules.js';

const fight = () => { const st = makeCombat(); startPlayerTurn(st); return st; };

test('intent from the player\'s words', () => {
    assert.equal(guessIntent('I demand it surrender', NARRATIVE), 'surrender');
    assert.equal(guessIntent('I tie it up with my rope', NARRATIVE), 'restrain');
    assert.equal(guessIntent('I kick sand in its eyes to blind it', NARRATIVE), 'feint');
    assert.equal(guessIntent('I shove him into the river', NARRATIVE), 'shove');
    assert.equal(guessIntent('I try to talk them down', NARRATIVE), 'persuade');
    assert.equal(guessIntent('I sing a song', NARRATIVE), 'other');
});

test('a healthy goblin is hard to scare; a nearly dead one is easy', () => {
    const st = fight();
    const g = byId(st, 'goblin#1');
    const fresh = proposeCheck(st, 'bob', 'goblin#1', 'I demand it surrender');
    g.hp = 1;
    const beaten = proposeCheck(st, 'bob', 'goblin#1', 'I demand it surrender');
    assert.ok(checkTarget(beaten) - checkTarget(fresh) >= 5, `${checkTarget(fresh)} → ${checkTarget(beaten)}`);
    assert.equal(beaten.effect, 'surrender');
    assert.equal(beaten.resist.name, 'Will');
    assert.ok(beaten.mods.some(m => /near death/.test(m.label) && m.value === 3));
});

test('situation modifiers are capped', () => {
    const st = fight();
    const ck = proposeCheck(st, 'bob', 'goblin#1', 'I demand it surrender');
    ck.mods = [{ label: 'a', value: 9, on: true }, { label: 'b', value: 9, on: true }];
    assert.equal(checkTarget(ck), ck.roll.value + capsOf(ck).situation);
});

test('success then failed resistance: the goblin surrenders and the fight can end', () => {
    const st = fight();
    byId(st, 'goblin#2').status = 'fled';
    const ck = proposeCheck(st, 'bob', 'goblin#1', 'I demand it surrender');
    forceDice(1, 1, 2, /* resist */ 6, 6, 6);
    assert.equal(narrativeAction(st, ck), true);
    assert.equal(byId(st, 'goblin#1').status, 'surrendered');
    assert.equal(st.phase, 'over');
    assert.ok(st.turnLog.some(l => /bob tries: "I demand it surrender" \(on goblin#1\)/.test(l)));
    clearForcedDice();
});

test('the target resists when it beats the margin', () => {
    const st = fight();
    const ck = proposeCheck(st, 'bob', 'goblin#1', 'I demand it surrender');
    ck.mods = []; ck.roll = { name: 'Will', value: 10 };
    forceDice(3, 3, 3, /* resist: 3 vs 10 = margin 7 */ 1, 1, 1);
    assert.equal(narrativeAction(st, ck), false);
    assert.equal(byId(st, 'goblin#1').status, 'ok');
    clearForcedDice();
});

test('tying up needs reach; a downed foe is tied up without a roll', () => {
    const st = fight();
    const far = proposeCheck(st, 'bob', 'goblin#2', 'I tie it up with my rope');
    assert.match(far.blocked, /within 1 yd/);
    const g = byId(st, 'goblin#1');
    g.pos = 1; g.status = 'down';
    const ck = proposeCheck(st, 'bob', 'goblin#1', 'I tie it up with my rope');
    assert.equal(ck.auto, true);
    assert.equal(narrativeAction(st, ck), true);
    assert.equal(g.status, 'bound');
});

test('LLM judgement: picks a roll, one modifier clamped', () => {
    const st = fight();
    const ck = proposeCheck(st, 'bob', 'goblin#1', 'I demand it surrender');
    const j = parseJudgement('INTENT: surrender\nROLL: Perception\nRESIST: Will\nMODIFIER: +9\nWHY: Bob is covered in goblin blood.');
    assert.deepEqual([j.intent, j.skill, j.resist, j.modifier], ['surrender', 'Perception', 'Will', 9]);
    const next = applyJudgement(st, ck, j);
    assert.equal(next.roll.name, 'Perception');
    const m = next.mods.find(x => x.llm);
    assert.equal(m.value, capsOf(next).judge);
    assert.match(m.label, /capped/);
    assert.match(judgePrompt(st, ck), /\[Action\] I demand it surrender/);
});

test('"I pick up a rock to throw at the goblin" is an improvised ranged attack: roll, the goblin defends, damage', () => {
    const st = fight();
    const ck = proposeCheck(st, 'bob', 'goblin#1', 'I pick up a rock to throw at the goblin');
    assert.equal(ck.mode, 'attack');
    assert.equal(ck.resist, null);
    assert.deepEqual([ck.weapon.object, ck.weapon.size, ck.weapon.ranged, ck.weapon.type], ['rock', 'small', true, 'blunt']);
    assert.ok(ck.mods.some(m => /Improvised weapon/.test(m.label) && m.value < 0));
    forceDice(1, 1, 1, /* goblin's block fails */ 6, 6, 6, /* damage */ 6);
    narrativeAction(st, ck);
    const g = byId(st, 'goblin#1');
    assert.ok(st.turnLog.some(l => /improvised rock → goblin#1/.test(l)), st.turnLog.join('\n'));
    assert.ok(st.turnLog.some(l => /goblin#1 (Block|Dodge)/.test(l)), 'the goblin defends');
    assert.ok(st.turnLog.some(l => /^Damage 1d/.test(l)), 'damage rolled');
    assert.ok(g.hp < g.maxHp);
    clearForcedDice();
});

test('swinging a chair needs reach; damage is clamped; a far target is blocked', () => {
    const st = fight();
    const far = proposeCheck(st, 'bob', 'goblin#2', 'I swing a chair at it');
    assert.equal(far.weapon.size, 'large');
    assert.match(far.blocked, /within 1 yd, or throw it/);
    const ck = proposeCheck(st, 'bob', 'goblin#1', 'x', 'improvised', 'attack', { object: 'anvil', size: 'heavy', ranged: false, type: 'blunt', n: 9, add: 20 });
    assert.deepEqual([ck.weapon.damage.n, ck.weapon.damage.add], [3, 4]);
});

test('plain check and no-roll modes', () => {
    const st = fight();
    const climb = proposeCheck(st, 'bob', null, 'I climb the wall');
    assert.equal(climb.mode, 'check');
    assert.equal(climb.resist, null);
    const say = proposeCheck(st, 'bob', 'goblin#1', 'I shout a war cry', 'other', 'narrative');
    assert.equal(narrativeAction(st, say), true);
    assert.ok(st.turnLog.some(l => /no roll, it simply happens/.test(l)));
});

test('LLM judgement can turn it into an improvised attack (engine builds the weapon)', () => {
    const st = fight();
    const ck = proposeCheck(st, 'bob', 'goblin#1', 'I pick up a rock to throw at the goblin', 'other', 'contest');
    const j = parseJudgement('MODE: attack\nINTENT: improvised\nROLL: Agility\nRESIST: none\nOBJECT: rock\nTHROWN: yes\nSIZE: small\nTYPE: blunt\nMODIFIER: 0\nWHY: A thrown rock.');
    const next = applyJudgement(st, ck, j);
    assert.equal(next.mode, 'attack');
    assert.deepEqual([next.weapon.object, next.weapon.ranged, next.weapon.size], ['rock', true, 'small']);
    assert.equal(next.resist, null);
});

test('"finish it off" on a downed foe kills it without a roll; a fighting foe can\'t be finished', () => {
    const st = fight();
    assert.equal(guessIntent('I finish it off', NARRATIVE), 'finish');
    assert.equal(guessIntent('I stab the downed goblin', NARRATIVE), 'finish');
    const up = proposeCheck(st, 'bob', 'goblin#1', 'I finish it off');
    assert.match(up.blocked, /still fighting/);
    byId(st, 'goblin#1').status = 'down';
    const ck = proposeCheck(st, 'bob', 'goblin#1', 'I finish it off');
    assert.equal(ck.auto, true);
    assert.equal(narrativeAction(st, ck), true);
    assert.equal(byId(st, 'goblin#1').status, 'dead');
});

// ── what a character can even attempt
import { feasibility as canTry, parseJudgement as readJudge, applyJudgement as judge } from '../../src/engine/narrative.js';
test('free-form: no supernatural feats without a spell or power on the sheet', () => {
    const plain = { id: 'user', powers: [] }, mage = { id: 'mira', powers: ['Light-ray'] };
    assert.match(canTry(plain, 'I make a black hole appear behind the goblin', '', NARRATIVE), /no spells, psionics or powers/);
    assert.equal(canTry(mage, 'I cast a spell at the goblin', '', NARRATIVE), '');
});

test('free-form: nobody throws a mountain, but slamming into a wall is fine', () => {
    const a = { id: 'user', powers: [] };
    assert.match(canTry(a, 'I grab a mountain and throw it at him', '', NARRATIVE), /mountain/);
    assert.match(canTry(a, 'I hit it', 'boulder', NARRATIVE), /boulder/);
    assert.equal(canTry(a, 'I grab him and slam him into the wall', '', NARRATIVE), '');
    assert.equal(canTry(a, 'I throw a rock at it', '', NARRATIVE), '');
});

test('free-form: the judge can rule an action impossible, and it is not rolled', () => {
    const j = readJudge('POSSIBLE: no\nMODE: none\nWHY: User has no magic.');
    assert.equal(j.possible, false);
    const out = judge({ combatants: [] }, { actor: 'user', mods: [], notes: [] }, j);
    assert.ok(out.impossible && /Impossible: User has no magic/.test(out.blocked));
    assert.equal(readJudge('MODE: attack').possible, undefined);
});

test('improvised weapon: the default rules add the strength bonus ({ST} - 10) / 2, held to -2..+3', () => {
    const st = fight();
    const bob = byId(st, 'bob');
    const add = (ST) => { bob.stats = { ...bob.stats, strength: ST }; return buildImprovised(bob, { object: 'stick', size: 'medium' }, NARRATIVE).damage.add; };
    assert.equal(add(10), 0);
    assert.equal(add(14), 2);
    assert.equal(add(30), 3);
    assert.equal(add(4), -2);
});

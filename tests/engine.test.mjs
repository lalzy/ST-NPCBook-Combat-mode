import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCombat } from './fixtures.mjs';
import { forceDice, clearForcedDice } from '../src/engine/dice.js';
import { parseReply } from '../src/llm/parse.js';
import { validateReview } from '../src/engine/validate.js';
import { playerAction, endTurn, setReview, runPlan, defend, startPlayerTurn, editCombatant } from '../src/engine/turns.js';
import { buildPrompt } from '../src/llm/prompt.js';
import { snapshot, undo } from '../src/engine/state.js';

const byId = (st, id) => st.combatants.find(c => c.id === id);

test('sheet parsing: ids, weapons linked to damage, defenses, ranged range', () => {
    const st = makeCombat();
    assert.deepEqual(st.combatants.map(c => c.id), ['bob', 'goblin#1', 'goblin#2']);
    const bob = byId(st, 'bob');
    assert.equal(bob.name, 'Bob');
    assert.equal(bob.weapons.length, 1);
    assert.deepEqual(bob.weapons[0].damage, { n: 2, sides: 6, add: 1, type: 'cut', mult: 1.5 });
    assert.equal(bob.defenses.length, 3);
    const archer = byId(st, 'goblin#2');
    assert.equal(archer.weapons[0].ranged, true);
    assert.equal(archer.weapons[0].range, 200);
    assert.equal(byId(st, 'goblin#1').weapons[0].damage.type, 'imp');
});

test('loose plan from the user example', () => {
    const st = makeCombat();
    st.next = 'enemy';
    const rv = parseReply("I want to use goblin#2, it will shoot at user with it's bow, then immediately move closer", st);
    assert.equal(rv.steps.length, 2);
    assert.deepEqual(
        rv.steps.map(s => [s.actor, s.action, s.target, s.weapon]),
        [['goblin#2', 'attack', 'bob', 'bow'], ['goblin#2', 'move', null, null]],
    );
});

test('structured reply, hallucinated weapon is flagged with a fix', () => {
    const st = makeCombat();
    st.next = 'enemy';
    const rv = parseReply(`NARRATION:
The spearman shrieks.
PLAN:
- goblin#2 attack bob with bow
- goblin#2 move toward bob
- goblin#1 attack axe -> bob
REACTIONS:
- goblin#1 if_attacked -> block shield
- goblin#2 if_ally_down -> flee`, st);
    assert.equal(rv.narration, 'The spearman shrieks.');
    assert.equal(rv.steps.length, 3);
    assert.equal(rv.steps[2].weapon, 'axe');
    validateReview(st, rv);
    assert.equal(rv.blocking, true);
    const flag = rv.steps[2].flags.find(f => f.level === 'error');
    assert.match(flag.msg, /no "axe"/);
    assert.equal(flag.fix.value, 'Spear');
    rv.steps[2].weapon = flag.fix.value;
    validateReview(st, rv);
    assert.equal(rv.blocking, false);
    assert.deepEqual(rv.reactions.map(r => [r.actor, r.trigger, r.action, r.arg]),
        [['goblin#1', 'if_attacked', 'block', 'shield'], ['goblin#2', 'if_ally_down', 'flee', '']]);
});

test('loose reactions: if-sentence and brace form', () => {
    const st = makeCombat();
    const rv = parseReply('The goblin attacks.... Plan: goblin#1 {defend:shield, player-retreat:grapple}. If goblin#1 goes down, goblin#2 flees.', st);
    const r = rv.reactions.map(x => [x.actor, x.trigger, x.action, x.arg]);
    assert.deepEqual(r[0], ['goblin#1', 'if_attacked', 'block', 'shield']);
    assert.deepEqual(r[1], ['goblin#1', 'if_retreats', 'grapple', '']);
    assert.deepEqual(r[2], ['goblin#2', 'if_ally_down', 'flee', '']);
    validateReview(st, rv);
    assert.match(rv.reactions[1].flags[0].msg, /Unknown action "grapple"/); // until the user's rules pack defines it
});

test('full loop: player attack → planned block → Next turn → plan with a pause for defense', () => {
    const st = makeCombat();
    // opening review: reactions only
    setReview(st, validateReview(st, parseReply('NARRATION:\nAmbush!\nREACTIONS:\n- goblin#1 if_attacked -> block shield', st)));
    startPlayerTurn(st);
    assert.equal(st.phase, 'player');

    // Bob attacks: 3+4+2=9 hits; goblin#1 planned block 4+5+3=12 vs 10 fails; damage 4+1+1 = 6, -2 DR = 4 x1.5 = 6
    forceDice(3, 4, 2, 4, 5, 3, 4, 1);
    playerAction(st, { actor: 'bob', action: 'attack', target: 'goblin#1' });
    assert.equal(byId(st, 'goblin#1').hp, 5);
    assert.ok(st.turnLog.some(l => /Block \(Shield\) \[pre-planned\]/.test(l)));

    assert.equal(endTurn(st), true);
    assert.equal(st.phase, 'thinking');
    assert.equal(st.next, 'enemy');
    assert.match(buildPrompt(st), /goblin#2 \(Goblin\) · YOURS/);

    const rv = validateReview(st, parseReply(`NARRATION: Arrows fly.
PLAN:
- goblin#2 attack bob with bow
- goblin#2 move toward bob
REACTIONS:
- goblin#2 if_ally_down -> flee`, st));
    setReview(st, rv);
    assert.equal(rv.blocking, false);

    // bow 3+3+3=9 vs 12 hits → pause for Bob
    forceDice(3, 3, 3);
    runPlan(st);
    assert.equal(st.phase, 'running');
    assert.equal(st.pending.target, 'bob');
    // Bob blocks: 2+5+3=10 vs 11 → success; then goblin#2 moves 6 yd
    forceDice(2, 5, 3);
    defend(st, 'Block (Shield)', {});
    assert.equal(st.phase, 'enemyDone');
    assert.equal(byId(st, 'goblin#2').pos, 24);
    assert.equal(byId(st, 'bob').hp, 12);

    endTurn(st);
    assert.equal(st.round, 2);
    setReview(st, validateReview(st, parseReply('NARRATION: Closer.\nREACTIONS:\n- goblin#2 if_ally_down -> flee\n- goblin#1 if_attacked -> dodge', st)));
    startPlayerTurn(st);

    // second hit drops goblin#1 → goblin#2 flees (24 + 6 = 30 yd < 50, so still on the field)
    forceDice(3, 4, 2, 6, 6, 5, 4, 1);
    playerAction(st, { actor: 'bob', action: 'attack', target: 'goblin#1' });
    assert.equal(byId(st, 'goblin#1').status, 'down');
    assert.ok(st.turnLog.some(l => /goblin#2 reacts \(pre-planned, if ally_down\): flee/.test(l)));
    assert.equal(byId(st, 'goblin#2').pos, 30);
    clearForcedDice();
});

test('out of reach is skipped, undo restores, hand edit to 0 HP downs', () => {
    const st = makeCombat();
    startPlayerTurn(st);
    snapshot(st);
    playerAction(st, { actor: 'bob', action: 'attack', target: 'goblin#2' });
    assert.match(st.turnLog.at(-1), /out of reach/);
    const back = undo(st);
    assert.equal(back.turnLog.length, 1);
    editCombatant(back, 'goblin#2', 'hp', 0);
    assert.equal(byId(back, 'goblin#2').status, 'down');
});

test('hp threshold reads the number after the trigger, not the id', () => {
    const st = makeCombat();
    const rv = parseReply('REACTIONS:\n- goblin#1 if_hp_below 4 -> flee', st);
    assert.deepEqual([rv.reactions[0].actor, rv.reactions[0].value], ['goblin#1', 4]);
});

test('combat ends when the last opponent goes down', () => {
    const st = makeCombat();
    startPlayerTurn(st);
    editCombatant(st, 'goblin#1', 'status', 'down');
    editCombatant(st, 'goblin#2', 'status', 'fled');
    assert.equal(st.phase, 'over');
});

test('reactions without an arrow: bracketed action, colon, plain word, hp number', () => {
    const st = makeCombat();
    const rv = parseReply([
        'NARRATION:', 'They wait.', 'REACTIONS:',
        '- goblin#1 if_attacked [dodge]',
        '- goblin#2 if_approached [move]',
        '- goblin#1 if_retreats: attack',
        '- goblin#2 if_hp_below 4 flee',
        '- goblin#1 if_ally_down (retreat)',
        '- goblin#2 if_attacked -> [block shield]',
    ].join('\n'), st);
    assert.deepEqual(rv.unparsed, []);
    assert.deepEqual(rv.reactions.map(r => [r.actor, r.trigger, r.value, r.action]), [
        ['goblin#1', 'if_attacked', null, 'dodge'],
        ['goblin#2', 'if_approached', null, 'move'],
        ['goblin#1', 'if_retreats', null, 'attack'],
        ['goblin#2', 'if_hp_below', 4, 'flee'],
        ['goblin#1', 'if_ally_down', null, 'retreat'],
        ['goblin#2', 'if_attacked', null, 'block'],
    ]);
    assert.equal(rv.reactions[5].arg.toLowerCase(), 'shield');
});

test('summary without a closing narration still lists the final turn', async () => {
    const { buildSummary } = await import('../src/ui/summary.js');
    const st = makeCombat();
    st.phase = 'over';
    st.turnLog = ['seraphina Light-ray → goblin#1: 3 + 3 + 3 = 9 vs 15 · success by 6', 'goblin#1 is down', 'Combat over: no opponents left standing.'];
    const sum = buildSummary(st);
    assert.match(sum, /Final turn: seraphina Light-ray → goblin#1.*goblin#1 is down/);
    assert.doesNotMatch(sum, /Combat over:/);
});

test('death threshold: down at 0, dead at -{HPMAX} (rules pack formulas), any formula', async () => {
    const { deathThreshold } = await import('../src/engine/state.js');
    const { normalizeRules } = await import('../src/core/rules.js');
    const st = makeCombat({ deathAtHp: '-{HPMAX}' });
    const g = byId(st, 'goblin#1'); // 11 HP
    assert.equal(deathThreshold(st.rules, g), -11);
    editCombatant(st, 'goblin#1', 'hp', -3);
    assert.equal(g.status, 'down');
    editCombatant(st, 'goblin#1', 'hp', -11);
    assert.equal(g.status, 'dead');
    assert.ok(st.turnLog.some(l => /goblin#1 is dead/.test(l)));
    assert.equal(normalizeRules({}).deathAtHp, '', 'no death by HP unless the rules say so');
    assert.equal(deathThreshold(normalizeRules({ deathAtHp: '-2' }), g), -2, 'a fixed number');
    assert.equal(deathThreshold(normalizeRules({ deathAtHp: '-{HPMAX} * 2' }), g), -22, 'twice max HP');
    assert.equal(deathThreshold(normalizeRules({ deathAtHp: 'floor(-{hpmax} / 2) - 1' }), g), -7, 'functions, any case');
    assert.equal(deathThreshold(normalizeRules({ deathAtHp: '' }), g), null, 'empty: no death by HP');
    assert.equal(normalizeRules({ deathAtHp: '-{NOPE}' }).deathAtHp, '', 'broken formula: the default in the working copy');
    // older saved settings
    assert.equal(normalizeRules({ deathAtHp: -10 }).deathAtHp, '-10');
    assert.equal(normalizeRules({ deathHpMultiple: -5 }).deathAtHp, '-5 * {HPMAX}');
    assert.equal(normalizeRules({ deathHpMultiple: null }).deathAtHp, '');
    assert.equal(normalizeRules({ downAtHp: 0, deathHpMultiple: -1, deathAtHp: null }).deathAtHp, '-{HPMAX}', 'settings saved by the last version');
    assert.equal(normalizeRules({ downAtHp: 0, deathHpMultiple: -1, deathAtHp: -10 }).deathAtHp, '-10');
    assert.equal(normalizeRules({ deathHpMultiple: -1, downAtHp: 0 }).downAtHp, '0');
    assert.ok(!('deathHpMultiple' in normalizeRules({ deathHpMultiple: -1 })));
    assert.equal(deathThreshold({ downAtHp: 0, deathHpMultiple: -1, deathAtHp: null }, g), -11, 'a fight saved before formulas');
    const { downThreshold } = await import('../src/engine/state.js');
    assert.equal(downThreshold(normalizeRules({ downAtHp: 'floor({HPMAX} / 3)' }), g), 3);
});

test('a helpless foe: the player\'s attack lands with no roll and no defense; finishOff kills', async () => {
    const { finishOff, playerAction } = await import('../src/engine/turns.js');
    const { forceDice } = await import('../src/engine/dice.js');
    const st = makeCombat({ deathAtHp: '-{HPMAX}' });
    startPlayerTurn(st);
    const g = byId(st, 'goblin#1');
    g.pos = 1; g.status = 'down'; g.hp = -2;
    forceDice(6, 6);
    playerAction(st, { actor: 'bob', action: 'attack', target: 'goblin#1' });
    assert.ok(st.turnLog.some(l => /helpless\): no roll, no defense/.test(l)), st.turnLog.join('\n'));
    assert.equal(g.status, 'dead');
    const g2 = byId(st, 'goblin#2');
    g2.status = 'surrendered';
    assert.equal(finishOff(st, 'goblin#2', 'bob'), true);
    assert.equal(g2.status, 'dead');
    assert.equal(finishOff(st, 'bob'), false);
});

test('saved rules are never rewritten: only missing keys are filled', async () => {
    const { fillRules } = await import('../src/core/rules.js');
    const mine = { name: 'Mine', downAtHp: 0, deathHpMultiple: -1, deathAtHp: null, myOwnKey: 7, aimBonus: 'x' };
    const out = fillRules(mine);
    for (const [k, v] of Object.entries(mine)) assert.deepEqual(out[k], v, k);
    assert.equal(out.escapeDistance, 50, 'missing key filled');
});

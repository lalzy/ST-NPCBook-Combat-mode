// The balance pass of reactions and the battlefield surgeon (CORE-RULES-2.md): the opportunity attack, Fast batter,
// Bridge-cover (the first a round free), Gangster's step (no opportunity attack), Trigger-discipline, Field Surgery,
// Transplant and its Numbness, It was so fluffy... Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction, endTurn, choose, setReview, runPlan } from '../../src/engine/turns.js';
import { enqueue, runQueue, execStep } from '../../src/engine/resolve.js';
import { addCombatant } from '../../src/engine/scenario.js';
import { severOne } from '../../src/engine/wounds.js';
import { conditions } from '../../src/engine/effects.js';
import { effectiveWeapon } from '../../src/engine/abilityRules.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { bindFight } from '../../src/engine/vars.js';
import { spentBack } from '../../src/ui/heldBack.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const fx = (name, args = [], from = 'Trait') => ({ name, args, from, row: 'trait' });
const plain = (name, macros = [], o = {}) => ({ ...soldier(name), macros, ...o });
/** A bow in hand (its rows roll Bows), and the sword on the belt. */
const archer = (name, macros = []) => ({ ...plain(name, macros), held: { primary: 'Bow', off: '' }, holdable: [{ name: 'Bow', hands: 2 }, { name: 'Sword', hands: 1 }],
    combat: [...soldier(name).combat, { group: 'Attack', kind: 'roll', name: 'Bow Attack', target: 99, item: 'Bow', use: 'ranged', ranged: true, range: 30, skillName: 'Bows' },
        { group: 'Damage', kind: 'damage', name: 'Bow Damage', n: 1, sides: 6, add: 0, type: 'pierce', mult: 1, item: 'Bow' }] });
const ability = (ch, name, effect, cost) => ({ ...ch, macros: [...ch.macros, { name: effect, args: [], from: name, row: 'ability' }],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 0, ability: 'innate', attack: true, use: 'melee', aim: 'ally', range: 1, hits: 'auto', cost, resource: 'Fatigue' }] });

function fight(list, { ask = false } = {}) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds(list.map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    bindFight(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return st.turnLog.join('\n'); };
/** An enemy's step (its plan), on the player's watch. */
const enemy = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); enqueue(st, { t: 'step', step, source: 'plan' }); runQueue(st); clearForcedDice(); return st.turnLog.join('\n'); };
/** The round goes by: the player's turn ends, the enemy's (doing nothing) too, the player's next starts. */
const nextRound = (st) => { endTurn(st); setReview(st, { steps: [], reactions: [], narration: '' }); runPlan(st); endTurn(st); startPlayerTurn(st); };
const struck = (log) => (log.match(/strikes as it leaves/g) || []).length;

test('opportunity attack: an enemy that steps out of the square in front of one holding a melee weapon is struck, once a round', () => {
    const st = fight([[plain('ash'), 'player', 0], [plain('cy'), 'player', 0], [plain('bo'), 'enemy', 1]]);
    let log = act(st, { action: 'move', to: -3 });
    assert.equal(struck(log), 1, log);
    assert.match(log, /bo reacts: Opportunity attack/, log);
    assert.match(log, /bo strikes at ash/, log);
    st.turnLog = []; playerAction(st, { actor: 'cy', action: 'move', to: -3 });
    log = st.turnLog.join('\n');
    assert.equal(struck(log), 0, `once a round\n${log}`);
});

test('opportunity attack: not without a melee weapon in hand, not on one that was never next to it', () => {
    let st = fight([[plain('ash'), 'player', 0], [plain('bo', [], { held: { set: true, primary: '', off: '' } }), 'enemy', 1]]);
    let log = act(st, { action: 'move', to: -3 });
    assert.equal(struck(log), 0, `bare hands\n${log}`);
    st = fight([[plain('ash'), 'player', 0], [archer('bo'), 'enemy', 1]]);
    log = act(st, { action: 'move', to: -3 });
    assert.equal(struck(log), 0, `a bow is no melee weapon\n${log}`);
    st = fight([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 3]]);
    log = act(st, { action: 'move', to: -3 });
    assert.equal(struck(log), 0, `3 yards off\n${log}`);
});

test('opportunity attack: the player chooses (asked), and may let it go', () => {
    const st = fight([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 1]], { ask: true });
    enemy(st, { actor: 'bo', action: 'move', to: 4 });
    assert.equal(st.pending?.type, 'react');
    assert.deepEqual(st.pending.options.map(o => o.name), ['Opportunity attack']);
    const yes = JSON.parse(JSON.stringify(st));
    choose(yes, 0);
    assert.match(yes.turnLog.join('\n'), /ash strikes at bo/);
    choose(st, -1);
    assert.match(st.turnLog.join('\n'), /ash doesn't react/);
    assert.doesNotMatch(st.turnLog.join('\n'), /ash strikes at bo/);
});

test('Fast batter: every enemy that steps away is struck, every time, and the player is never asked', () => {
    const st = fight([[plain('ash', [fx('fast-batter')]), 'player', 0], [plain('bo'), 'enemy', 1], [plain('dee'), 'enemy', 1]], { ask: true });
    let log = enemy(st, { actor: 'bo', action: 'move', to: 4 });
    assert.equal(st.pending, null, log);
    log += enemy(st, { actor: 'dee', action: 'move', to: 4 });
    assert.equal(st.pending, null, log);
    assert.equal(struck(log), 2, log);
    assert.match(log, /ash reacts: Opportunity attack/);
});

test('Bridge-cover: a strike on each enemy that comes into reach; the first a round free, each after it 1 Fatigue, free again from its turn', () => {
    const st = fight([[plain('ash', [fx('bridge-cover', ['melee'])]), 'player', 0], [plain('bo'), 'enemy', 5], [plain('dee'), 'enemy', 5], [plain('eve'), 'enemy', 5], [plain('fin'), 'enemy', 5]]);
    const ash = by(st, 'ash');
    const fp = ash.fp;
    let log = enemy(st, { actor: 'bo', action: 'move', target: 'ash', yards: 4 }, 99, 99);
    assert.match(log, /ash reacts: Bridge-cover/, log);
    assert.equal(ash.fp, fp, `the first: free\n${log}`);
    log = enemy(st, { actor: 'dee', action: 'move', target: 'ash', yards: 4 }, 99, 99);
    assert.match(log, /ash reacts: Bridge-cover/, log);
    assert.equal(ash.fp, fp - 1, `the second: 1 Fatigue\n${log}`);
    log = enemy(st, { actor: 'eve', action: 'move', target: 'ash', yards: 4 }, 99, 99);
    assert.equal(ash.fp, fp - 2, `the third: 1 more\n${log}`);
    // its own turn comes again: the next is free
    nextRound(st);
    const now = ash.fp;
    log = enemy(st, { actor: 'fin', action: 'move', target: 'ash', yards: 4 }, 99, 99);
    assert.match(log, /ash reacts: Bridge-cover/, log);
    assert.equal(ash.fp, now, `free again\n${log}`);
});

test('Gangster: its step back is 3 yards and draws no opportunity attack', () => {
    const st = fight([[archer('ash', [fx('step-back', ['3'])]), 'player', 0], [plain('bo'), 'enemy', 1], [plain('dee'), 'enemy', 9]]);
    const log = act(st, { action: 'attack', target: 'bo', weapon: 'Bow Attack' }, 5, 1);
    assert.match(log, /steps away from bo · 1 → 4 yd/, log);
    assert.equal(struck(log), 0, log);
});

test('Trigger-discipline: once a fight, a shot at an enemy that moves (a bow in hand)', () => {
    const st = fight([[archer('ash', [fx('trigger-discipline')]), 'player', 0], [plain('bo'), 'enemy', 10], [plain('dee'), 'enemy', 10]]);
    let log = enemy(st, { actor: 'bo', action: 'move', target: 'ash', yards: 2 }, 99, 99);
    assert.match(log, /ash reacts: Trigger discipline/, log);
    assert.match(log, /Bow Attack/, log);
    log = enemy(st, { actor: 'dee', action: 'move', target: 'ash', yards: 2 });
    assert.doesNotMatch(log, /Trigger discipline/, `once a fight\n${log}`);
    // a sword in hand: nothing to shoot with
    const s2 = fight([[plain('ash', [fx('trigger-discipline')]), 'player', 0], [plain('bo'), 'enemy', 10]]);
    log = enemy(s2, { actor: 'bo', action: 'move', target: 'ash', yards: 2 });
    assert.doesNotMatch(log, /Trigger discipline/, log);
});

test('Field Surgery: 2d6 temporary health on an ally, and every bleeding stops (a severed limb\'s too)', () => {
    const st = fight([[ability(plain('ash'), 'Field Surgery', 'field-surgery', 1), 'player', 0], [plain('cy'), 'player', 0], [plain('bo'), 'enemy', 10]]);
    const cy = by(st, 'cy');
    severOne(st, cy, ['off arm']);
    assert.ok(conditions(cy).some(x => x.name === 'Severed limb'));
    const fp = by(st, 'ash').fp;
    const log = act(st, { action: 'cast', target: 'cy', weapon: 'Field Surgery' }, 3, 4);
    assert.ok(!conditions(cy).some(x => x.name === 'Severed limb'), log);
    const s = conditions(cy).find(x => x.name === 'Stitched');
    assert.ok(s && s.absorb >= 2 && s.absorb <= 12, log);
    assert.equal(by(st, 'ash').fp, fp - 1);
});

test('Transplant: a limb severed this round or the last goes back on; the patient gets Numbness of it, for good', () => {
    const st = fight([[ability(plain('ash'), 'Transplant', 'transplant', 4), 'player', 0], [plain('cy'), 'player', 0], [plain('bo'), 'enemy', 10]]);
    const cy = by(st, 'cy');
    severOne(st, cy, ['off arm']);
    nextRound(st); // the round after
    let log = act(st, { action: 'cast', target: 'cy', weapon: 'Transplant' });
    assert.equal(cy.wounds['off arm'], undefined, log);
    assert.ok(!conditions(cy).some(x => x.name === 'Severed limb'), log);
    assert.deepEqual(cy.gainedTraits, ['Numbness (arm)']);
    // each specific limb goes back on once: the same arm again is refused; a leg still goes on
    severOne(st, cy, ['off arm']);
    log = act(st, { action: 'cast', target: 'cy', weapon: 'Transplant' });
    assert.equal(cy.wounds['off arm']?.state, 'severed', log);
    assert.match(log, /can't take another limb there: off arm \(already transplanted once\)/, log);
    nextRound(st);
    severOne(st, cy, ['left leg']);
    log = act(st, { action: 'cast', target: 'cy', weapon: 'Transplant' });
    assert.equal(cy.wounds['left leg'], undefined, log);
    assert.deepEqual(cy.gainedTraits, ['Numbness (arm)', 'Numbness (leg)']);
    // the traits go to the sheet when the fight ends (the arm still severed: Missing Arm too)
    const calls = [];
    globalThis.window = globalThis.window || {};
    window.NPCBookSheet = { applyChanges: (id, ch) => { calls.push(ch); return { ok: true }; } };
    try { spentBack(st); } finally { delete window.NPCBookSheet; }
    assert.ok(calls.some(c => c.traits?.add?.includes('Numbness (arm)') && c.traits.add.includes('Numbness (leg)')), JSON.stringify(calls));
});

test('Transplant: not on a limb lost two rounds ago, nor one missing from the start; the other arm still goes on', () => {
    let st = fight([[ability(plain('ash'), 'Transplant', 'transplant', 4), 'player', 0], [plain('cy'), 'player', 0], [plain('bo'), 'enemy', 10]]);
    let cy = by(st, 'cy');
    severOne(st, cy, ['off arm']);
    nextRound(st); nextRound(st);
    let log = act(st, { action: 'cast', target: 'cy', weapon: 'Transplant' });
    assert.equal(cy.wounds['off arm']?.state, 'severed', log);
    assert.match(log, /no limb severed in the last 1 round/, log);
    st = fight([[ability(plain('ash'), 'Transplant', 'transplant', 4), 'player', 0], [plain('cy', [fx('missing', ['off arm'], 'Missing Arm')]), 'player', 0], [plain('bo'), 'enemy', 10]]);
    log = act(st, { action: 'cast', target: 'cy', weapon: 'Transplant' });
    assert.equal(by(st, 'cy').wounds['off arm']?.state, 'severed', log);
    // one arm transplanted: the other arm is its own limb, it goes on too
    st = fight([[ability(plain('ash'), 'Transplant', 'transplant', 4), 'player', 0], [plain('cy'), 'player', 0], [plain('bo'), 'enemy', 10]]);
    cy = by(st, 'cy');
    severOne(st, cy, ['off arm']);
    act(st, { action: 'cast', target: 'cy', weapon: 'Transplant' });
    severOne(st, cy, ['primary arm']);
    log = act(st, { action: 'cast', target: 'cy', weapon: 'Transplant' });
    assert.equal(cy.wounds['primary arm'], undefined, log);
    assert.deepEqual(cy.gainedTraits, ['Numbness (arm)', 'Numbness (arm)']);
});

test('Numbness (arm): -50 on what the off hand does', () => {
    const st = fight([[plain('ash', [fx('numb-arm', [], 'Numbness (arm)')]), 'player', 0], [plain('bo'), 'enemy', 1]]);
    const sc = by(st, 'ash').homebrew.scoped.find(x => x.only.includes('off-hand'));
    assert.equal(sc?.mods.attack, -50);
    assert.equal(sc?.mods.skill, -50);
});

test('It was so fluffy...: no Fatigue on its attacks, Bunny lover\'s 8 neither, whichever comes first', () => {
    for (const order of [['bunny-lover', 'so-fluffy'], ['so-fluffy', 'bunny-lover']]) {
        const st = fight([[plain('ash', order.map(n => fx(n))), 'player', 0], [plain('bo'), 'enemy', 1]]);
        const ash = by(st, 'ash');
        assert.equal(effectiveWeapon(st, ash, ash.weapons.find(w => w.name === 'Sword Attack')).cost, 0, order.join(' then '));
    }
});

test("War God's Curse (must-fight): only toward the nearest enemy, up to it, never away or past it", () => {
    const curse = () => plain('ash', [fx('no-retreat', [], "War God's Curse"), fx('must-fight', [], "War God's Curse")]);
    // -5 and 5: either; moving past -5 stops next to it, and a move from there is refused
    let st = fight([[curse(), 'player', 0], [plain('bo'), 'enemy', -5], [plain('dee'), 'enemy', 5]]);
    const ash = by(st, 'ash');
    let log = act(st, { action: 'move', target: 'dee', yards: 5 });
    assert.equal(ash.pos, 4, log);
    assert.doesNotMatch(log, /War god refuses/, 'dee was one of the nearest');
    st = fight([[curse(), 'player', 0], [plain('bo'), 'enemy', -5], [plain('dee'), 'enemy', 5]]);
    log = act(st, { action: 'move', to: -10 });
    assert.equal(by(st, 'ash').pos, -4, log);
    assert.match(log, /War god refuses your desire, you must fight/, log);
    log = act(st, { action: 'move', to: -2 });
    assert.equal(by(st, 'ash').pos, -4, `next to it: no more moving\n${log}`);
    assert.match(log, /War god refuses your desire, you must fight/, log);
    // a spot between it and the nearest: just goes there
    st = fight([[curse(), 'player', 0], [plain('bo'), 'enemy', -5], [plain('dee'), 'enemy', 5]]);
    log = act(st, { action: 'move', to: -2 });
    assert.equal(by(st, 'ash').pos, -2, log);
    assert.doesNotMatch(log, /War god refuses/, log);
    // -4 and 5: picking 5 goes to -4 anyway
    st = fight([[curse(), 'player', 0], [plain('bo'), 'enemy', -4], [plain('dee'), 'enemy', 5]]);
    log = act(st, { action: 'move', target: 'dee', yards: 5 });
    assert.equal(by(st, 'ash').pos, -3, log);
    assert.match(log, /War god refuses your desire, you must fight/, log);
    st = fight([[curse(), 'player', 0], [plain('bo'), 'enemy', -4], [plain('dee'), 'enemy', 5]]);
    log = act(st, { action: 'move', to: 5 });
    assert.equal(by(st, 'ash').pos, -3, log);
    assert.match(log, /War god refuses your desire, you must fight/, log);
});

test('Pacifist passes down: what it summons never deals damage either, nor what that brings in; its own strikes (an opportunity attack) neither', () => {
    const st = fight([[plain('ash', [fx('pacifist', [], 'Pacifist')]), 'player', 0], [plain('bo'), 'enemy', 1]]);
    const ash = by(st, 'ash');
    const [wolf] = addCombatant(st, soldier('wolf'), { by: ash, side: 'player', pos: 0 });
    st.turnLog = [];
    execStep(st, { actor: 'wolf', action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 'chain');
    assert.match(st.turnLog.join('\n'), /not for wolf/, st.turnLog.join('\n'));
    const [pup] = addCombatant(st, soldier('pup'), { by: wolf, side: 'player', pos: 0 });
    st.turnLog = [];
    execStep(st, { actor: 'pup', action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 'chain');
    assert.match(st.turnLog.join('\n'), /not for pup/, 'and on down the line');
    // someone else's summon fights as usual
    const [dog] = addCombatant(st, soldier('dog'), { by: by(st, 'bo'), side: 'enemy', pos: 1 });
    assert.equal(dog.passedBlocks, undefined);
    // the pacifist's own opportunity attack: refused
    const log = enemy(st, { actor: 'bo', action: 'move', to: 5 }, 5, 5);
    assert.match(log, /ash won't strike bo/, log);
    assert.doesNotMatch(log, /ash Sword Attack → bo/, log);
});

test('Berserker: +10 attack and +3 damage, fixed on the bleeding one until it is dead, an ally too, even once the bleeding stops; its own bleeding never', async () => {
    const { putCondition, endConditions } = await import('../../src/engine/effects.js');
    const st = fight([[plain('ash', [fx('berserk', [], 'Berserker')]), 'player', 0], [plain('cy'), 'player', 1], [plain('bo'), 'enemy', 1]]);
    const ash = by(st, 'ash'), cy = by(st, 'cy');
    putCondition(st, null, ash, 'Bleeding 1');
    assert.ok(!conditions(ash).some(x => x.name === 'Berserk'), 'its own bleeding: nothing');
    putCondition(st, null, cy, 'Bleeding 1');
    const z = conditions(ash).find(x => x.name === 'Berserk');
    assert.equal(z?.target, 'cy');
    assert.equal(z.mods.attack, 10);
    assert.equal(z.mods.damage, 3);
    endConditions(st, cy, ['Bleeding*']);
    assert.ok(conditions(ash).some(x => x.name === 'Berserk'), 'the bleeding stopped: still fixed');
    const log = act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 5, 1);
    assert.match(log, /ash is Berserk: goes for cy instead of bo/, log);
    assert.match(log, /1 \+ 2 \+ 3|→ 6 damage/, log);
});

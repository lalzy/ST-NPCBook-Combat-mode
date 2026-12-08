// The core-ruleset audit fixes in play: guard break, lasting zones, animate corpse, guardian, duelist, focused caster,
// quick draw, deadeye (marksman), second wind, shield bash, silver oil. Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { putCondition, conditions } from '../../src/engine/effects.js';
import { tickZones } from '../../src/engine/area.js';
import { runTriggers } from '../../src/engine/triggers.js';
import { hooks } from '../../src/engine/hooks.js';
import { leftOf } from '../../src/engine/economy.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const plain = (name, opts = {}, macros = []) => ({ ...soldier(name, opts), macros });
const trait = (name, ...args) => ({ name, args, from: 'Trait', row: 'trait' });
const spell = (ch, name, fx, args, row = {}) => ({ ...ch, macros: [...ch.macros, { name: fx, args, from: name, row: 'ability' }],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 60, ability: 'spell', attack: true, use: 'ranged', aim: 'enemy', range: 20, hits: 'direct', cost: 1, resource: 'Fatigue', ...row }] });

function duel(a, b, more = [], reactions = {}) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false, ...reactions }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
        ...more,
    ]);
    const st = createCombat({ title: 'Duel', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const logOf = (st) => st.turnLog.join('\n');
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return logOf(st); };
const has = (c, n) => conditions(c).some(x => x.name === n);

test('Breach: Guard Broken makes the next reaction fail (no parry)', () => {
    const st = duel(spell(plain('ash', {}, [trait('extra-primary')]), 'Breach', 'break-guard', []), soldier('bo'));
    act(st, { action: 'cast', target: 'bo', weapon: 'Breach' }, 5);
    assert.ok(has(by(st, 'bo'), 'Guard Broken'), logOf(st));
    const l = act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 30, 3);
    assert.doesNotMatch(l, /parr(y|ies)/i, l);
    assert.ok(by(st, 'bo').hp < 10, l);
});

test('Blizzard zone: whoever is inside at the end of a round takes the dice and is Slowed, for its rounds', () => {
    const b = spell(plain('ash'), 'Blizzard', 'blast', ['4'], { aim: 'enemy', anywhere: true, hits: 'auto' });
    const a = { ...b, macros: [...b.macros, { name: 'zone', args: ['4', '2', '1d6'], from: 'Blizzard', row: 'ability' }, { name: 'slow', args: [], from: 'Blizzard', row: 'ability' }] };
    const st = duel(a, plain('bo'));
    by(st, 'bo').pos = 10;
    act(st, { action: 'cast', target: 'bo', weapon: 'Blizzard' }, 5, 1, 1);
    assert.equal(st.zones.length, 1, logOf(st));
    st.turnLog = [];
    const hp = by(st, 'bo').hp;
    forceDice(4); tickZones(st); clearForcedDice();
    assert.equal(by(st, 'bo').hp, hp - 4, logOf(st));
    assert.ok(has(by(st, 'bo'), 'Slowed'));
    assert.equal(by(st, 'ash').hp, 10, 'the caster is outside');
    forceDice(4); tickZones(st); clearForcedDice();
    assert.equal(st.zones.length, 0, 'gone after its rounds');
});

test('Animate Corpse: a fresh corpse rises in place for good; a destroyed one cannot; it rises again once killed again', () => {
    hooks.summon = (name) => ({ ...plain(name.toLowerCase()), name });
    try {
        const a = spell(plain('ash'), 'Animate Corpse', 'animate-corpse', ['Zombie', 'Skeleton'], { aim: 'any', hits: 'auto', range: 10 });
        const st = duel(a, plain('bo'), [{ name: 'cy', ch: plain('cy'), side: 'enemy', controller: 'llm', pos: 2 }]);
        const bo = by(st, 'bo');
        bo.status = 'dead';
        act(st, { action: 'cast', target: 'bo', weapon: 'Animate Corpse' }, 5);
        // the dead one itself rises, a zombie on the caster's side
        assert.equal(bo.status, 'ok', logOf(st));
        assert.equal(bo.side, 'player');
        assert.equal(bo.raisedBy, 'ash');
        assert.ok(has(bo, 'Zombie'), logOf(st));
        assert.ok(!bo.leavesIn, 'no time limit');
        assert.match(act(st, { action: 'cast', target: 'bo', weapon: 'Animate Corpse' }, 5), /no valid target \(bo\)/);
        bo.status = 'dead';
        act(st, { action: 'cast', target: 'bo', weapon: 'Animate Corpse' }, 5);
        assert.equal(bo.status, 'ok', logOf(st));
        const st2 = duel(a, plain('bo'), [{ name: 'cy', ch: plain('cy'), side: 'enemy', controller: 'llm', pos: 2 }]);
        by(st2, 'bo').status = 'dead';
        by(st2, 'bo').corpse = 'destroyed';
        assert.match(act(st2, { action: 'cast', target: 'bo', weapon: 'Animate Corpse' }, 5), /can't be raised/);
    } finally { hooks.summon = null; }
});

test('Guardian: an attack at an ally behind it goes at the Guardian; an ally in front is not covered', () => {
    let st = duel(plain('ash'), plain('bo', {}, [trait('guardian')]), [{ name: 'cy', ch: plain('cy'), side: 'enemy', controller: 'llm', pos: 3 }]);
    by(st, 'ash').macros = [];
    act(st, { action: 'attack', target: 'cy', weapon: 'Sword Attack' }, 30, 3);
    assert.equal(by(st, 'cy').hp, 10, logOf(st));
    assert.ok(by(st, 'bo').hp < 10, logOf(st));
    st = duel(plain('ash'), plain('bo', {}, [trait('guardian')]), [{ name: 'cy', ch: plain('cy'), side: 'enemy', controller: 'llm', pos: 1 }]);
    by(st, 'bo').pos = 3;
    act(st, { action: 'attack', target: 'cy', weapon: 'Sword Attack' }, 30, 3);
    assert.ok(by(st, 'cy').hp < 10, logOf(st));
    assert.equal(by(st, 'bo').hp, 10);
});

test('Duelist: +5 Defense only while the off-hand is empty', async () => {
    const { macroParts } = await import('../../src/engine/homebrew.js');
    const st = duel(plain('ash', {}, [trait('duelist', '5')]), plain('bo'));
    const ash = by(st, 'ash');
    assert.equal(macroParts(ash, 'defense').reduce((n, x) => n + x.n, 0), 5);
    const st2 = duel(plain('ash', { shield: true }, [trait('duelist', '5')]), plain('bo'));
    assert.equal(macroParts(by(st2, 'ash'), 'defense').reduce((n, x) => n + x.n, 0), 0, 'a shield in the off-hand');
});

test('Focused Caster: only spells of its school cost 1 less (never below 1)', () => {
    const a = spell(spell({ ...plain('ash', {}, [trait('focus', 'Fire Magic')]) }, 'Firebolt', 'damage', ['1d6'], { skillName: 'Fire Magic', cost: 3 }),
        'Frost', 'damage', ['1d6'], { skillName: 'Cold Magic', cost: 3 });
    const st = duel(a, plain('bo'));
    const fp0 = by(st, 'ash').fp;
    act(st, { action: 'cast', target: 'bo', weapon: 'Firebolt' }, 95);
    const fire = fp0 - by(st, 'ash').fp;
    st.turnLog = [];
    const fp1 = by(st, 'ash').fp;
    by(st, 'ash').used = {}; startPlayerTurn(st);
    act(st, { action: 'cast', target: 'bo', weapon: 'Frost' }, 95);
    const cold = fp1 - by(st, 'ash').fp;
    assert.equal(Math.abs(fire), 2, logOf(st));
    assert.equal(Math.abs(cold), 3, logOf(st));
});

test('Deadeye: an aimed attack loses 10 less', () => {
    const l = (macros) => { const st = duel(plain('ash', {}, macros), plain('bo')); return act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack', location: 'head' }, 99, 3); };
    const plainLog = l([]), deadLog = l([trait('marksman', '10')]);
    const target = (s) => Number(s.match(/= (\d+) ·/)[1]);
    assert.equal(target(deadLog) - target(plainLog), 10, `${plainLog}\n---\n${deadLog}`);
});

test('Hardy (second wind 2): 2 Fatigue back at the start of its turn once it has gained 2, once a fight', () => {
    const st = duel(plain('ash', {}, [trait('second-wind', '2')]), plain('bo'));
    const ash = by(st, 'ash');
    const full = ash.fp;
    ash.fp = full - 1;
    runTriggers(st, 'turnStart', { subject: ash, other: null, vars: {} });
    assert.equal(ash.fp, full - 1, 'not before it has gained 2');
    ash.fp = full - 4;
    runTriggers(st, 'turnStart', { subject: ash, other: null, vars: {} });
    assert.equal(ash.fp, full - 2, logOf(st));
    ash.fp = full - 4;
    runTriggers(st, 'turnStart', { subject: ash, other: null, vars: {} });
    assert.equal(ash.fp, full - 4, 'once a fight only');
});

test('shield bash: rolled with Shield, pushes 1 yard and knocks down', () => {
    const a = { ...plain('ash'), rollables: [...plain('ash').rollables, { group: 'Skills & spells', name: 'Shield', target: 60 }],
        combat: [...plain('ash').combat,
            { group: 'Attack', kind: 'roll', name: 'Round shield Bash', target: 60, item: 'Round shield', use: 'melee', reach: 1 },
            { group: 'Damage', kind: 'damage', name: 'Round shield Bash Damage', n: 1, sides: 4, add: 0, type: 'blunt', mult: 1, item: 'Round shield' }],
        macros: [{ name: 'push', args: ['1'], from: 'Round shield Bash', row: 'item' }, { name: 'knockdown', args: [], from: 'Round shield Bash', row: 'item' }],
        held: { primary: 'Sword', off: 'Round shield' }, holdable: [{ name: 'Sword', hands: 1 }, { name: 'Round shield', hands: 1 }] };
    const st = duel(a, plain('bo'));
    act(st, { action: 'attack', target: 'bo', weapon: 'Round shield Bash' }, 30, 2);
    assert.equal(by(st, 'bo').posture.name, 'Prone', logOf(st));
    assert.equal(Math.abs(by(st, 'bo').pos - by(st, 'ash').pos), 2, logOf(st));
});

test('silver oil: the weapon in hand does +1d4 arcane, so it harms the Immaterial', () => {
    const st = duel(plain('ash'), plain('bo', {}, [trait('immaterial')]));
    putCondition(st, by(st, 'ash'), by(st, 'ash'), 'Silvered weapon');
    act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 30, 3, 4);
    assert.ok(by(st, 'bo').hp < 10, logOf(st));
});

test('Quick Draw: taking another weapon in hand is a minor action, not a primary', async () => {
    const { leftOf } = await import('../../src/engine/economy.js');
    const withDagger = (macros) => { const p = plain('ash', {}, macros); return { ...p, holdable: [...p.holdable, { name: 'Dagger', hands: 1 }],
        combat: [...p.combat, { group: 'Attack', kind: 'roll', name: 'Dagger Attack', target: 50, item: 'Dagger', use: 'melee', reach: 1 }] }; };
    for (const [macros, left] of [[[], { primary: 0, minor: 1, tail: 0 }], [[trait('quick-draw')], { primary: 1, minor: 0, tail: 0 }]]) {
        const st = duel(withDagger(macros), plain('bo'));
        act(st, { action: 'swap', weapon: 'Dagger Attack' });
        assert.match(logOf(st), /readies/, logOf(st));
        assert.deepEqual(leftOf(st.rules, by(st, 'ash')), left, logOf(st));
    }
});

test('dismember (Executioner): a cutting hit with that weapon skill severs a limb at half the usual injury', () => {
    const sword = (macros) => { const p = plain('ash', {}, macros); return { ...p, combat: p.combat.map(r => (r.name === 'Sword Attack' ? { ...r, skillName: 'Blades' } : r)) }; };
    const swing = (macros, dmg = 1) => { // 1d6+2 = 3: under 2 × Limb Health 3, at the halved 3
        const st = duel(sword(macros), plain('bo'));
        by(st, 'bo').hp = 50; by(st, 'bo').maxHp = 50;
        act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack', location: 'off arm' }, 2, dmg);
        return st;
    };
    const limb = (st) => by(st, 'bo').wounds?.['off arm']?.state || '';
    let st = swing([]);
    assert.notEqual(limb(st), 'severed', logOf(st));
    st = swing([trait('dismember', 'Blades')]);
    assert.equal(limb(st), 'severed', logOf(st));
    assert.match(logOf(st), /severed \(Trait: at ×0\.5 the usual injury\)/);
    st = swing([trait('dismember', 'Polearms')]);
    assert.notEqual(limb(st), 'severed', 'another weapon skill: no');
    const club = { ...sword([trait('dismember', 'Blades')]) };
    club.combat = club.combat.map(r => (r.kind === 'damage' ? { ...r, type: 'blunt' } : r));
    st = duel(club, plain('bo'));
    by(st, 'bo').hp = 50;
    act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack', location: 'off arm' }, 2, 1);
    assert.notEqual(limb(st), 'severed', 'not a cutting strike: no');
});

test('Caretaker: its risen zombies get +5 health and Tended (+4 damage); Necromancer casts it as a minor action', () => {
    hooks.summon = (name) => ({ ...plain(name.toLowerCase()), name });
    try {
        const a = spell(plain('ash', {}, [trait('caretaker'), trait('necromancer')]), 'Animate Corpse', 'animate-corpse', ['Zombie', 'Skeleton'], { aim: 'any', hits: 'auto', range: 10 });
        const st = duel(a, plain('bo'), [{ name: 'cy', ch: plain('cy'), side: 'enemy', controller: 'llm', pos: 2 }]);
        by(st, 'bo').status = 'dead';
        act(st, { action: 'cast', target: 'bo', weapon: 'Animate Corpse' }, 5);
        const z = by(st, 'bo');
        assert.equal(z.raisedBy, 'ash', logOf(st));
        assert.equal(z.hp, 15, logOf(st));
        assert.ok(has(z, 'Tended'), logOf(st));
        const left = leftOf(st.rules, by(st, 'ash'));
        assert.equal(left.primary, 1, logOf(st));
        assert.equal(left.minor, 0, logOf(st));
    } finally { hooks.summon = null; }
});

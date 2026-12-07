import test from 'node:test';
import assert from 'node:assert/strict';
import { setSpace } from '../../src/engine/space.js';
import { buildCombatant } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { enqueue, runQueue, guardianFor, firstInPath } from '../../src/engine/resolve.js';
import { normalizeRules } from '../../src/core/rules.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_BESTIARY } from '../../src/core/constants/bestiary.js';
import { CORE_RACES } from '../../../NPC-Book-character-sheet/src/core/constants/races.js';
import { CORE_ABILITIES } from '../../../NPC-Book-character-sheet/src/core/constants/abilities.js';
import { CORE_ITEMS } from '../../../NPC-Book-character-sheet/src/core/constants/items.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { soldier } from '../core-sim.mjs';

const pack = normalizePack(CORE_D100);
const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });

// Simple 2D Chebyshev square grid (1 tile = 1 yard)
const GRID = {
    id: 'test-grid',
    label: 'Grid',
    distance: (a, b) => Math.max(Math.abs(a.pos.x - b.pos.x), Math.abs(a.pos.y - b.pos.y)),
    distanceTo: (c, p) => Math.max(Math.abs(c.pos.x - p.x), Math.abs(c.pos.y - p.y)),
    moveToward(c, t, yards) {
        const dx = t.pos.x - c.pos.x, dy = t.pos.y - c.pos.y;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        const step = Math.max(0, Math.min(yards, d - 1));
        if (!step) return 0;
        c.pos = { x: c.pos.x + Math.sign(dx) * step, y: c.pos.y + Math.sign(dy) * step };
        return step;
    },
    moveAway(c, from, yards) {
        const dx = c.pos.x - from.pos.x, dy = c.pos.y - from.pos.y;
        const sx = Math.sign(dx) || 1, sy = Math.sign(dy);
        c.pos = { x: c.pos.x + sx * yards, y: c.pos.y + sy * yards };
        return yards;
    },
    moveTo(c, p, yards) {
        const dx = p.x - c.pos.x, dy = p.y - c.pos.y;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        const step = Math.min(yards, d);
        c.pos = { x: c.pos.x + Math.sign(dx) * Math.min(Math.abs(dx), step), y: c.pos.y + Math.sign(dy) * Math.min(Math.abs(dy), step) };
        return step;
    },
    spot: (c, ref, yards) => ({ x: c.pos.x + yards, y: c.pos.y }),
    posText: (p) => `${p.x},${p.y}`,
    parsePos: (s) => { const [x, y] = String(s).split(',').map(Number); return { x: x || 0, y: y || 0 }; },
};

const plain = (name, macros = [], extra = {}) => ({ ...soldier(name), macros, ...extra });
const ability = (ch, name, effects, row = {}) => ({
    ...ch,
    macros: [...(ch.macros || []), ...effects.map(([e, args = []]) => ({ name: e, args, from: name, row: 'ability' }))],
    combat: [...(ch.combat || []), { group: 'Abilities', kind: 'roll', name, target: 80, ability: 'spell', attack: true, use: 'ranged', aim: 'enemy', range: 25, hits: 'roll', ...row }],
});
const act = (st, step, ...rolls) => {
    if (rolls.length) forceDice(...rolls);
    try { playerAction(st, step); } finally { clearForcedDice(); }
};
const by = (st, id) => st.combatants.find(c => c.id === id);

test('1. Guardian 2D cone: A1-A3 behind G are protected from E, A4 is not', () => {
    setSpace(GRID);
    try {
        const E = buildCombatant(plain('E'), { id: 'E', side: 'enemy', pos: 0 }, rules, pack);
        const G = buildCombatant(plain('G', [{ name: 'guardian', args: [], from: 'Guardian', row: 'trait' }]), { id: 'G', side: 'player', pos: 0 }, rules, pack);
        const A1 = buildCombatant(plain('A1'), { id: 'A1', side: 'player', pos: 0 }, rules, pack);
        const A2 = buildCombatant(plain('A2'), { id: 'A2', side: 'player', pos: 0 }, rules, pack);
        const A3 = buildCombatant(plain('A3'), { id: 'A3', side: 'player', pos: 0 }, rules, pack);
        const A4 = buildCombatant(plain('A4'), { id: 'A4', side: 'player', pos: 0 }, rules, pack);
        E.pos = { x: 2, y: 0 };
        G.pos = { x: 2, y: 1 };
        A1.pos = { x: 1, y: 2 };
        A2.pos = { x: 2, y: 2 };
        A3.pos = { x: 3, y: 2 };
        A4.pos = { x: 4, y: 2 };
        const st = createCombat({ title: 'Guard Cone', combatants: [E, G, A1, A2, A3, A4], rules, first: 'enemy', pack });
        assert.equal(guardianFor(st, E, A1)?.id, 'G', 'A1=(1,2) must be protected by G');
        assert.equal(guardianFor(st, E, A2)?.id, 'G', 'A2=(2,2) must be protected by G');
        assert.equal(guardianFor(st, E, A3)?.id, 'G', 'A3=(3,2) must be protected by G');
        assert.equal(guardianFor(st, E, A4), null, 'A4=(4,2) must NOT be protected by G');

        // Immaterial attacker passes right through Guardian
        const Ghost = buildCombatant(plain('Ghost', [{ name: 'immaterial', args: [], from: 'Immaterial', row: 'trait' }]), { id: 'Ghost', side: 'enemy', pos: 0 }, rules, pack);
        Ghost.pos = { x: 2, y: 0 };
        assert.equal(guardianFor(st, Ghost, A2), null, 'Immaterial attacker passes right through Guardian');

        // Immaterial Guardian cannot body-block
        const GhostG = buildCombatant(plain('GhostG', [{ name: 'guardian', args: [], from: 'Guardian', row: 'trait' }, { name: 'immaterial', args: [], from: 'Immaterial', row: 'trait' }]), { id: 'GhostG', side: 'player', pos: 0 }, rules, pack);
        GhostG.pos = { x: 2, y: 1 };
        const st2 = createCombat({ title: 'Ghost Guard', combatants: [E, GhostG, A2], rules, first: 'enemy', pack });
        assert.equal(guardianFor(st2, E, A2), null, 'Immaterial Guardian cannot body-block');
    } finally {
        setSpace(null);
    }
});

test('2. Hydra reach progression (Young 2 yd, Adult/Ancient 4 yd) & Bestiary/Race sizes', () => {
    const ab = (name) => CORE_ABILITIES.find(a => a.name === name);
    assert.match(ab('Bite (Hydra)').effects, /\breach 1\b/, 'Young Hydra Bite (Hydra) = 1 + 1 = 2 yd reach');
    assert.match(ab('Bite (Adult Hydra)').effects, /\breach 3\b/, 'Adult/Ancient Hydra Bite = 1 + 3 = 4 yd reach');
    const young = CORE_BESTIARY.find(b => b.id === 'hydra_youngling');
    const adult = CORE_BESTIARY.find(b => b.id === 'hydra_adult');
    const ancient = CORE_BESTIARY.find(b => b.id === 'hydra_ancient');
    assert.equal(young.size, 2);
    assert.equal(adult.size, 3);
    assert.equal(ancient.size, 3);
    assert.ok(adult.build.abilities.some(a => a.name === 'Bite (Adult Hydra)' && a.replaces === 'Bite (Hydra)'));
    assert.ok(ancient.build.abilities.some(a => a.name === 'Bite (Adult Hydra)' && a.replaces === 'Bite (Hydra)'));

    // Giant has Stomp reach 3 (reach 2) and Boulder Throw (ranged 20)
    assert.match(ab('Stomp').effects, /\breach 2\b/);
    assert.equal(ab('Boulder Throw').range, 20);
    const giantRace = CORE_RACES.find(r => r.name === 'Giant');
    assert.equal(giantRace.size, 3);
    assert.ok(giantRace.abilities.includes('Boulder Throw'));

    // Combatant carries size field without affecting 1D
    const c = buildCombatant({ ...plain('Big'), size: 3 }, { id: 'big', side: 'enemy', pos: 5 }, rules, pack);
    assert.equal(c.size, 3);
});

test('3. Flight: immune to melee & ground hazards, hit by ranged, can use breath/spells while flying, Land restores melee', () => {
    for (const rn of ['Bird', 'Bat', 'Harpy', 'Fairy', 'Dragon', 'Air Elemental']) {
        const r = CORE_RACES.find(x => x.name === rn);
        assert.ok(r.abilities.includes('Fly') && r.abilities.includes('Land'), `${rn} must have Fly and Land`);
    }

    let dragonCh = plain('Dragon', [], { hp: 40, maxHp: 40 });
    dragonCh = ability(dragonCh, 'Fly', [['flight'], ['minor-action']], { ability: 'innate', kind: 'innate', use: 'melee', aim: 'self', hits: 'auto' });
    dragonCh = ability(dragonCh, 'Land', [['cure', ['Flying']], ['free-action']], { ability: 'innate', kind: 'innate', use: 'melee', aim: 'self', hits: 'auto' });
    dragonCh = ability(dragonCh, 'Fire Breath', [['cone', ['15']], ['damage', ['3d6', 'fire']]], { ability: 'innate', kind: 'innate', use: 'ranged', range: 15, anywhere: true, hits: 'direct', target: 80 });

    let heroCh = plain('Hero', [], { hp: 40, maxHp: 40 });
    heroCh = ability(heroCh, 'Ice Slick', [['blast', ['2']], ['slow'], ['ground']], { ability: 'spell', kind: 'spell', use: 'ranged', range: 20, anywhere: true, hits: 'direct', target: 80 });
    heroCh.combat.push({ group: 'Weapons', kind: 'roll', name: 'Longbow', target: 80, attack: true, ranged: true, use: 'ranged', range: 50, hits: 'direct' });
    heroCh.macros.push({ name: 'damage', args: ['1d6+1', 'pierce'], from: 'Longbow', row: 'attack' });

    const dragon = buildCombatant(dragonCh, { id: 'dragon', side: 'player', pos: 0, controller: 'user' }, rules, pack);
    const hero = buildCombatant(heroCh, { id: 'hero', side: 'enemy', pos: 1, controller: 'user' }, rules, pack);
    const st = createCombat({ title: 'Flight Test', combatants: [dragon, hero], rules, first: 'player', pack });
    startPlayerTurn(st);

    // Dragon takes flight
    act(st, { actor: 'dragon', action: 'ability', weapon: 'Fly', target: 'dragon' });
    assert.ok(by(st, 'dragon').conditions.some(c => c.name === 'Flying'), 'Dragon is now Flying');

    // Dragon cannot melee Sword while Flying
    const hpBeforeMelee = by(st, 'hero').hp;
    act(st, { actor: 'dragon', action: 'attack', weapon: 'Sword', target: 'hero' }, 20, 4);
    assert.equal(by(st, 'hero').hp, hpBeforeMelee, 'Flying dragon cannot use melee');

    // Dragon CAN use Fire Breath (ranged cone) while Flying!
    act(st, { actor: 'dragon', action: 'ability', weapon: 'Fire Breath', target: 'hero' }, 20, 4, 4, 4);
    assert.ok(by(st, 'hero').hp < hpBeforeMelee, 'Flying dragon CAN still use Fire Breath');

    // Hero (enemy) tries melee Sword, ground Ice Slick, and ranged Longbow against Flying dragon
    hero.actions = { primary: 4, minor: 2 };
    const runStep = (step, ...rolls) => {
        if (rolls.length) forceDice(...rolls);
        try { enqueue(st, { t: 'step', step, source: 'plan' }); runQueue(st); } finally { clearForcedDice(); }
    };
    const dHpBefore = by(st, 'dragon').hp;
    runStep({ actor: 'hero', action: 'attack', weapon: 'Sword', target: 'dragon' }, 20, 5);
    assert.equal(by(st, 'dragon').hp, dHpBefore, 'Hero melee Sword cannot hit Flying dragon');

    // Ground hazard Ice Slick does NOT hit Flying dragon
    runStep({ actor: 'hero', action: 'cast', weapon: 'Ice Slick', target: 'dragon' }, 20);
    assert.ok(!by(st, 'dragon').conditions.some(c => c.name === 'Slowed'), 'Flying dragon is immune to ground hazard Ice Slick');

    // Ranged Longbow CAN hit Flying dragon
    hero.held = ['Longbow'];
    runStep({ actor: 'hero', action: 'attack', weapon: 'Longbow', target: 'dragon' }, 20, 5);
    assert.ok(by(st, 'dragon').hp < dHpBefore, 'Hero ranged Longbow hits Flying dragon');

    // Dragon lands and can melee again
    dragon.actions = { primary: 2, minor: 1 };
    act(st, { actor: 'dragon', action: 'ability', weapon: 'Land', target: 'dragon' });
    assert.ok(!by(st, 'dragon').conditions.some(c => c.name === 'Flying'), 'Dragon landed');
    const hpBeforeLanded = by(st, 'hero').hp;
    act(st, { actor: 'dragon', action: 'attack', weapon: 'Sword', target: 'hero' }, 20, 4);
    assert.ok(by(st, 'hero').hp < hpBeforeLanded, 'Landed dragon can melee again');
});

test('4. 2D Arcane Wave (firstInPath), 2D Fireball tile targeting, 2D Fire Breath cone, Blink to tile, and Caltrops/Smoke zones', () => {
    const caltrops = CORE_ITEMS.find(i => i.name === 'Caltrops');
    const smoke = CORE_ITEMS.find(i => i.name === 'Smoke bomb');
    const firepot = CORE_ITEMS.find(i => i.name === 'Firepot');
    assert.ok(caltrops && smoke && firepot);

    setSpace(GRID);
    try {
        let mCh = plain('Mage', [], { hp: 30, maxHp: 30, fp: 30, maxFp: 30 });
        mCh = ability(mCh, 'Fireball', [['blast', ['2']], ['damage', ['2d6', 'fire']]], { ability: 'spell', kind: 'spell', use: 'ranged', range: 25, anywhere: true, hits: 'direct', target: 90 });
        mCh = ability(mCh, 'Fire Breath', [['cone', ['10', '60']], ['damage', ['2d6', 'fire']]], { ability: 'innate', kind: 'innate', use: 'ranged', range: 10, anywhere: true, hits: 'direct', target: 90 });
        mCh = ability(mCh, 'Blink', [['teleport', ['10']]], { ability: 'spell', kind: 'spell', use: 'melee', aim: 'self', hits: 'auto', target: 90 });

        const m = buildCombatant(mCh, { id: 'mage', side: 'player', pos: 0, controller: 'user' }, rules, pack);
        const e1 = buildCombatant(plain('E1', [], { hp: 30, maxHp: 30 }), { id: 'e1', side: 'enemy', pos: 0 }, rules, pack);
        const e2 = buildCombatant(plain('E2', [], { hp: 30, maxHp: 30 }), { id: 'e2', side: 'enemy', pos: 0 }, rules, pack);
        const e3 = buildCombatant(plain('E3', [], { hp: 30, maxHp: 30 }), { id: 'e3', side: 'enemy', pos: 0 }, rules, pack);
        m.pos = { x: 0, y: 0 };
        e1.pos = { x: 2, y: 0 }; // on ray to e2, inside 60° east cone
        e2.pos = { x: 5, y: 0 }; // behind e1 on ray, inside 60° east cone
        e3.pos = { x: 0, y: 5 }; // due south — outside east cone and off ray

        const st = createCombat({ title: '2D Spells', combatants: [m, e1, e2, e3], rules, first: 'player', pack });
        startPlayerTurn(st);

        // 2D Arcane Wave firstInPath: ray from (0,0) -> (5,0) hits e1 at (2,0) first
        assert.equal(firstInPath(st, m, e2, { ranged: true, range: 5 })?.id, 'e1');

        // 2D Fire Breath cone aimed east at { x: 5, y: 0 }: hits e1 & e2, misses e3 at (0, 5)
        m.actions = { primary: 5, minor: 5 };
        act(st, { actor: 'mage', action: 'ability', weapon: 'Fire Breath', spot: { x: 5, y: 0 } }, 10, 3, 3, 3, 3);
        assert.ok(e1.hp < 30 && e2.hp < 30, 'Cone hits e1 and e2 along east cone');
        assert.equal(e3.hp, 30, 'Cone misses e3 off to the south');

        // 2D Fireball aimed at empty tile { x: 0, y: 4 } (within 2 tiles of e3 at (0,5))
        act(st, { actor: 'mage', action: 'cast', weapon: 'Fireball', spot: { x: 0, y: 4 } }, 10, 4, 4);
        assert.ok(e3.hp < 30, '2D Fireball at tile (0,4) hits e3 at (0,5)');

        // 2D Blink with destination tile { x: 4, y: 4 } (distance 4 <= 10)
        act(st, { actor: 'mage', action: 'cast', weapon: 'Blink', target: 'mage', to: { x: 4, y: 4 } });
        assert.deepEqual(m.pos, { x: 4, y: 4 }, 'Blink teleports directly to 2D destination tile');
    } finally {
        setSpace(null);
    }
});

test('5. New Bestiary & Races: Chimera independent 3-yd severable snake tail, Slime Devour (3-turn Vigor dissolution), Lich, Succubus/Incubus, Slime-girls, Centaurs', async () => {
    const { endTurn } = await import('../../src/engine/turns.js');
    const { leftOf } = await import('../../src/engine/economy.js');
    // 1) All new races and bestiary entries exist
    for (const rn of ['Chimera', 'Succubus / Incubus', 'Slime (Poison)', 'Slime (Cold)', 'Slime (Fire)', 'Slime-girl (Poison)', 'Slime-girl (Cold)', 'Slime-girl (Fire)', 'Centaur']) {
        assert.ok(CORE_RACES.some(r => r.name === rn), `Race ${rn} must exist`);
    }
    for (const id of ['lich', 'chimera', 'succubus', 'incubus', 'slime_poison', 'slime_cold', 'slime_fire', 'slime_girl_poison', 'slime_girl_cold', 'slime_girl_fire', 'centaur_archer', 'centaur_outrider']) {
        assert.ok(CORE_BESTIARY.some(b => b.id === id), `Bestiary ${id} must exist`);
    }

    // 2) Chimera: 3-yard reach independent snake tail action, disabled when snake tail is severed
    let chiCh = plain('Chimera', [
        { name: 'body', args: ['chimera'], from: 'Chimera', row: 'trait' },
        { name: 'tail-action', args: [], from: 'Chimera', row: 'trait' },
    ], { hp: 40, maxHp: 40 });
    chiCh = ability(chiCh, 'Venomous Bite (Chimera)', [['damage', ['1d4', 'pierce']], ['reach', ['2']], ['poison'], ['chimera-snake'], ['tail-only']], {
        ability: 'innate', kind: 'innate', use: 'melee', ranged: false, aim: 'enemy', hits: 'direct', target: 85,
    });
    const chi = buildCombatant(chiCh, { id: 'chimera', side: 'player', pos: 0, controller: 'user' }, rules, pack);
    const foe = buildCombatant(plain('Foe', [], { hp: 30, maxHp: 30 }), { id: 'foe', side: 'enemy', pos: 3 }, rules, pack);
    const st1 = createCombat({ title: 'Chimera Test', combatants: [chi, foe], rules, first: 'player', pack });
    startPlayerTurn(st1);

    // Snake tail reaches 3 yards and uses only tail action (leaves primary & minor untouched)
    const biteW = chi.weapons.find(w => w.name === 'Venomous Bite (Chimera)');
    assert.equal(biteW.reach, 3, 'Chimera snake tail has 3-yard reach');
    act(st1, { actor: 'chimera', action: 'ability', weapon: 'Venomous Bite (Chimera)', target: 'foe' }, 20, 3);
    const afterTail = leftOf(st1.rules, chi);
    assert.equal(afterTail.tail, 0, 'Snake tail spends tail action');
    assert.equal(afterTail.primary, 1, 'Lion primary action remains unused');
    assert.ok(foe.conditions.some(c => c.name === 'Poisoned'), 'Snake tail poisons target at 3 yd');

    // Severing the snake tail disables Venomous Bite (Chimera)
    chi.wounds = { ...(chi.wounds || {}), 'snake tail': { state: 'severed' } };
    startPlayerTurn(st1);
    const hpAfterSever = foe.hp;
    act(st1, { actor: 'chimera', action: 'ability', weapon: 'Venomous Bite (Chimera)', target: 'foe' }, 20, 3);
    assert.equal(foe.hp, hpAfterSever, 'Severed snake tail cannot attack');

    // 3) Slime Devour: Vigor-resisted engulf, per-turn Vigor escape check, dissolves (dead, destroyed) after 3 turns
    let slimeCh = plain('Slime', [
        { name: 'immune', args: ['cut'], from: 'Slime', row: 'trait' },
        { name: 'immune', args: ['pierce'], from: 'Slime', row: 'trait' },
        { name: 'weak', args: ['blunt'], from: 'Slime', row: 'trait' },
    ], { hp: 30, maxHp: 30 });
    slimeCh = ability(slimeCh, 'Devour', [['devour']], { ability: 'innate', kind: 'innate', use: 'melee', ranged: false, aim: 'enemy', hits: 'direct', target: 90 });
    const slime = buildCombatant(slimeCh, { id: 'slime', side: 'player', pos: 0, controller: 'user' }, rules, pack);
    const victim = buildCombatant(plain('Victim', [], { hp: 30, maxHp: 30, attrs: { Vigor: 5, Acuity: 5, Guile: 5 } }), { id: 'victim', side: 'enemy', pos: 1 }, rules, pack);
    const st2 = createCombat({ title: 'Slime Devour Test', combatants: [slime, victim], rules, first: 'player', pack });
    startPlayerTurn(st2);

    // Slime hits Devour (attack roll 10 succeeds, victim Vigor resist 95 fails)
    act(st2, { actor: 'slime', action: 'ability', weapon: 'Devour', target: 'victim' }, 10, 95);
    assert.ok(victim.conditions.some(c => c.name === 'Devoured'), 'Victim is Devoured');

    // Victim fails Vigor recovery roll 3 turns in a row -> dissolved (dead, corpse destroyed = unrecoverable)
    forceDice(95, 95, 95);
    try {
        st2.phase = 'enemyDone'; endTurn(st2);
        assert.equal(victim.status, 'ok', 'Still alive after turn 1 inside slime');
        st2.phase = 'enemyDone'; endTurn(st2);
        assert.equal(victim.status, 'ok', 'Still alive after turn 2 inside slime');
        st2.phase = 'enemyDone'; endTurn(st2);
        assert.equal(victim.status, 'dead', 'Dissolved and dead after 3 turns');
        assert.equal(victim.corpse, 'destroyed', 'Dissolved corpse is destroyed (unrecoverable)');
    } finally {
        clearForcedDice();
    }
});

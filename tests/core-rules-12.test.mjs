// Batch 12 Core changes in a fight (CORE-RULES-2.md): summons roll at the cast level, Sermon (burst-allies) and Maiden
// Song (raise-fallen, regrow), once-a-fight, a hidden ambush, armor on every spell, lost / regrown limbs back to the
// sheet. Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../src/core/rules.js';
import { buildCombatant, assignIds } from '../src/engine/combatants.js';
import { createCombat } from '../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../src/engine/dice.js';
import { conditions } from '../src/engine/effects.js';
import { hooks } from '../src/engine/hooks.js';
import { bindFight } from '../src/engine/vars.js';
import { lostTraits, spentBack } from '../src/ui/heldBack.js';
import { CORE_RULES, CORE_EFFECTS } from '../src/core/core.js';
import { CORE_D100, normalizePack } from '../../RollDice/src/system/packs.js';
import { soldier } from './core-sim.mjs';

const plain = (name, macros = []) => ({ ...soldier(name), macros });
const ability = (ch, name, effects, row = {}) => ({ ...ch, macros: [...ch.macros, ...effects.map(([e, args = []]) => ({ name: e, args, from: name, row: 'ability' }))],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 80, ability: 'spell', attack: true, use: 'ranged', aim: 'self', range: 20, hits: 'auto', ...row }] });

function setup(list, o = {}) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds(list.map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack, ...o });
    if (!o.ambush) startPlayerTurn(st);
    bindFight(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const logOf = (st) => st.turnLog.join('\n');
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return logOf(st); };
const kill = (c, corpse = 'fresh') => { c.hp = -c.maxHp; c.status = 'dead'; c.corpse = corpse; };

test('a summon rolls at least the level its spell is cast at (Primal 80: the wolf\'s skills 80)', () => {
    const wolf = { ...plain('Wolf'), name: 'Wolf', combat: [{ group: 'Attack', kind: 'roll', name: 'Bite', target: 5, use: 'melee', reach: 1 },
        { group: 'Damage', kind: 'damage', name: 'Bite Damage', n: 1, sides: 4, add: 0, type: 'pierce', mult: 1 }] };
    hooks.summon = (name) => (name === 'Wolf' ? structuredClone(wolf) : null);
    try {
        const st = setup([[ability(plain('ash'), 'Summon Wolf', [['summon', ['Wolf']]], { target: 80 }), 'player', 0], [plain('bo'), 'enemy', 5]]);
        const log = act(st, { action: 'cast', target: 'ash', weapon: 'Summon Wolf' }, 5);
        const w = st.combatants.find(c => c.name === 'Wolf');
        assert.ok(w, log);
        assert.ok(w.weapons.filter(x => !x.ability).every(x => x.skill >= 80), `${JSON.stringify(w.weapons.map(x => [x.name, x.skill]))}\n${log}`);
    } finally { hooks.summon = null; }
});

test('Sermon (burst-allies 4; heal 3d6; once-a-fight): its side within 4 yards heals, the enemy does not; once a fight', () => {
    const st = setup([[ability(plain('ash'), 'Sermon', [['burst-allies', ['4']], ['heal', ['3d6']], ['once-a-fight']]), 'player', 0],
        [plain('cy'), 'player', 3], [plain('dy'), 'player', 8], [plain('bo'), 'enemy', 2]]);
    for (const id of ['ash', 'cy', 'dy', 'bo']) by(st, id).hp = 2;
    const log = act(st, { action: 'cast', target: 'ash', weapon: 'Sermon' }, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3);
    assert.ok(by(st, 'ash').hp > 2, log);
    assert.ok(by(st, 'cy').hp > 2, log);
    assert.equal(by(st, 'dy').hp, 2, `8 yards: out of it\n${log}`);
    assert.equal(by(st, 'bo').hp, 2, `the enemy: not healed\n${log}`);
    by(st, 'ash').hp = 2;
    const again = act(st, { action: 'cast', target: 'ash', weapon: 'Sermon' }, 3, 3, 3, 3, 3, 3);
    assert.equal(by(st, 'ash').hp, 2, `once a fight\n${again}`);
});

test('Maiden Song (raise-fallen 4; regrow): fallen allies in 4 yards live again with lost limbs back; a burned body, a far one and the enemy stay', () => {
    const st = setup([[ability(plain('ash'), 'Maiden Song', [['raise-fallen', ['4', '0.25']], ['regrow'], ['once-a-week']]), 'player', 0],
        [plain('cy'), 'player', 2], [plain('dy'), 'player', 3], [plain('ed'), 'player', 9], [plain('bo'), 'enemy', 2]]);
    kill(by(st, 'cy')); kill(by(st, 'dy'), 'burned'); kill(by(st, 'ed')); kill(by(st, 'bo'));
    by(st, 'cy').wounds = { 'left arm': { state: 'severed', missing: true, from: 'Missing Arm' } };
    const log = act(st, { action: 'cast', target: 'ash', weapon: 'Maiden Song' }, 3, 3, 3, 3);
    assert.equal(by(st, 'cy').status, 'ok', log);
    assert.ok(by(st, 'cy').hp > 0, log);
    assert.ok(!by(st, 'cy').wounds?.['left arm'], `the arm grows back\n${log}`);
    assert.deepEqual(by(st, 'cy').regrownTraits, ['Missing Arm']);
    assert.equal(by(st, 'dy').status, 'dead', `burned: can't be raised\n${log}`);
    assert.equal(by(st, 'ed').status, 'dead', `9 yards: out of it\n${log}`);
    assert.equal(by(st, 'bo').status, 'dead', `the enemy\n${log}`);
});

test('lost limbs go to the sheet as Missing Arm; regrown ones come off', () => {
    const calls = [];
    globalThis.window = globalThis;
    globalThis.NPCBookSheet = { applyChanges: (id, p) => { calls.push([id, p]); return { ok: true }; } };
    try {
        const c = { npcId: 'n1', wounds: { 'left arm': { state: 'severed' } }, lastingTraits: [{ trait: 'Missing Arm', loc: 'left arm' }, { trait: 'Missing Leg', loc: 'right leg' }], regrownTraits: ['Missing Leg'] };
        assert.deepEqual(lostTraits(c), ['Missing Arm']);
        spentBack({ combatants: [c] });
        assert.deepEqual(calls, [['n1', { traits: { add: ['Missing Arm'] } }], ['n1', { traits: { remove: ['Missing Leg'] } }]]);
    } finally { delete globalThis.NPCBookSheet; }
});

test('a hidden ambush: each ambusher rolls Stealth; made, it starts Hidden', () => {
    const sneak = { ...plain('ash'), rollables: [...plain('ash').rollables, { group: 'Skills & spells', name: 'Stealth', target: 90 }] };
    forceDice(5, 5);
    const st = setup([[sneak, 'player', 0], [plain('bo'), 'enemy', 5]], { ambush: 'player-hidden' });
    clearForcedDice();
    assert.ok(conditions(by(st, 'ash')).some(x => x.name === 'Hidden'), logOf(st));
    assert.ok(!conditions(by(st, 'bo')).some(x => x.name === 'Hidden'));
});

test('armor spoils a spell that is not rolled (a heal): heavy armor, 40%', () => {
    const t = CORE_RULES.hooks.find(x => x.name === 'Armor spoils the spell');
    assert.ok(t);
    assert.match(t.if, /\{NOROLL\} > 0/);
    assert.equal(t.effect.cancel, true);
    const st = setup([[ability(plain('ash'), 'Mend', [['heal', ['1d6']]]), 'player', 0], [plain('bo'), 'enemy', 5]]);
    by(st, 'ash').armor = [{ name: 'Plate', tags: ['heavy'] }];
    by(st, 'ash').hp = 2;
    const log = act(st, { action: 'cast', target: 'ash', weapon: 'Mend' }, 1, 3);
    assert.match(log, /armor spoils the spell/, log);
    assert.equal(by(st, 'ash').hp, 2, log);
});

test('Pin\'s one-at-a-time ends only the Pinned it put on others, and Assassin covers aimed shots (rule data)', () => {
    const pin = CORE_EFFECTS.find(e => e.name === 'pin').on.find(x => x.name === 'One pin at a time');
    assert.deepEqual(pin.effect, { endCondition: 'Pinned', endConditionOn: 'others' });
    const asn = CORE_EFFECTS.find(e => e.name === 'assassin');
    assert.ok(!JSON.stringify(asn).includes('AIMED'), 'no aimed-shot exception');
});

test('All Life Must End (burst-others 30; end-life; unsparing): friend and foe in 30 yards die and rise as zombies at 0.8 of the cast level; Controlled Chaos spares nobody; the caster and the dead are past it', () => {
    const zombie = { ...plain('Zombie'), name: 'Zombie', combat: [{ group: 'Attack', kind: 'roll', name: 'Claw', target: 10, use: 'melee', reach: 1 },
        { group: 'Damage', kind: 'damage', name: 'Claw Damage', n: 1, sides: 4, add: 0, type: 'cut', mult: 1 }] };
    hooks.summon = (name) => (name === 'Zombie' ? structuredClone(zombie) : null);
    try {
        const caster = ability(plain('ash', [{ name: 'spare-allies', args: ['spell'], from: 'Controlled Chaos', row: 'trait' }]), 'All Life Must End',
            [['burst-others', ['30']], ['end-life'], ['unsparing']], { target: 90, hits: 'roll', resist: 'Mind' });
        const st = setup([[caster, 'player', 0], [plain('cy'), 'player', 5], [plain('bo'), 'enemy', 20], [plain('dy'), 'enemy', 40], [plain('ed'), 'enemy', 3]]);
        by(st, 'ed').status = 'dead'; by(st, 'ed').corpse = 'fresh';
        // the caster's roll (5), then cy's and bo's Mind rolls (95: fail)
        const log = act(st, { action: 'cast', target: 'ash', weapon: 'All Life Must End' }, 5, 95, 95, 95, 95);
        assert.equal(by(st, 'ash').status, 'ok', log);
        assert.equal(by(st, 'cy').status, 'dead', `its own side too (Controlled Chaos does not spare it)\n${log}`);
        assert.equal(by(st, 'bo').status, 'dead', log);
        assert.equal(by(st, 'dy').status, 'ok', `40 yards: out of it\n${log}`);
        assert.equal(by(st, 'ed').risen, undefined, `the dead are past it\n${log}`);
        const risen = st.combatants.filter(c => c.raisedFrom);
        assert.deepEqual(risen.map(c => c.raisedFrom).sort(), ['bo', 'cy'], log);
        assert.ok(risen.every(c => c.side === 'player'), log);
        assert.ok(risen.every(c => c.weapons.filter(x => !x.ability).every(x => x.skill >= 72)), `0.8 × 90\n${log}`);
        // a Mind roll made by more than the spell's beats it
        const st2 = setup([[caster, 'player', 0], [plain('bo'), 'enemy', 5]]);
        // a bare success (89 vs 90: by 1) and a Mind roll made by more (1 vs 25)
        const log2 = act(st2, { action: 'cast', target: 'ash', weapon: 'All Life Must End' }, 89, 1, 1);
        assert.equal(by(st2, 'bo').status, 'ok', log2);
    } finally { hooks.summon = null; }
});

test('Raise Dead (animate-corpse) and Rotting Flesh raise at 0.8 of the cast level (rule data); Deathless is immune to Life ended', () => {
    assert.equal(CORE_EFFECTS.find(e => e.name === 'animate-corpse').animateSkills, 'floor({LEVEL} * 0.8)');
    assert.equal(CORE_EFFECTS.find(e => e.name === 'rotting-flesh').conditions[0].onExpire.skills, 'floor({LEVEL} * 0.8)');
    assert.ok(CORE_EFFECTS.find(e => e.name === 'deathless').immuneConditions.includes('Life ended'));
});

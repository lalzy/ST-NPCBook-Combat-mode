// Batch 6 Core changes in a fight: Silver-tongued is a bonus on Persuasion and Deception rolls, not on the skills.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant } from '../../src/engine/combatants.js';
import { condMod } from '../../src/engine/effects.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

test('Silver-tongued: +15 on Persuasion and Deception rolls only, the skills stay as they are', () => {
    const rules = normalizeRules({ ...CORE_RULES, macros: CORE_EFFECTS });
    const base = soldier('ash');
    const ch = { ...base, macros: [...(base.macros || []), { name: 'silver-tongue', args: [], from: 'Silver-tongued', row: 'trait' }] };
    const c = buildCombatant(ch, { id: 'ash', side: 'player', controller: 'user', pos: 0 }, rules, normalizePack(CORE_D100));
    assert.equal(condMod(c, 'skill', { skillName: 'Persuasion' }), 15);
    assert.equal(condMod(c, 'skill', { skillName: 'Deception' }), 15);
    assert.equal(condMod(c, 'skill', { skillName: 'Stealth' }), 0);
    assert.equal(condMod(c, 'skill'), 0, 'not on every roll');
});

test('Hydra: a head comes off once the hits on it add up to twice its Limb Health, not in one hit only', async () => {
    const { createCombat } = await import('../../src/engine/state.js');
    const { assignIds } = await import('../../src/engine/combatants.js');
    const { locationList, lifeLeft } = await import('../../src/engine/locations.js');
    const { locationWound } = await import('../../src/engine/wounds.js');
    const { formulaVars } = await import('../../src/core/formula.js');
    const rules = normalizeRules({ ...CORE_RULES, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const base = soldier('bo');
    const ch = { ...base, macros: [...(base.macros || []), { name: 'heads', args: ['3'], from: 'Many Heads', row: 'trait' }] };
    const entries = assignIds([{ name: 'bo', ch, side: 'enemy', controller: 'llm', pos: 0 }]);
    const st = createCombat({ title: 'Hydra', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    const bo = st.combatants[0];
    const head = locationList(st, bo).find(l => /^head/.test(l.name));
    const limb = formulaVars(bo).A_LIMBHEALTH;
    assert.ok(limb > 0);
    const hit = Math.ceil(limb * 0.75); // well short of 2× Limb Health on its own
    locationWound(st, bo, head, hit, { damage: { type: 'cut' } }, hit);
    assert.notEqual(bo.wounds[head.name].state, 'severed', 'one hit is not enough');
    locationWound(st, bo, head, hit, { damage: { type: 'cut' } }, hit);
    locationWound(st, bo, head, hit, { damage: { type: 'cut' } }, hit);
    assert.equal(bo.wounds[head.name].state, 'severed', 'the hits add up');
    assert.equal(lifeLeft(st, bo), 2);
});

// ── unseen attackers (Svein's ruling): no defense or reaction against one the target doesn't see ──
async function duel6(a, b) {
    const { createCombat } = await import('../../src/engine/state.js');
    const { assignIds } = await import('../../src/engine/combatants.js');
    const { startPlayerTurn } = await import('../../src/engine/turns.js');
    const { bindFight } = await import('../../src/engine/vars.js');
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const st = createCombat({ title: 'Duel', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st); bindFight(st);
    return st;
}
const withFx = (c, ...names) => ({ ...c, macros: [...(c.macros || []), ...names.map(n => ({ name: n, args: [], from: 'Trait', row: 'trait' }))] });
const keen = (name, perception) => { const c = soldier(name); return { ...c, rollables: [...c.rollables, { group: 'Skills & spells', name: 'Perception', target: perception }] }; };
async function swing(st, ...dice) {
    const { playerAction } = await import('../../src/engine/turns.js');
    const { forceDice, clearForcedDice } = await import('../setup-system.mjs');
    st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Sword Attack' }); clearForcedDice();
    return st.turnLog.join('\n');
}
const hide = (st, id, name) => st.combatants.find(c => c.id === id).conditions.push({ name, turns: 2 });

test('Hidden: a target that misses its Perception roll can\'t defend; one that makes it can', async () => {
    let st = await duel6(soldier('ash'), keen('bo', 30));
    hide(st, 'ash', 'Hidden');
    let log = await swing(st, 90, 10, 1, 1, 1, 1);
    assert.match(log, /bo looks for ash \(Hidden\).*doesn't see it/, log);
    assert.match(log, /bo doesn't see ash \(Hidden\): it can't defend or react/, log);
    assert.doesNotMatch(log, /(Parry|Dodge).*against/i, log);
    st = await duel6(soldier('ash'), keen('bo', 90));
    hide(st, 'ash', 'Hidden');
    log = await swing(st, 5, 10, 1, 1, 1, 1);
    assert.match(log, /bo looks for ash \(Hidden\).*spots it/, log);
    assert.doesNotMatch(log, /can't defend or react/, log);
});

test('Invisible: no defense unless the target sees the invisible (no roll to spot it)', async () => {
    let st = await duel6(soldier('ash'), keen('bo', 99));
    hide(st, 'ash', 'Invisible');
    let log = await swing(st, 10, 1, 1, 1, 1);
    assert.doesNotMatch(log, /looks for/, log);
    assert.match(log, /bo doesn't see ash \(Invisible\)/, log);
    st = await duel6(soldier('ash'), soldier('bo'));
    hide(st, 'ash', 'Invisible');
    hide(st, 'bo', 'Sees invisible');
    log = await swing(st, 10, 1, 1, 1, 1);
    assert.doesNotMatch(log, /doesn't see/, log);
});

test('Assassin: a sure hit on whoever doesn\'t see it, an ordinary roll on whoever spots it', async () => {
    let st = await duel6(withFx(soldier('ash'), 'assassin'), keen('bo', 30));
    hide(st, 'ash', 'Hidden');
    let log = await swing(st, 90, 99, 1, 1, 1, 1);
    assert.match(log, /strikes unseen|hits anyway/, log);
    st = await duel6(withFx(soldier('ash'), 'assassin'), keen('bo', 90));
    hide(st, 'ash', 'Hidden');
    log = await swing(st, 5, 99, 1, 1, 1, 1);
    assert.match(log, /spots it/, log);
    assert.doesNotMatch(log, /strikes unseen|hits anyway/, log);
});

// ── sustained effects: they end when the one keeping them up dies; others run their time ──
test('Sustain: a summon vanishes and a sustained zone ends when its user dies; a plain zone stays', async () => {
    const { addCombatant } = await import('../../src/engine/scenario.js');
    const { endSustained } = await import('../../src/engine/sustain.js');
    const { normalizeTrigger } = await import('../../src/engine/triggers.js');
    const st = await duel6(soldier('ash'), soldier('bo'));
    assert.equal(st.rules.sustain.ends, 'dead');
    const ash = st.combatants.find(c => c.id === 'ash');
    const summonFx = CORE_EFFECTS.find(e => e.name === 'summon');
    assert.equal(normalizeTrigger(summonFx.on[0]).effect.summon.sustain, true, 'the Core summon is sustained');
    const [wolf] = addCombatant(st, soldier('wolf'), { by: ash, side: 'player' });
    wolf.sustainedBy = 'ash';
    st.zones = [{ name: 'Fatherland', by: 'ash', center: 0, radius: 10, left: 6, damage: null, conditions: [] },
        { name: 'Kept fire', by: 'ash', center: 0, radius: 2, left: 6, damage: null, conditions: [], sustainedBy: 'ash' }];
    endSustained(st);
    assert.equal(wolf.status, 'ok', 'alive caster: it stays');
    ash.status = 'down'; endSustained(st);
    assert.equal(wolf.status, 'ok', 'down is not dead (sustain.ends "dead")');
    ash.status = 'dead'; endSustained(st);
    assert.equal(wolf.status, 'fled');
    assert.deepEqual(st.zones.map(z => z.name), ['Fatherland'], 'Fatherland is no sustained effect');
});

test('Sustain: the sustained effect marks an ability; rules.sustain.ends "down" ends it when its user is down', async () => {
    assert.equal(CORE_EFFECTS.find(e => e.name === 'sustained').sustain, true);
    const { endSustained } = await import('../../src/engine/sustain.js');
    const st = await duel6(soldier('ash'), soldier('bo'));
    st.rules.sustain = { ends: 'down' };
    const bo = st.combatants.find(c => c.id === 'bo');
    bo.conditions.push({ name: 'Slowed', turns: 3, sustainedBy: 'ash' });
    st.combatants.find(c => c.id === 'ash').status = 'down';
    endSustained(st);
    assert.ok(!bo.conditions.some(c => c.name === 'Slowed'));
});

test('Sustain: a sustained summon is tied to its summoner as it comes in', async () => {
    const { summon } = await import('../../src/engine/scenario.js');
    const { hooks } = await import('../../src/engine/hooks.js');
    const was = hooks.summon;
    hooks.summon = (name) => soldier(name);
    try {
        const st = await duel6(soldier('ash'), soldier('bo'));
        const ash = st.combatants.find(c => c.id === 'ash');
        const [kept] = summon(st, { name: 'wolf', sustain: true }, ash);
        const [free] = summon(st, { name: 'tree' }, ash);
        assert.equal(kept.sustainedBy, 'ash');
        assert.equal(free.sustainedBy, undefined);
    } finally { hooks.summon = was; }
});

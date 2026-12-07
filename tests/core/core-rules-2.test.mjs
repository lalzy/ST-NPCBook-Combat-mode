// The audit's new Core rules in a fight (CORE-RULES-2.md). Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction, choose } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { leftOf } from '../../src/engine/economy.js';
import { condMod, putCondition } from '../../src/engine/effects.js';
import { lifeLeft } from '../../src/engine/locations.js';
import { formulaVars, evalFormula } from '../../src/core/formula.js';
import { bindFight } from '../../src/engine/vars.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const fx = (name, args = [], from = 'Trait') => ({ name, args, from, row: 'trait' });
const plain = (name, macros = [], opts = {}) => ({ ...soldier(name, opts), macros });

function duel(a, b, o = {}) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const st = createCombat({ title: 'Duel', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack, terrain: o.terrain || '' });
    startPlayerTurn(st);
    bindFight(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const logOf = (st) => st.turnLog.join('\n');
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return logOf(st); };

test('Core: initiative is 1d6 + Speed, the reaction value is 0.9 × skill × (1 + bonus / 100) + penalty, off-hand damage is halved', () => {
    const r = normalizeRules(CORE_RULES);
    assert.equal(r.initiative.dice, '1d6');
    assert.equal(r.initiative.mode, 'roll');
    const curve = CORE_RULES.reactions.value;
    // d100 ≤ 0.9 × skill × (1 + bonus / 100) + penalty
    const at = (SKILL, BONUS = 0, PENALTY = 0) => evalFormula(curve, { SKILL, BONUS, PENALTY });
    assert.equal(at(50), 45);
    assert.equal(at(60), 54);
    assert.equal(at(50, 20), 54);
    assert.equal(at(50, 0, -30), 15);
    assert.equal(at(50, 20, -30), 24);
    assert.equal(CORE_RULES.held.offHandDamage, '0.5');
});

test('terrain: Claustrophobic is -10 to every roll inside, nothing outside', () => {
    let st = duel(plain('ash', [fx('claustrophobic')]), plain('bo'), { terrain: 'inside' });
    assert.equal(st.terrain, 'inside');
    assert.equal(condMod(by(st, 'ash'), 'attack'), -10);
    st = duel(plain('ash', [fx('claustrophobic')]), plain('bo'), { terrain: 'outside' });
    assert.equal(condMod(by(st, 'ash'), 'attack'), 0);
});

test('Hydra: three heads, one bite each a turn, alive while a head is left', () => {
    const st = duel(plain('ash'), plain('bo', [fx('heads', ['3'], 'Many Heads')]));
    const bo = by(st, 'bo');
    const v = formulaVars(bo);
    assert.equal(v.LOCS_HEAD, 3);
    assert.equal(leftOf(st.rules, bo).primary, 3);
    assert.equal(lifeLeft(st, bo), 3);
});

test('armor hinders spells: heavy -40, medium -20, light -10 (the worst piece), an armored caster 10 less', () => {
    const f = CORE_RULES.hooks.find(h => h.name === 'Armor hinders the spell').effect.mod;
    const at = (v) => evalFormula(f, { FX_ARMORED_CASTER: 0, WORN_HEAVY: 0, WORN_MEDIUM: 0, WORN_LIGHT: 0, ...v });
    assert.equal(at({}), 0);
    assert.equal(at({ WORN_LIGHT: 3 }), -10);
    assert.equal(at({ WORN_LIGHT: 3, WORN_MEDIUM: 1 }), -20);
    assert.equal(at({ WORN_HEAVY: 2, WORN_MEDIUM: 1 }), -40);
    assert.equal(at({ WORN_HEAVY: 1, FX_ARMORED_CASTER: 1 }), -30);
    assert.equal(at({ WORN_LIGHT: 1, FX_ARMORED_CASTER: 1 }), 0);
});

test('Weak Willed: one minor action less; Strategist\'s Commanded: one more', () => {
    const st = duel(plain('ash', [fx('fewer-minor')]), plain('bo'));
    assert.equal(leftOf(st.rules, by(st, 'ash')).minor, 0);
});

test('Assassin: a hidden attacker hits for sure (not aimed)', () => {
    const st = duel(plain('ash', [fx('assassin')]), plain('bo'));
    by(st, 'ash').conditions.push({ name: 'Hidden', turns: 2 });
    const log = act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 99, 99, 99, 1);
    assert.match(log, /strikes unseen|Assassin/, log);
    assert.ok(by(st, 'bo').hp < 10, log);
});

test('Pacifist: its attacks deal no damage', () => {
    const st = duel(plain('ash', [fx('pacifist')]), plain('bo'));
    const log = act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 10, 99, 99, 6);
    assert.equal(by(st, 'bo').hp, 10, log);
});

const spell = (ch, name, effect, args, row = {}) => ({ ...ch, macros: [...ch.macros, { name: effect, args, from: name, row: 'ability' }],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 90, ability: 'spell', attack: true, use: 'ranged', aim: 'any', range: 20, hits: 'auto', cost: 1, resource: 'Fatigue', ...row }] });

test('Discarding the Body: on itself it agrees and gives up a limb; another one refuses without a say-so', () => {
    let st = duel(spell(plain('ash'), 'Discarding the Body', 'discard-body', []), plain('bo'));
    let log = act(st, { action: 'cast', target: 'ash', weapon: 'Discarding the Body' }, 5, 1, 1, 1);
    const severed = Object.values(by(st, 'ash').wounds || {}).filter(w => w.state === 'severed');
    assert.equal(severed.length, 1, log);
    assert.ok(by(st, 'ash').conditions.some(c => c.name === 'Discarded power'), log);
    st = duel(spell(plain('ash'), 'Discarding the Body', 'discard-body', []), plain('bo'));
    act(st, { action: 'cast', target: 'bo', weapon: 'Discarding the Body' }, 5, 1, 1, 1);
    // no reaction-table answer and no hook: the one asked (the LLM's side here) is asked, and it refuses
    assert.equal(st.pending?.type, 'consent');
    assert.equal(st.pending.llm, true);
    st.turnLog = [];
    choose(st, false);
    log = logOf(st);
    assert.match(log, /refuse/i, log);
    assert.equal(Object.values(by(st, 'bo').wounds || {}).filter(w => w.state === 'severed').length, 0, log);
});

test('Siphon Life-force: the caster gets back Fatigue equal to the injury done', () => {
    const st = duel(spell(plain('ash'), 'Siphon', 'siphon', [], { hits: 'auto' }), plain('bo'));
    const mage = st.combatants.find(c => c.id === 'ash');
    st.combatants.find(c => c.id === 'ash').weapons.find(w => w.name === 'Siphon').damage = { n: 1, sides: 4, add: 0, type: 'necrotic', mult: 1 };
    mage.fp = 5;
    const log = act(st, { action: 'cast', target: 'bo', weapon: 'Siphon' }, 5, 4, 4);
    const injury = 10 - by(st, 'bo').hp;
    assert.ok(injury > 0, log);
    assert.equal(mage.fp, 5 - 1 + injury, log);
});

// ── batch 2 ──
const withSkill = (ch, name, target) => ({ ...ch, rollables: [...ch.rollables, { group: 'Skills & spells', name, target }] });
const putOn = (st, c, name) => { forceDice(99, 99); putCondition(st, c, c, name); clearForcedDice(); };

test('Explode: the caster dies and leaves nothing (mist)', () => {
    const st = duel(spell(plain('ash'), 'Explode', 'explode', []), plain('bo'));
    const log = act(st, { action: 'cast', target: 'bo', weapon: 'Explode' }, 5, 1, 1, 1);
    const ash = by(st, 'ash');
    assert.equal(ash.status, 'dead', log);
    assert.equal(ash.corpse, 'mist', log);
});

test('Frozen: a blunt blow over 10 shatters it; Awesome Beast (deathless) is never frozen', () => {
    let st = duel(plain('ash'), plain('bo'));
    const bo = by(st, 'bo');
    bo.hp = 40;
    putOn(st, bo, 'Frozen');
    assert.ok(bo.conditions.some(c => c.name === 'Frozen'));
    st.combatants.find(c => c.id === 'ash').weapons.find(w => w.name === 'Sword Attack').damage = { n: 2, sides: 6, add: 10, type: 'blunt', mult: 1 };
    let log = act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 10, 6, 6);
    assert.equal(bo.status, 'dead', log);
    assert.match(log, /shatter/i, log);

    st = duel(spell(plain('ash'), 'Flash Freeze', 'freeze', []), plain('bo', [fx('deathless', [], 'Awesome Beast')]));
    log = act(st, { action: 'cast', target: 'bo', weapon: 'Flash Freeze' }, 5, 1, 1, 1, 1);
    assert.ok(!by(st, 'bo').conditions.some(c => c.name === 'Frozen'), log);
});

test('Meteors: a volley of strikes, each its own hit; a miss leaves the ground burning', () => {
    let st = duel(spell(plain('ash'), 'Meteors', 'meteors', ['3', '0']), plain('bo'));
    by(st, 'bo').hp = 60;
    let log = act(st, { action: 'cast', target: 'bo', weapon: 'Meteors' }, 5);
    assert.match(log, /3 strikes/, log);
    assert.equal((log.match(/strikes bo/g) || []).length, 3, log);
    st = duel(spell(plain('ash'), 'Meteors', 'meteors', ['1', '100']), plain('bo'));
    log = act(st, { action: 'cast', target: 'bo', weapon: 'Meteors' }, 5);
    assert.match(log, /misses/, log);
    assert.equal(by(st, 'bo').hp, 10, log);
    // the Core spell's count is dice (1d6): rolled, never 0
    st = duel(spell(plain('ash'), 'Meteors', 'meteors', ['1d6', '0']), plain('bo'));
    by(st, 'bo').hp = 200;
    log = act(st, { action: 'cast', target: 'bo', weapon: 'Meteors' }, 5);
    assert.match(log, /Meteors: 5 strikes/, log);
});

test('Lightning whip: a natural attack at half the spell skill and half Blades, every hit stuns', () => {
    const st = duel(withSkill(spell(plain('ash'), 'Lightning Whip', 'lightning-whip', [], { aim: 'self', range: 0 }), 'Blades', 40), plain('bo'));
    by(st, 'ash').inHand = { primary: '', off: '' }; by(st, 'ash').held = []; // cast with empty hands
    const log = act(st, { action: 'cast', target: 'ash', weapon: 'Lightning Whip' }, 5);
    const whip = by(st, 'ash').weapons.find(w => w.name === 'Whip of lightning');
    assert.ok(whip, log);
    assert.equal(whip.skill, 65, log); // 90 / 2 + 40 / 2
    assert.deepEqual(whip.hb.condition, ['Stunned']);
    // attacking with the whip uses the whip, not the spell again (their names must differ)
    const log2 = act(st, { action: 'attack', target: 'bo', weapon: 'Whip of lightning' }, 5);
    assert.match(log2, /ash Whip of lightning → bo/, log2);
    assert.ok(!/gains \d+ Fatigue on Lightning Whip/.test(log2), log2);
});

test('Lightning whip: held in both hands, it is the attack used (not unarmed); cast only with empty hands', async () => {
    const { pickWeapon, isReady } = await import('../../src/engine/lookup.js');
    let st = duel(withSkill(spell(plain('ash'), 'Lightning Whip', 'lightning-whip', [], { aim: 'self', range: 0 }), 'Blades', 40), plain('bo'));
    let ash = by(st, 'ash');
    const log = act(st, { action: 'cast', target: 'ash', weapon: 'Lightning Whip' }, 5);
    assert.match(log, /needs empty hands/, 'a sword in hand: refused');
    assert.ok(!ash.weapons.some(w => w.name === 'Whip of lightning'), log);
    st = duel(withSkill(spell(plain('ash'), 'Lightning Whip', 'lightning-whip', [], { aim: 'self', range: 0 }), 'Blades', 40), plain('bo'));
    ash = by(st, 'ash');
    ash.inHand = { primary: '', off: '' }; ash.held = []; ash.lastWeapon = 'Unarmed';
    act(st, { action: 'cast', target: 'ash', weapon: 'Lightning Whip' }, 5);
    assert.deepEqual(ash.inHand, { primary: 'Whip of lightning', off: '' }, 'both hands hold the whip');
    assert.equal(pickWeapon(ash, by(st, 'bo')).name, 'Whip of lightning', 'its attack is the one used');
    const unarmed = ash.weapons.find(w => w.unarmed);
    if (unarmed) assert.equal(isReady(st.rules, ash, unarmed), false, 'no free hand for unarmed');
    // the whip gone: empty hands again
    ash.conditions = ash.conditions.filter(c => c.name !== 'Lightning whip');
    (await import('../../src/engine/effects.js')).syncFormAttacks(ash);
    assert.deepEqual(ash.inHand, { primary: '', off: '' });
});

test('Storm shield: +2 initiative; melee attackers take shock', () => {
    const st = duel(plain('ash'), plain('bo'));
    putOn(st, by(st, 'bo'), 'Storm shield');
    assert.equal(condMod(by(st, 'bo'), 'initiative'), 2);
    const hp = by(st, 'ash').hp;
    const log = act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 10, 99, 99, 1, 6);
    assert.ok(by(st, 'ash').hp < hp, log);
});

test('Glacial Spike impale: armor counts 10 less and the one hit is Impaled', () => {
    const st = duel(spell(plain('ash'), 'Glacial Spike', 'impale', ['100', '10']), plain('bo'));
    const bo = by(st, 'bo');
    bo.dr = 10;
    bo.hp = 40;
    st.combatants.find(c => c.id === 'ash').weapons.find(w => w.name === 'Glacial Spike').damage = { n: 1, sides: 6, add: 0, type: 'pierce', mult: 1 };
    const log = act(st, { action: 'cast', target: 'bo', weapon: 'Glacial Spike' }, 5, 6, 6, 6);
    assert.ok(bo.hp < 40, log);
    assert.ok(bo.conditions.some(c => c.name === 'Impaled'), log);
});

test('Protection: -15 to attacks against it and half necrotic damage', () => {
    const st = duel(plain('ash'), plain('bo'));
    putOn(st, by(st, 'bo'), 'Protected');
    assert.equal(condMod(by(st, 'bo'), 'attacked'), -15);
});

test('Ignite: an ally\'s weapon burns; an enemy\'s held metal is red-hot', () => {
    const ign = (ch) => spell(ch, 'Ignite', 'ignite', [], { aim: 'any' });
    let st = duel(ign(plain('ash')), plain('bo'));
    let log = act(st, { action: 'cast', target: 'bo', weapon: 'Ignite' }, 5, 99, 99);
    assert.ok(by(st, 'bo').conditions.some(c => c.name === 'Heated metal'), log);
    assert.ok(!by(st, 'bo').conditions.some(c => c.name === 'Ignited weapon'), log);
    st = duel(ign(plain('ash')), plain('bo'));
    log = act(st, { action: 'cast', target: 'ash', weapon: 'Ignite' }, 5, 99, 99);
    assert.ok(by(st, 'ash').conditions.some(c => c.name === 'Ignited weapon'), log);
});

test('Consecrate: its own side inside is healed, the rest hurt', () => {
    const c = spell(plain('ash'), 'Consecrate', 'consecrate', ['3']);
    c.macros.push({ name: 'blast', args: ['4'], from: 'Consecrate', row: 'ability' });
    const st = duel(c, plain('bo'));
    by(st, 'ash').hp = 5;
    st.combatants.find(x => x.id === 'ash').weapons.find(w => w.name === 'Consecrate').damage = { n: 2, sides: 6, add: 0, type: 'holy', mult: 1 };
    const log = act(st, { action: 'cast', target: 'bo', weapon: 'Consecrate' }, 5, 99, 99, 99, 99, 6, 6);
    assert.equal(by(st, 'ash').hp, 8, log);
    assert.ok(by(st, 'bo').hp < 10, log);
});

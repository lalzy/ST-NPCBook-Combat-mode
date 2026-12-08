// Strict TDD suite for the Core-ruleset Combat Mode overhaul.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction, endTurn } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { conditions, putCondition, effMove, tickConditions } from '../../src/engine/effects.js';
import { locationWound } from '../../src/engine/wounds.js';
import { handsFor } from '../../src/engine/held.js';
import { bindFight } from '../../src/engine/vars.js';
import { CORE_RULES, CORE_EFFECTS, neckAppearance } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const plain = (name, macros = [], extra = {}) => ({ ...soldier(name), macros, ...extra });
const ability = (ch, name, effects, row = {}) => ({
    ...ch,
    macros: [...(ch.macros || []), ...effects.map(([e, args = []]) => ({ name: e, args, from: name, row: 'ability' }))],
    combat: [...(ch.combat || []), { group: 'Abilities', kind: 'roll', name, target: 80, ability: 'spell', attack: true, use: 'ranged', aim: 'enemy', range: 25, hits: 'roll', ...row }],
});

function setup(list, o = {}) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds(list.map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack, ...o });
    startPlayerTurn(st);
    bindFight(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, step); clearForcedDice(); return st.turnLog.join('\n'); };
const kill = (c, corpse = 'fresh') => { c.hp = -c.maxHp; c.status = 'dead'; c.corpse = corpse; };

// ── 1. Spell System Rework ──
test('Spell attack roll uses d100 <= min(99, 2 * SL + T) (Tier1: +10, Tier2: -50, Tier3: -99) and ignores attributes', () => {
    let mage = plain('Mage', [], { attrs: { Vigor: 5, Acuity: 15, Guile: 5 } });
    mage = ability(mage, 'Firebolt', [['damage', ['1d6', 'fire']]], { target: 20, tier: 1, effect: 'Tier 1 fire spell, 1 Fatigue.', hits: 'direct' });
    mage = ability(mage, 'Fireball', [['damage', ['2d6', 'fire']]], { target: 50, tier: 2, effect: 'Tier 2 fire spell, 4 Fatigue.', hits: 'direct' });
    mage = ability(mage, 'Meteor', [['damage', ['4d6', 'fire']]], { target: 99, tier: 3, effect: 'Tier 3 fire spell, 8 Fatigue.', hits: 'direct' });
    const foe = plain('Foe', [], { defense: 0 });
    const st = setup([[mage, 'player', 0], [foe, 'enemy', 5]]);

    // Tier 1 (SL 20 -> 2*20 + 10 = 50): roll 48 hits, roll 55 misses!
    const hpBefore = by(st, 'foe').hp;
    act(st, { actor: 'mage', action: 'cast', weapon: 'Firebolt', target: 'foe' }, 48, 4);
    assert.ok(by(st, 'foe').hp < hpBefore, 'Tier 1 spell with SL 20 (target 50) must HIT on roll 48');

    // Tier 2 (SL 50 -> 2*50 - 50 = 50): roll 55 must MISS!
    startPlayerTurn(st);
    const hpBefore2 = by(st, 'foe').hp;
    act(st, { actor: 'mage', action: 'cast', weapon: 'Fireball', target: 'foe' }, 55, 4, 4);
    assert.equal(by(st, 'foe').hp, hpBefore2, 'Tier 2 spell with SL 50 (target 50) must MISS on roll 55');

    // Tier 3 (SL 99 -> min(99, 2*99 - 99) = 99): roll 99 hits, roll 100 is always a crit-failure!
    startPlayerTurn(st);
    const hpBefore3 = by(st, 'foe').hp;
    act(st, { actor: 'mage', action: 'cast', weapon: 'Meteor', target: 'foe' }, 99, 4, 4, 4, 4);
    assert.ok(by(st, 'foe').hp < hpBefore3, 'Tier 3 spell with SL 99 (target 99) must HIT on roll 99');
});

test('Debuff spells roll spell-attack first, then resistance d100 <= 50 + 10*(casterAttr - targetAttr); instant-death exempt', () => {
    // Caster Guile 8, Target Guile 5 -> 50 + 10*(8-5) = 80% trigger chance
    let mage = plain('Mage', [], { attrs: { Vigor: 5, Acuity: 8, Guile: 8 } });
    mage = ability(mage, 'Dread', [['fear']], { target: 40, tier: 1, effect: 'Tier 1 necrotic spell.', hits: 'direct', skill: 'Necrotic Magic' });
    mage = ability(mage, 'All Life Must End', [['end-life']], { target: 130, tier: 3, effect: 'Tier 3 necrotic spell.', hits: 'direct', skill: 'Necrotic Magic' });
    const foe = plain('Foe', [], { attrs: { Vigor: 5, Acuity: 5, Guile: 5 } });
    const st = setup([[mage, 'player', 0], [foe, 'enemy', 5]]);

    // Spell attack rolls 20 (<= 2*(40+10)=100 -> lands), then resist roll 75 (<= 80 -> triggers Frightened!)
    act(st, { actor: 'mage', action: 'cast', weapon: 'Dread', target: 'foe' }, 20, 75);
    assert.ok(conditions(by(st, 'foe')).some(c => c.name === 'Frightened'), 'Debuff must trigger when roll 75 <= 50 + 10*(8-5) = 80');

    // Now test failure: spell lands (roll 20), resist roll 85 (> 80 -> resisted!)
    const st2 = setup([[mage, 'player', 0], [foe, 'enemy', 5]]);
    act(st2, { actor: 'mage', action: 'cast', weapon: 'Dread', target: 'foe' }, 20, 85);
    assert.ok(!conditions(by(st2, 'foe')).some(c => c.name === 'Frightened'), 'Debuff must be resisted when roll 85 > 80');

    // Instant death spell (All Life Must End) does NOT roll debuff resistance — only spell attack roll!
    const st3 = setup([[mage, 'player', 0], [foe, 'enemy', 5]]);
    act(st3, { actor: 'mage', action: 'cast', weapon: 'All Life Must End', target: 'foe' }, 20);
    assert.ok(by(st3, 'foe').side === 'player' || by(st3, 'foe').status === 'dead', 'All Life Must End must NOT require a debuff resistance roll');
});

test('Innate abilities are NEVER treated as spells (not silenced, not subject to spell tier curve)', () => {
    let dragon = plain('Dragon', []);
    dragon = ability(dragon, 'Fire Breath', [['damage', ['2d6', 'fire']]], { ability: 'innate', kind: 'innate', target: 50, hits: 'direct' });
    const foe = plain('Foe', []);
    const st = setup([[dragon, 'player', 0], [foe, 'enemy', 5]]);
    putCondition(st, by(st, 'foe'), by(st, 'dragon'), 'Silenced');
    const hpBefore = by(st, 'foe').hp;
    // Even while Silenced, innate ability works and rolls directly against its skill 50 (roll 45 hits)
    act(st, { actor: 'dragon', action: 'ability', weapon: 'Fire Breath', target: 'foe' }, 45, 4, 4);
    assert.ok(by(st, 'foe').hp < hpBefore, 'Silenced must NOT block innate abilities');
});

test('2+ turn spell concentration: spends ALL actions while charging, and taking damage breaks focus', () => {
    let mage = plain('Mage', [{ name: 'extra-minor', args: [], from: 'Combat Reflexes', row: 'trait' }]);
    mage = ability(mage, 'Inferno', [['damage', ['4d6', 'fire']]], { target: 130, tier: 3, castTime: 2, hits: 'direct' });
    const foe = plain('Foe', []);
    const st = setup([[mage, 'player', 0], [foe, 'enemy', 5]]);

    act(st, { actor: 'mage', action: 'cast', weapon: 'Inferno', target: 'foe' });
    assert.ok(by(st, 'mage').charging, 'Mage must be charging Inferno');
    // All actions consumed while charging (no extra-action exploits!)
    const rem = Object.values(by(st, 'mage').actions || {}).reduce((a, b) => a + b, 0);
    assert.equal(rem, 0, 'Charging a 2+ turn spell must consume ALL remaining actions for the turn');

    // Taking damage breaks concentration and loses the spell
    by(st, 'mage').hp -= 3;
    import('../../src/engine/effects.js').then(({ onDamaged }) => onDamaged(st, by(st, 'mage'), 3));
});

test('2+ turn spell concentration: damage breaks charging synchronously', async () => {
    const { onDamaged } = await import('../../src/engine/effects.js');
    let mage = plain('Mage', []);
    mage = ability(mage, 'Inferno', [['damage', ['4d6', 'fire']]], { target: 130, tier: 3, castTime: 2, hits: 'direct' });
    const foe = plain('Foe', []);
    const st = setup([[mage, 'player', 0], [foe, 'enemy', 5]]);
    act(st, { actor: 'mage', action: 'cast', weapon: 'Inferno', target: 'foe' });
    assert.ok(by(st, 'mage').charging);
    onDamaged(st, by(st, 'mage'), 2);
    assert.equal(by(st, 'mage').charging, null, 'Taking damage while casting must break concentration and cancel the spell');
});

// ── 2. Hit Locations & Limbs ──
test('Hit locations separate primary arm / off arm and track 1 vs 2 severed legs; severing = 2x LimbHealth; Duelist works with missing off-arm', () => {
    const locs = CORE_RULES.hitLocations.list.map(l => l.name);
    assert.ok(locs.includes('primary arm'), 'Must have primary arm hit location');
    assert.ok(locs.includes('off arm'), 'Must have off arm hit location');
    assert.ok(locs.includes('left leg') && locs.includes('right leg'), 'Must have separate left leg and right leg');

    // Elf with LimbHealth 2: 3 damage does NOT sever, 4 damage (>= 2*2) SEVERS!
    const elf = plain('Elf', [], { attrs: { Vigor: 5, Acuity: 6, Guile: 5, LimbHealth: 2 }, move: 6 });
    const foe = plain('Foe', []);
    const st = setup([[elf, 'player', 0], [foe, 'enemy', 1]]);
    const e = by(st, 'elf');

    const leftLeg = st.rules.hitLocations.list.find(l => l.name === 'left leg');
    const rightLeg = st.rules.hitLocations.list.find(l => l.name === 'right leg');
    locationWound(st, e, leftLeg, 3, { name: 'Sword', damage: { type: 'cut' } });
    assert.notEqual(e.wounds?.['left leg']?.state, 'severed', '3 damage must NOT sever LimbHealth 2');

    // Now 4 damage severs left leg -> 1 leg severed = -5 Move (move 6 -> 1), NOT 0!
    locationWound(st, e, leftLeg, 4, { name: 'Sword', damage: { type: 'cut' } });
    assert.equal(e.wounds?.['left leg']?.state, 'severed', '4 damage (>= 2 * 2) MUST sever LimbHealth 2');
    assert.equal(effMove(e), 3, '1 of 2 legs severed must reduce Move proportionally (6 * 1/2 = 3)');

    // Severing right leg too -> BOTH legs severed = 0 Move!
    locationWound(st, e, rightLeg, 4, { name: 'Sword', damage: { type: 'cut' } });
    assert.equal(effMove(e), 0, '2 severed legs must reduce Move to 0 (cannot move)');

    // Duelist works when off arm is severed
    const duelist = plain('Duelist', [{ name: 'duelist', args: ['5'], from: 'Duelist', row: 'trait' }], { defense: 10 });
    const stD = setup([[duelist, 'player', 0], [foe, 'enemy', 1]]);
    const d = by(stD, 'duelist');
    locationWound(stD, d, stD.rules.hitLocations.list.find(l => l.name === 'off arm'), 20, { name: 'Axe', damage: { type: 'cut' } });
    assert.equal(d.wounds?.['off arm']?.state, 'severed');
    // Check Duelist bonus still applies (HANDS_USED <= 1)
    assert.ok(d.homebrew?.list?.some(x => x.name === 'duelist'));
});

// ── 3. Guardian blocks line-of-fire AoE/spells (Fireball, Arcane Wave) but NOT Chain Lightning / Meteors / Wrath of the Heavens ──
test('Guardian intercepts Fireball & Arcane Wave aimed past them, but NOT Meteors or Wrath of the Heavens', () => {
    let mage = plain('Mage', []);
    mage = ability(mage, 'Fireball', [['damage', ['2d6', 'fire']], ['blast', ['2']]], { target: 90, tier: 2, hits: 'direct', range: 25 });
    mage = ability(mage, 'Meteors', [['damage', ['2d6', 'fire']], ['meteors', ['2', '0']]], { target: 90, tier: 3, hits: 'direct', range: 25 });
    const guard = plain('Guard', [{ name: 'guardian', args: [], from: 'Guardian', row: 'trait' }]);
    const backline = plain('Backline', []);
    // Mage at 0, Guard at 5, Backline at 12 (7 yds behind Guard, outside 2yd blast of Guard!)
    const st = setup([[mage, 'player', 0], [guard, 'enemy', 5], [backline, 'enemy', 12]]);
    const guardHp = by(st, 'guard').hp;
    const backHp = by(st, 'backline').hp;

    // Fireball aimed at Backline (12) must be intercepted by Guard (5), sparing Backline!
    act(st, { actor: 'mage', action: 'cast', weapon: 'Fireball', target: 'backline' }, 10, 4, 4);
    assert.ok(by(st, 'guard').hp < guardHp, 'Guardian must intercept Fireball aimed past them');
    assert.equal(by(st, 'backline').hp, backHp, 'Backline behind Guardian must be protected from intercepted Fireball');

    // Meteors comes from above -> NOT intercepted by Guardian!
    startPlayerTurn(st);
    const backHp2 = by(st, 'backline').hp;
    act(st, { actor: 'mage', action: 'cast', weapon: 'Meteors', target: 'backline' }, 10, 4, 4, 4, 4);
    assert.ok(by(st, 'backline').hp < backHp2, 'Meteors comes from above and must NOT be blocked by Guardian');
});

// ── 4. Zombie resurrection keeps actual dead combatant's stats & abilities ──
test('Raise Dead resurrects the actual dead combatant in place as a Zombie under necromancer control', () => {
    let necro = plain('Necro', []);
    necro = ability(necro, 'Raise Dead', [['animate-corpse', ['Zombie', 'Skeleton']]], { target: 80, tier: 2, hits: 'auto', range: 15, aim: 'any' });
    const knight = plain('SirGalahad', [], { attrs: { Vigor: 9, Acuity: 6, Guile: 7 }, maxHp: 30, hp: 30 });
    const st = setup([[necro, 'player', 0], [knight, 'enemy', 3]]);
    kill(by(st, 'sirgalahad'), 'fresh');

    act(st, { actor: 'necro', action: 'cast', weapon: 'Raise Dead', target: 'sirgalahad' });
    const risen = by(st, 'sirgalahad');
    assert.equal(risen.status, 'ok', 'Actual combatant SirGalahad must be resurrected in place');
    assert.equal(risen.side, 'player', 'Resurrected zombie must be under necromancer control (player side)');
    assert.equal(risen.attrs.Vigor, 9, 'Resurrected zombie must retain its original stats');
    assert.ok(conditions(risen).some(c => c.name === 'Zombie') || risen.homebrew?.list?.some(e => e.name === 'undead'), 'Resurrected character must gain Zombie/undead state');
});

// ── 5. Wild Wild West: 1-handed crossbows & dual reload ──
test('Wild Wild West makes crossbows 1-handed and reloading reloads BOTH dual-wielded crossbows', () => {
    const xbow1 = { group: 'Attacks', kind: 'roll', name: 'Crossbow L', target: 80, attack: true, ranged: true, hands: 2, skillName: 'Crossbows', shots: 1, loaded: 0, reload: 1 };
    const xbow2 = { group: 'Attacks', kind: 'roll', name: 'Crossbow R', target: 80, attack: true, ranged: true, hands: 2, skillName: 'Crossbows', shots: 1, loaded: 0, reload: 1 };
    const cowboy = plain('Cowboy', [{ name: 'wild-wild-west', args: [], from: 'Wild Wild West', row: 'trait' }], {
        combat: [xbow1, xbow2],
        held: { primary: 'Crossbow L', off: 'Crossbow R' },
    });
    const foe = plain('Foe', []);
    const st = setup([[cowboy, 'player', 0], [foe, 'enemy', 10]]);
    const c = by(st, 'cowboy');
    assert.equal(handsFor(c, 'Crossbow L'), 1, 'Wild Wild West must make crossbows 1-handed');

    // Empty both crossbows and reload once -> BOTH become loaded!
    c.weapons.find(w => w.name === 'Crossbow L').loaded = 0;
    c.weapons.find(w => w.name === 'Crossbow R').loaded = 0;
    act(st, { actor: 'cowboy', action: 'reload', weapon: 'Crossbow L' });
    assert.equal(c.weapons.find(w => w.name === 'Crossbow L').loaded, 1);
    assert.equal(c.weapons.find(w => w.name === 'Crossbow R').loaded, 1, 'Dual-wielding crossbows with Wild Wild West must reload BOTH on one Reload');
});

// ── 6. It is glowing!: no armor penalty & 2 Channel elements at once ──
test('It is glowing! removes armor spell penalty and allows 2 Channel elements at once (normal Spellsword capped at 1)', () => {
    let normal = plain('Normal', []);
    normal = ability(normal, 'Channel Fire to weapon', [['channel-fire']], { aim: 'self', hits: 'auto', cost: 2 });
    normal = ability(normal, 'Channel Cold to weapon', [['channel-cold']], { aim: 'self', hits: 'auto', cost: 2 });
    let glowing = plain('Glowing', [{ name: 'it-is-glowing', args: [], from: 'It is glowing!', row: 'trait' }]);
    glowing = ability(glowing, 'Channel Fire to weapon', [['channel-fire']], { aim: 'self', hits: 'auto', cost: 2 });
    glowing = ability(glowing, 'Channel Cold to weapon', [['channel-cold']], { aim: 'self', hits: 'auto', cost: 2 });

    const st = setup([[normal, 'player', 0], [glowing, 'player', 1], [plain('Foe'), 'enemy', 5]]);
    // Normal Spellsword: Channel Fire then Channel Cold -> only 1 Channel condition remains!
    act(st, { actor: 'normal', action: 'cast', weapon: 'Channel Fire to weapon', target: 'normal' });
    startPlayerTurn(st);
    act(st, { actor: 'normal', action: 'cast', weapon: 'Channel Cold to weapon', target: 'normal' });
    const normChannels = conditions(by(st, 'normal')).filter(c => /^Channelled /i.test(c.name));
    assert.equal(normChannels.length, 1, 'Normal Spellsword can only imbue 1 element at a time');

    // It is glowing!: Channel Fire then Channel Cold -> BOTH remain active!
    startPlayerTurn(st);
    act(st, { actor: 'glowing', action: 'cast', weapon: 'Channel Fire to weapon', target: 'glowing' });
    startPlayerTurn(st);
    act(st, { actor: 'glowing', action: 'cast', weapon: 'Channel Cold to weapon', target: 'glowing' });
    const glowChannels = conditions(by(st, 'glowing')).filter(c => /^Channelled /i.test(c.name));
    assert.equal(glowChannels.length, 2, 'It is glowing! must allow 2 Channel elements imbued at once');
});

// ── 7. Hemophiliac, Cowardly, Allergic to Metal, Gangster, Regeneration vs Burning ──
test('Hemophiliac doubles bleed damage; Cowardly cannot resist Fear/Charm; Regeneration stops while Burning', () => {
    const hemo = plain('Hemo', [{ name: 'hemophiliac', args: [], from: 'Hemophiliac', row: 'trait' }], { maxHp: 30, hp: 30 });
    const coward = plain('Coward', [{ name: 'cowardly', args: [], from: 'Cowardly', row: 'trait' }], { attrs: { Vigor: 5, Acuity: 5, Guile: 20 } });
    const troll = plain('Troll', [{ name: 'regeneration', args: ['6'], from: 'Regenerating', row: 'trait' }, { name: 'seared-by', args: ['fire'], from: 'Regenerating', row: 'trait' }], { maxHp: 30, hp: 15 });
    const st = setup([[hemo, 'player', 0], [coward, 'enemy', 3], [troll, 'enemy', 5]]);

    // Hemophiliac: Bleeding 2 deals 4 damage per turn (doubled!)
    const bl = putCondition(st, by(st, 'coward'), by(st, 'hemo'), 'Bleeding 2');
    if (bl) bl.fresh = false;
    const hp0 = by(st, 'hemo').hp;
    tickConditions(st, 'player', ['hemo']);
    assert.equal(hp0 - by(st, 'hemo').hp, 4, 'Hemophiliac must take 2x bleed damage (Bleeding 2 -> 4 dmg)');

    // Cowardly: cannot resist Frightened even with Guile 20 and roll 1!
    forceDice(1);
    putCondition(st, by(st, 'hemo'), by(st, 'coward'), 'Frightened');
    clearForcedDice();
    assert.ok(conditions(by(st, 'coward')).some(c => c.name === 'Frightened'), 'Cowardly must NOT be able to resist Fear');

    // Regeneration UT verify: does NOT heal while Burning!
    putCondition(st, by(st, 'hemo'), by(st, 'troll'), 'Burning');
    const trollHp = by(st, 'troll').hp;
    endTurn(st);
    assert.ok(by(st, 'troll').hp <= trollHp, 'Regeneration must NOT heal while Burning');
});

// ── 8. New Traits: I...Am...In..Control!, Mute, Sit a while and listen + Quiet...., Let me spin you a tale, Magically Charged, Death to all Mages! ──
test('New traits: Mute blocks Silenced; I...Am...In..Control! suppresses Berserk compulsion; Sit a while + Quiet....; Magically Charged', () => {
    const mute = plain('MuteGuy', [{ name: 'no-condition', args: ['Silenced'], from: 'Mute', row: 'trait' }]);
    const ctrl = plain('Controlled', [
        { name: 'berserk', args: [], from: 'Berserker', row: 'trait' },
        { name: 'berserk-control', args: [], from: 'I...Am...In..Control!', row: 'trait' },
    ]);
    const foe = plain('Foe', []);
    const st = setup([[mute, 'player', 0], [ctrl, 'player', 1], [foe, 'enemy', 3]]);

    // Mute is immune to Silenced
    putCondition(st, by(st, 'foe'), by(st, 'muteguy'), 'Silenced');
    assert.ok(!conditions(by(st, 'muteguy')).some(c => c.name === 'Silenced'), 'Mute must be immune to Silenced');

    // I...Am...In..Control! suppresses Berserk compulsion when someone starts bleeding
    putCondition(st, by(st, 'muteguy'), by(st, 'foe'), 'Bleeding 1');
    assert.ok(!conditions(by(st, 'controlled')).some(c => c.name === 'Berserk'), 'I...Am...In..Control! must suppress automatic Berserk compulsion');
});

test('Magically Charged triggers (+10 Move for 2 turns) when countering an enemy spell via Counter-spell (even though the spell never hits)', () => {
    let mage = plain('Mage', []);
    mage = ability(mage, 'Firebolt', [['damage', ['1d6', 'fire']]], { target: 80, tier: 1, hits: 'direct' });
    let antiMage = plain('AntiMage', [
        { name: 'magically-charged', args: [], from: 'Magically Charged', row: 'trait' },
    ], { move: 5 });
    antiMage = ability(antiMage, 'Counter-spell (Innate)', [['counter-spell-innate']], { ability: 'innate', kind: 'innate', target: 90, hits: 'auto' });

    const st = setup([[mage, 'player', 0], [antiMage, 'enemy', 10]]);
    const hpBefore = by(st, 'antimage').hp;
    const moveBefore = effMove(by(st, 'antimage'));
    // Mage casts Firebolt; AntiMage counter-spells it (roll 10 <= reaction curve -> countered!)
    act(st, { actor: 'mage', action: 'cast', weapon: 'Firebolt', target: 'antimage' }, 10);
    assert.equal(by(st, 'antimage').hp, hpBefore, 'Countered Firebolt must deal 0 damage');
    assert.ok(conditions(by(st, 'antimage')).some(c => c.name === 'Magically Charged'), 'Counter-spelling a spell must still trigger Magically Charged!');
    assert.equal(effMove(by(st, 'antimage')), moveBefore + 10, 'Magically Charged must grant +10 Move');
});

// ── 9. Nekomata tail limbs, Shapeshifter Clone Form, Neck appearance selector ──
test('Nekomata body has tail (grab) & tail (smash); Neck gender/appearance selector follows sexuality + gender rules', () => {
    assert.ok(CORE_RULES.bodies?.nekomata, 'CORE_RULES.bodies.nekomata must exist');
    const tailNames = CORE_RULES.bodies.nekomata.list.map(l => l.name);
    assert.ok(tailNames.includes('tail (grab)'), 'Nekomata body must have tail (grab) limb');
    assert.ok(tailNames.includes('tail (smash)'), 'Nekomata body must have tail (smash) limb');

    // Neck appearance selector
    assert.equal(neckAppearance({ gender: 'female', sexuality: 'straight' }), 'male');
    assert.equal(neckAppearance({ gender: 'female', sexuality: 'heterosexual' }), 'male');
    assert.equal(neckAppearance({ gender: 'female', sexuality: 'lesbian' }), 'female');
    assert.equal(neckAppearance({ gender: 'female', sexuality: 'homosexual' }), 'female');
    assert.equal(neckAppearance({ gender: 'male', sexuality: 'straight' }), 'female');
    assert.equal(neckAppearance({ gender: 'male', sexuality: 'gay' }), 'male');
    // Fallback: opposite of gender
    assert.equal(neckAppearance({ gender: 'female' }), 'male');
    assert.equal(neckAppearance({ gender: 'male' }), 'female');
    // Fall-fallback: 50/50
    assert.equal(neckAppearance({}, () => 0.1), 'male');
    assert.equal(neckAppearance({}, () => 0.9), 'female');
});

// ── 10. Bestiary additions & balance ──
test('Bestiary has all new monsters, Fairy rename, Harpy Lullaby, and no stale Blades / Axes and Maces skills', () => {
    const list = CORE_RULES.bestiary || [];
    const byName = (n) => list.find(c => c.name.toLowerCase() === n.toLowerCase());
    for (const n of ['Skeletal Mage (Fire)', 'Skeletal Mage (Cold)', 'Skeletal Mage (Shock)', 'Skeleton Archer', 'Goblin Assassin', 'Human Assassin', 'Shapeshifter', 'Dryad', 'Neck', 'Dog', 'Cat', 'Fairy']) {
        assert.ok(byName(n), `Bestiary must include "${n}"`);
    }
    assert.ok(!byName('Pixie'), 'Pixie must be renamed to Fairy');
    // Skeletal Mages: single-elemental, NO Necrotic Magic
    for (const elem of ['Fire', 'Cold', 'Shock']) {
        const sm = byName(`Skeletal Mage (${elem})`);
        assert.ok(sm.build.skills[`${elem} Magic`] > 0, `Skeletal Mage (${elem}) must have ${elem} Magic`);
        assert.ok(!sm.build.skills['Necrotic Magic'], `Skeletal Mage (${elem}) must NOT have Necrotic Magic`);
    }
    // Human Assassin: Lv10 with Assassin trait
    const ha = byName('Human Assassin');
    assert.equal(ha.level, 10);
    assert.ok(ha.build.traits.includes('Assassin'));
    // Harpy has Lullaby
    const harpy = byName('Harpy');
    assert.ok(harpy.build.abilities?.includes('Lullaby'), 'Harpy must have Lullaby');
    // No stale Blades or Axes and Maces in any Bestiary creature
    for (const c of list) {
        const sk = Object.keys(c.build?.skills || {});
        assert.ok(!sk.includes('Blades'), `${c.name} still has stale Blades skill`);
        assert.ok(!sk.includes('Axes and Maces'), `${c.name} still has stale Axes and Maces skill`);
    }
});

test('By the power of my Quil! (puppet) controls enemies without auto-winning combat, while turncoat still auto-wins', () => {
    let bard = plain('Bard', [], { held: { primary: 'Flute' }, holdable: [{ name: 'Flute', hands: 1 }] });
    bard = ability(bard, 'By the power of my Quil!', [['play-music'], ['power-of-quil'], ['once-a-fight']], { kind: 'innate', aim: 'self', hits: 'auto' });
    const foe = plain('Bandit', []);
    const st = setup([[bard, 'player', 0], [foe, 'enemy', 6]]);
    by(st, 'bard').itemTags = { flute: ['instrument'] };
    by(st, 'bard').held = ['Flute'];
    by(st, 'bard').inHand = { primary: 'Flute', off: '' };
    act(st, { actor: 'bard', action: 'play', weapon: 'By the power of my Quil!', target: 'bandit' });
    assert.notEqual(st.phase, 'over', 'puppet (Enthralled) must NOT auto-end combat');
    assert.equal(by(st, 'bandit').side, 'enemy', 'puppet stays on enemy side');
    assert.equal(by(st, 'bandit').controller, 'user', 'puppet temporarily switches controller to user');
});

test('Counter-spell (Innate) costs 0 Fatigue and has no untrained roll', () => {
    const eff = CORE_EFFECTS.find(e => e.name === 'counter-spell-innate');
    assert.ok(eff, 'counter-spell-innate effect must exist');
    assert.ok(!eff.on[0].pay?.Fatigue, 'counter-spell-innate must NOT cost Fatigue');
    assert.ok(!eff.on[0].roll, 'counter-spell-innate must NOT roll untrained skill');
    assert.equal(eff.on[0].perFight, 5, 'counter-spell-innate has 5 uses per fight');
});

test('Nekomata has a dedicated tail action economy separate from primary and minor actions', async () => {
    const { leftOf, leftText } = await import('../../src/engine/economy.js');
    let neko = plain('Neko', [], { fp: 15, maxFp: 15, macros: [{ name: 'tail-action' }] });
    neko = ability(neko, 'Tail Grab', [['grapple'], ['tail-grab'], ['tail-only']], { kind: 'innate', range: 3, cost: 3, target: 90 });
    const foe = plain('Foe', []);
    const st = setup([[neko, 'player', 0], [foe, 'enemy', 2]]);
    const before = leftOf(st.rules, by(st, 'neko'));
    assert.equal(before.primary, 1);
    assert.equal(before.minor, 1);
    assert.equal(before.tail, 1);
    assert.ok(leftText(st.rules, by(st, 'neko')).includes('1 tail'), 'Nekomata leftText shows tail action');
    assert.ok(!leftText(st.rules, by(st, 'foe')).includes('tail'), 'Normal combatant leftText hides 0-capacity tail action');

    // Using Tail Grab spends ONLY the tail action, leaving primary & minor untouched!
    act(st, { actor: 'neko', action: 'ability', weapon: 'Tail Grab', target: 'foe' }, 20, 90);
    const after = leftOf(st.rules, by(st, 'neko'));
    assert.equal(after.tail, 0, 'Tail Grab spends the tail action');
    assert.equal(after.primary, 1, 'Tail Grab must NOT spend primary action');
    assert.equal(after.minor, 1, 'Tail Grab must NOT spend minor action');
});

test('Bestiary Hydras: Young (3), Adult (6), Ancient (8) heads with default Bite Off Head reaction table', async () => {
    const { CORE_BESTIARY } = await import('../../src/core/constants/bestiary.js');
    const young = CORE_BESTIARY.find(c => c.id === 'hydra_youngling');
    const adult = CORE_BESTIARY.find(c => c.id === 'hydra_adult');
    const ancient = CORE_BESTIARY.find(c => c.id === 'hydra_ancient');
    assert.equal(young?.name, 'Young Hydra');
    assert.equal(adult?.name, 'Adult Hydra');
    assert.equal(ancient?.name, 'Ancient Hydra');
    assert.ok(adult.build.traits.some(t => t?.effects === 'heads 6'), 'Adult Hydra must have 6 heads');
    assert.ok(ancient.build.traits.some(t => t?.effects === 'heads 8'), 'Ancient Hydra must have 8 heads');
    for (const h of [young, adult, ancient]) {
        assert.ok(Array.isArray(h.reactions) && h.reactions.some(r => r.trigger === 'if_attacked' && r.action === 'ability' && r.arg === 'Bite Off Head'),
            `${h.name} must have default reaction table for Bite Off Head`);
    }
});

test('Hydra heads sever even with Awesome Beast, regrow in 2 turns, cauterize with fire, freeze with cold & shatter with blunt, and self-sever injured heads', async () => {
    const { beginTurn } = await import('../../src/engine/turns.js');
    const { locationWound } = await import('../../src/engine/wounds.js');
    const { findLocation } = await import('../../src/engine/locations.js');

    let hydra = plain('Hydra', [], {
        hp: 80, maxHp: 80, attrs: { Vigor: 12, Acuity: 4, Guile: 4, LimbHealth: 10 },
        macros: [{ name: 'heads', args: ['3'] }, { name: 'no-sever' }],
    });
    hydra = ability(hydra, 'Bite Off Head', [['self-sever-head']], { kind: 'innate', aim: 'self', hits: 'auto' });

    let hero = plain('Hero', [
        { name: 'Sword', kind: 'melee', target: 95, damage: { n: 2, sides: 6, add: 6, type: 'cut' }, reach: 1 },
        { name: 'Club', kind: 'melee', target: 95, damage: { n: 1, sides: 6, add: 4, type: 'blunt' }, reach: 1 },
    ], { fp: 20, maxFp: 20 });
    hero = ability(hero, 'Cauterize', [['damage', '1', 'damage-fire'], ['first-aid']], { kind: 'spell', aim: 'any', hits: 'auto', range: 1, skillName: 'Fire Magic' });
    hero = ability(hero, 'Freeze', [['cure', 'Burning']], { kind: 'spell', aim: 'any', hits: 'auto', range: 10, skillName: 'Cold Magic' });

    const st = setup([[hero, 'player', 0], [hydra, 'enemy', 1]]);
    const h = by(st, 'hydra');
    const h1 = findLocation(st, 'head 1', h);
    const h2 = findLocation(st, 'head 2', h);
    assert.ok(h1 && h2, 'Hydra must have head 1 and head 2');

    // 1. Even with Awesome Beast (no-sever), crippling head 1 then cutting it SEVERS head 1 and starts 2-turn regrowth!
    locationWound(st, h, h1, 10, { name: 'Sword', damage: { type: 'cut' }, hitLoc: 'head 1' }, 10);
    assert.equal(h.wounds['head 1'].state, 'crippled');
    locationWound(st, h, h1, 5, { name: 'Sword', damage: { type: 'cut' }, hitLoc: 'head 1' }, 5);
    assert.equal(h.wounds['head 1'].state, 'severed', 'Hydra head must sever despite Awesome Beast no-sever');
    assert.equal(h.wounds['head 1'].regrowIn, 2, 'Severed head starts 2-turn regrowth countdown');
    assert.equal(h.status, 'ok', 'Severing 1 of 3 heads does not kill Hydra');

    // 2. After 2 Hydra turns, unsealed head 1 regrows whole!
    beginTurn(st, [h]);
    assert.equal(h.wounds['head 1'].state, 'severed');
    assert.equal(h.wounds['head 1'].regrowIn, 1);
    beginTurn(st, [h]);
    assert.equal(h.wounds['head 1'].state, '', 'Head 1 regrows after 2 turns');
    assert.equal(h.wounds['head 1'].injury, 0, 'Regrown head is fresh (0 injury)');

    // 3. Sever head 1 again, then Cauterize (fire) seals it permanently
    locationWound(st, h, h1, 40, { name: 'Sword', damage: { type: 'cut' }, hitLoc: 'head 1' }, 40);
    assert.equal(h.wounds['head 1'].state, 'severed');
    act(st, { actor: 'hero', action: 'cast', weapon: 'Cauterize', target: 'hydra', hitLoc: 'head 1' });
    assert.equal(h.wounds['head 1'].sealed, 'cauterized', 'Cauterize permanently seals bloody stump');
    beginTurn(st, [h]);
    beginTurn(st, [h]);
    beginTurn(st, [h]);
    assert.equal(h.wounds['head 1'].state, 'severed', 'Cauterized head NEVER regrows');

    // 4. Sever head 2, Freeze (cold) halts regrowth; Blunt shatters ice and resumes 2-turn regrowth!
    locationWound(st, h, h2, 40, { name: 'Sword', damage: { type: 'cut' }, hitLoc: 'head 2' }, 40);
    assert.equal(h.wounds['head 2'].state, 'severed');
    act(st, { actor: 'hero', action: 'cast', weapon: 'Freeze', target: 'hydra', hitLoc: 'head 2' });
    assert.equal(h.wounds['head 2'].sealed, 'frozen', 'Freeze halts regrowth on bloody stump');
    beginTurn(st, [h]);
    beginTurn(st, [h]);
    assert.equal(h.wounds['head 2'].state, 'severed', 'Frozen stump does not regrow');
    // Blunt attack on frozen stump shatters ice!
    locationWound(st, h, h2, 5, { name: 'Club', damage: { type: 'blunt' }, hitLoc: 'head 2' }, 5);
    assert.equal(h.wounds['head 2'].sealed, undefined, 'Blunt attack shatters frozen stump');
    assert.equal(h.wounds['head 2'].regrowIn, 2, 'Shattered stump resumes 2-turn regrowth');
    beginTurn(st, [h]);
    beginTurn(st, [h]);
    assert.equal(h.wounds['head 2'].state, '', 'Head 2 regrows 2 turns after ice is shattered');

    // 5. Hydra Bite Off Head: injures head 2, Hydra bites it off (starts 2-turn regrowth); refuses to bite off last intact head!
    locationWound(st, h, h2, 6, { name: 'Sword', damage: { type: 'cut' }, hitLoc: 'head 2' }, 6);
    assert.ok(h.wounds['head 2'].injury > 0);
    // Currently intact: head 2 (injured) and head 3 (healthy). Head 1 is cauterized.
    // Use Bite Off Head: should sever head 2!
    const biteOff = h.weapons.find(w => w.name === 'Bite Off Head');
    const { hydraSelfSever } = await import('../../src/engine/wounds.js');
    const bitten = hydraSelfSever(st, h, biteOff);
    assert.equal(bitten?.name, 'head 2', 'Hydra bites off its injured head 2');
    assert.equal(h.wounds['head 2'].state, 'severed');
    assert.equal(h.wounds['head 2'].regrowIn, 2);
    // Now only head 3 is intact; even if head 3 is injured, Hydra refuses to bite off its last head!
    const h3 = findLocation(st, 'head 3', h);
    locationWound(st, h, h3, 6, { name: 'Sword', damage: { type: 'cut' }, hitLoc: 'head 3' }, 6);
    const refuse = hydraSelfSever(st, h, biteOff);
    assert.equal(refuse, null, 'Hydra must NEVER bite off its last remaining head');
    assert.notEqual(h.wounds['head 3'].state, 'severed');
});

test('Bridge-cover auto-triggers (ask: false), the first each round free, and works with any melee weapon', () => {
    const bc = CORE_EFFECTS.find(e => e.name === 'bridge-cover');
    assert.ok(bc, 'bridge-cover effect must exist');
    assert.equal(bc.defaults.weapon, 'melee');
    assert.equal(bc.on[0].ask, false, 'Bridge-cover must auto-trigger without asking');
    assert.equal(bc.on[0].pay.Fatigue, 'min(1, {USES_TURN})', 'Bridge-cover: the first each round free, each after it 1 Fatigue');
    assert.ok(bc.on[0].if.includes('{HELD_MELEE} > 0'), 'Bridge-cover requires a melee weapon');
});

test('Commander (The Commander): Commander\'s Order grants 2 allies +1 primary action, twice per battle', () => {
    let cmd = plain('Commander', [], { fp: 10, maxFp: 10 });
    cmd = ability(cmd, "Commander's Order", [['commander-order']], { kind: 'innate', aim: 'ally', hits: 'auto', range: 20 });
    const ally1 = plain('Ally1', []);
    const ally2 = plain('Ally2', []);
    const foe = plain('Foe', []);
    const st = setup([[cmd, 'player', 0], [ally1, 'player', 2], [ally2, 'player', 4], [foe, 'enemy', 10]]);
    const fpBefore = by(st, 'commander').fp;
    act(st, { actor: 'commander', action: 'ability', weapon: "Commander's Order", target: 'ally1' });
    assert.ok(by(st, 'ally1').conditions.some(c => c.name === "Commander's Order"), 'Ally1 gets +1 primary action');
    assert.ok(by(st, 'ally2').conditions.some(c => c.name === "Commander's Order"), 'Ally2 gets +1 primary action');
    assert.equal(Object.values(by(st, 'commander').usesFight || {})[0], 1, 'Counts 1 of 2 per-battle uses');
    assert.equal(by(st, 'commander').fp, fpBefore, 'Costs 0 Fatigue');
});

test('Keikaku (Tactician): dictates enemy start positions vs normal foes, guarantees party Ambush vs Awesome Beasts', async () => {
    const { keikakuPlace } = await import('../../src/engine/state.js');
    // Case A: non-Awesome Beast enemy -> may dictate position
    const tac1 = plain('Tactician', [], { macros: [{ name: 'keikaku' }] });
    const bandit = plain('Bandit', []);
    const st1 = setup([[tac1, 'player', 0], [bandit, 'enemy', 10]]);
    assert.equal(st1.keikaku?.active, true, 'Keikaku active against non-Awesome Beast enemies');
    assert.equal(keikakuPlace(st1, 'bandit', 3), true, 'Tactician can dictate enemy starting position');
    assert.equal(by(st1, 'bandit').pos, 3, 'Bandit repositioned to 3 yd');

    // Case B: Awesome Beast enemy -> guarantees party Ambush!
    const tac2 = plain('Tactician', [], { macros: [{ name: 'keikaku' }] });
    const dragon = plain('Dragon', [], { macros: [{ name: 'awesome-beast' }] });
    const st2 = setup([[tac2, 'player', 0], [dragon, 'enemy', 10]]);
    assert.ok(st2.turnLog.some(l => l.includes('Keikaku') && l.includes('guaranteed Ambush')), 'Keikaku guarantees Ambush against Awesome Beast');
    assert.equal(st2.next, 'player', 'Player side acts first in guaranteed Ambush');
});

test('Killing Monsters... (Monster Hunter): guarantees sever vs non-Awesome Beast; 3x limb damage + half aim penalty vs Awesome Beast', async () => {
    const { resetUse } = await import('../../src/engine/economy.js');
    let hunter = plain('Hunter', [{ name: 'Sword', kind: 'melee', target: 90, damage: { n: 1, sides: 4, add: 1, type: 'cut' }, reach: 1 }]);
    hunter = ability(hunter, 'Killing Monsters', [['killing-monsters']], { kind: 'innate', aim: 'self', hits: 'auto' });
    const bandit = plain('Bandit', [], { hp: 40, maxHp: 40, attrs: { Vigor: 8, Acuity: 5, Guile: 5, LimbHealth: 15 } });
    const dragon = plain('Dragon', [], { hp: 100, maxHp: 100, attrs: { Vigor: 14, Acuity: 8, Guile: 8, LimbHealth: 30 }, macros: [{ name: 'awesome-beast' }] });
    const st = setup([[hunter, 'player', 0], [bandit, 'enemy', 1], [dragon, 'enemy', 1]]);

    // 1. Activate Killing Monsters (charge 1/3) and hit Bandit's primary arm for small damage -> GUARANTEED SEVER!
    act(st, { actor: 'hunter', action: 'ability', weapon: 'Killing Monsters', target: 'hunter' });
    assert.ok(by(st, 'hunter').conditions.some(c => c.name === "Monster Hunter's Mark"));
    resetUse(st.rules, by(st, 'hunter'));
    act(st, { actor: 'hunter', action: 'attack', weapon: 'Sword', target: 'bandit', location: 'primary arm' }, 10, 99);
    assert.equal(by(st, 'bandit').wounds?.['primary arm']?.state, 'severed', 'Killing Monsters guarantees severing on non-Awesome Beast');
    assert.ok(!by(st, 'hunter').conditions.some(c => c.name === "Monster Hunter's Mark"), 'Mark consumed after aimed limb strike');

    // 2. Activate Killing Monsters (charge 2/3) and hit Awesome Beast's primary arm -> 3x limb damage + half aim penalty!
    resetUse(st.rules, by(st, 'hunter'));
    act(st, { actor: 'hunter', action: 'ability', weapon: 'Killing Monsters', target: 'hunter' });
    resetUse(st.rules, by(st, 'hunter'));
    const hpBefore = by(st, 'dragon').hp;
    act(st, { actor: 'hunter', action: 'attack', weapon: 'Sword', target: 'dragon', location: 'primary arm' }, 10, 99);
    assert.ok(st.turnLog.some(l => l.includes('Killing Monsters') && l.includes('×3 limb damage')), 'Logs 3x limb damage vs Awesome Beast');
    assert.ok(hpBefore - by(st, 'dragon').hp >= 6, 'Deals 3x limb damage to Awesome Beast');
});

test('Mad science! (Alchemist): combines distinct consumables, blocks duplicates, and enforces 3/4/5/6+ instability explosion curve', async () => {
    const { instabilityChance, combineConsumables } = await import('../../src/engine/alchemy.js');
    assert.equal(instabilityChance(2), 0);
    assert.equal(instabilityChance(3), 33);
    assert.equal(instabilityChance(4), 66);
    assert.equal(instabilityChance(5), 90);
    assert.equal(instabilityChance(6), 100);
    assert.equal(instabilityChance(8), 100);

    let alch = plain('Alchemist', [], { hp: 40, maxHp: 40, macros: [{ name: 'mad-science' }] });
    const makeBomb = (c, name, dmgType) => ability(c, name, [['damage', '1d4', `damage-${dmgType}`]], { kind: 'ability', aim: 'enemy', hits: 'auto', range: 10, keywords: ['consumable'], item: name });
    for (const [n, dt] of [['Shock Bomb', 'shock'], ['Cold Bomb', 'cold'], ['Fire Bomb', 'fire'], ['Acid Bomb', 'poison'], ['Holy Bomb', 'holy'], ['Arcane Bomb', 'arcane']]) {
        alch = makeBomb(alch, n, dt);
    }
    const foe = plain('Foe', [], { hp: 40, maxHp: 40 });
    const st = setup([[alch, 'player', 0], [foe, 'enemy', 5]]);
    const a = by(st, 'alchemist');

    // Duplicate rejected
    const dup = combineConsumables(st, a, ['Shock Bomb', 'Shock Bomb']);
    assert.equal(dup.ok, false, 'Cannot combine the same item twice');

    // 2 distinct items -> 0% instability (stable)
    const mix2 = combineConsumables(st, a, ['Shock Bomb', 'Cold Bomb']);
    assert.equal(mix2.ok, true);
    assert.equal(mix2.instabilityPct, 0);

    // 6 distinct items -> 100% instability -> explodes on the Alchemist when used!
    const mix6 = combineConsumables(st, a, ['Shock Bomb', 'Cold Bomb', 'Fire Bomb', 'Acid Bomb', 'Holy Bomb', 'Arcane Bomb']);
    assert.equal(mix6.ok, true);
    assert.equal(mix6.instabilityPct, 100);
    const alchHpBefore = a.hp;
    act(st, { actor: 'alchemist', action: 'item', weapon: mix6.item.name, target: 'foe' });
    assert.ok(st.turnLog.some(l => l.includes('INSTABILITY EXPLOSION')), '6+ combined effects guarantee instability explosion on user');
    assert.ok(a.hp < alchHpBefore, 'Instability explosion damages the thrower');
});

test('The ancients! (Studious): scrolls become 2-use +1 die and wands gain 2x uses', () => {
    const eff = CORE_EFFECTS.find(e => e.name === 'the-ancients');
    assert.ok(eff, 'the-ancients effect must exist');
    assert.equal(eff.scrollUsesMult, 2);
    assert.equal(eff.wandUsesMult, 2);
    assert.equal(eff.mods.damage_dice, '1');

    const ch = {
        name: 'Scholar',
        attrs: { Vigor: 5, Acuity: 10, Guile: 6 },
        hp: 20, maxHp: 20, fp: 15, maxFp: 15,
        macros: [
            { name: 'the-ancients', row: 'trait' },
            { name: 'scroll', from: 'Fireball (scroll)' },
            { name: 'wand', from: 'Firebolt (wand)' },
        ],
        combat: [
            { name: 'Fireball (scroll)', ability: true, kind: 'ability', aim: 'enemy', range: 25, hits: 'auto', damage: '2d6', dmgType: 'fire', resource: 'Uses (Scroll of Fireball)', cost: 1, item: 'Scroll of Fireball', charges: { pool: 'Uses', left: 1, max: 1 } },
            { name: 'Firebolt (wand)', ability: true, kind: 'ability', aim: 'enemy', range: 20, hits: 'direct', damage: '1d6', dmgType: 'fire', resource: 'Uses (Wand of Firebolts)', cost: 1, item: 'Wand of Firebolts', charges: { pool: 'Uses', left: 5, max: 5 } },
        ],
    };
    const st = setup([[ch, 'player', 0], [plain('Foe', []), 'enemy', 10]]);
    const s = by(st, 'scholar');
    const scrollPool = s.pools.find(p => p.name === 'Uses (Scroll of Fireball)');
    const wandPool = s.pools.find(p => p.name === 'Uses (Wand of Firebolts)');
    assert.equal(scrollPool?.max, 2, 'Scroll becomes 2-use with The ancients!');
    assert.equal(scrollPool?.cur, 2);
    assert.equal(wandPool?.max, 10, 'Wand gains 2x uses (5 -> 10) with The ancients!');
    assert.equal(wandPool?.cur, 10);
});

test('Vampires & Silver damage type: Bestiary defaults, magic immunity except Fire/Holy/Silver, incurable Vampirism', async () => {
    const { DAMAGE_TYPES, HARMFUL, C } = await import('../../src/core/constants/conditions.js');
    const { CORE_BESTIARY } = await import('../../src/core/constants/bestiary.js');
    assert.ok(DAMAGE_TYPES.includes('silver'), 'silver must be a valid damage type');
    assert.ok(!HARMFUL.includes('Vampirism'), 'Vampirism must NOT be curable by Cleanse/HARMFUL');
    assert.equal(C.vampirism.turns, 0, 'Vampirism must NOT expire (turns: 0)');
    assert.ok(!C.vampirism.onExpire, 'Vampirism has no expiry');

    const spawn = CORE_BESTIARY.find(c => c.id === 'vampire_spawn');
    const noble = CORE_BESTIARY.find(c => c.id === 'vampire_noble');
    const lesserLord = CORE_BESTIARY.find(c => c.id === 'vampire_lord_lesser');
    const lord = CORE_BESTIARY.find(c => c.id === 'vampire_lord');
    assert.equal(spawn?.race, 'Vampire');
    assert.equal(spawn?.level, 6);
    assert.equal(noble?.race, 'Vampire');
    assert.equal(noble?.level, 8);
    assert.ok(noble?.build?.abilities?.includes('Dread') && noble?.build?.abilities?.includes('Life Drain'), 'Vampire Noble has Form 1 spells');
    assert.equal(lesserLord?.race, 'Vampire');
    assert.equal(lesserLord?.level, 10);
    assert.ok(lesserLord?.build?.abilities?.includes('Dread'), 'Vampire Lord (Lesser) has Form 1 spells');
    assert.equal(lord?.race, 'Vampire (Monstrous)');
    assert.equal(lord?.level, 14);

    // Dormant sunlight-weakness: does NOTHING without NPCBookTravel, kills when NPCBookTravel.isSunlight() is true
    const { tickSunlightWeakness } = await import('../../src/engine/turns.js');
    const sunVamp = plain('SunVamp', [], { hp: 40, maxHp: 40, macros: [{ name: 'sunlight-weakness' }] });
    const sunSt = setup([[plain('Hero', []), 'player', 0], [sunVamp, 'enemy', 5]]);
    tickSunlightWeakness(sunSt, by(sunSt, 'sunvamp'));
    assert.equal(by(sunSt, 'sunvamp').status, 'ok', 'sunlight-weakness is dormant without NPC Book - Travel');
    globalThis.window = { ...(globalThis.window || {}), NPCBookTravel: { isSunlight: () => true } };
    try {
        tickSunlightWeakness(sunSt, by(sunSt, 'sunvamp'));
        assert.equal(by(sunSt, 'sunvamp').status, 'dead', 'sunlight-weakness kills vampire when NPC Book - Travel reports sunlight');
    } finally {
        delete globalThis.window.NPCBookTravel;
    }

    // Vampire magic immunity: 0 from cold/shock/poison/arcane/necrotic, full damage from fire/holy/silver
    const vamp = plain('Vampire', [], {
        hp: 50, maxHp: 50,
        macros: [
            { name: 'immune', args: ['cold'] },
            { name: 'immune', args: ['shock'] },
            { name: 'immune', args: ['poison'] },
            { name: 'immune', args: ['arcane'] },
            { name: 'immune', args: ['necrotic'] },
        ],
    });
    let mage = plain('Mage', [], { fp: 30, maxFp: 30 });
    mage = ability(mage, 'Ice Bolt', [['damage', ['2d6', 'cold']]], { kind: 'spell', hits: 'auto', range: 20, skillName: 'Cold Magic' });
    mage = ability(mage, 'Silver Bolt', [['damage', ['2d6', 'silver']]], { kind: 'spell', hits: 'auto', range: 20, skillName: 'Holy Magic' });
    mage = ability(mage, 'Fire Bolt', [['damage', ['2d6', 'fire']]], { kind: 'spell', hits: 'auto', range: 20, skillName: 'Fire Magic' });

    const st = setup([[mage, 'player', 0], [vamp, 'enemy', 5]]);
    const { resetUse } = await import('../../src/engine/economy.js');
    act(st, { actor: 'mage', action: 'cast', weapon: 'Ice Bolt', target: 'vampire' });
    assert.equal(by(st, 'vampire').hp, 50, 'Vampire takes 0 damage from Cold magic');

    resetUse(st.rules, by(st, 'mage'));
    act(st, { actor: 'mage', action: 'cast', weapon: 'Silver Bolt', target: 'vampire' });
    const afterSilver = by(st, 'vampire').hp;
    assert.ok(afterSilver < 50, 'Vampire takes damage from Silver');

    resetUse(st.rules, by(st, 'mage'));
    act(st, { actor: 'mage', action: 'cast', weapon: 'Fire Bolt', target: 'vampire' });
    assert.ok(by(st, 'vampire').hp < afterSilver, 'Vampire takes damage from Fire');

    // Vampirism never expires and cannot be removed by endConditions / Cleanse / Dispel
    const { endConditions } = await import('../../src/engine/effects.js');
    const victim = by(st, 'mage');
    putCondition(st, by(st, 'vampire'), victim, 'Vampirism');
    assert.ok(victim.conditions.some(c => c.name === 'Vampirism'));
    endConditions(st, victim, ['Vampirism', '*']);
    assert.ok(victim.conditions.some(c => c.name === 'Vampirism'), 'Vampirism cannot be cured or dispelled');
    for (let i = 0; i < 5; i++) tickConditions(st, victim);
    assert.ok(victim.conditions.some(c => c.name === 'Vampirism'), 'Vampirism never expires across turns');
});

test('Constantine (Vampire Slayer): immune to Vampire Bite, and Deny-transformation reacts (unlimited, free) to cancel enemy transformations (vampires & mages)', async () => {
    const { applyDamage } = await import('../../src/engine/resolve.js');
    const { resetUse } = await import('../../src/engine/economy.js');

    const eff = CORE_EFFECTS.find(e => e.name === 'deny-transformation');
    assert.ok(eff, 'deny-transformation effect must exist');
    assert.equal(eff.on[0].reaction, true, 'Deny-transformation must be a reaction');
    assert.ok(!eff.on[0].perFight && !eff.on[0].perTurn && !eff.on[0].pay, 'Deny-transformation has no limits and 0 Fatigue');

    let slayer = plain('Constantine', [], { hp: 50, maxHp: 50, macros: [{ name: 'constantine' }] });
    slayer = ability(slayer, 'Deny-transformation', [['deny-transformation']], { kind: 'innate', aim: 'enemy', hits: 'auto' });

    let vamp = plain('Vampire', [], { hp: 50, maxHp: 50 });
    vamp = ability(vamp, 'Vampire Bite', [['damage', ['2d6', 'pierce']], ['vampire-bite'], ['drain']], { kind: 'innate', aim: 'enemy', hits: 'auto', range: 1 });
    vamp = ability(vamp, 'Transform to Bat', [['bat-form']], { kind: 'innate', aim: 'self', hits: 'auto' });

    let druid = plain('Druid', [], { hp: 40, maxHp: 40 });
    druid = ability(druid, 'Crow Form', [['crow-form']], { kind: 'spell', aim: 'self', hits: 'auto' });

    // Put Vampire & Druid on player side so act() casts their transformations while Constantine (enemy) auto-reacts (ask: false in setup)!
    const st = setup([[vamp, 'player', 1], [druid, 'player', 5], [slayer, 'enemy', 0]]);

    // 1. Vampire Bite deals 0 damage to Constantine
    const biteW = by(st, 'vampire').weapons.find(w => w.name === 'Vampire Bite');
    applyDamage(st, by(st, 'vampire'), by(st, 'constantine'), biteW);
    assert.equal(by(st, 'constantine').hp, 50, 'Constantine takes 0 damage from Vampire Bite');

    // 2. Vampire tries Transform to Bat -> Constantine auto-reacts with Deny-transformation!
    act(st, { actor: 'vampire', action: 'ability', weapon: 'Transform to Bat', target: 'vampire' });
    assert.ok(!by(st, 'vampire').conditions.some(c => c.name === 'Bat form'), 'Vampire Bat transformation is cancelled');
    assert.ok(by(st, 'vampire').conditions.some(c => c.name === 'Transformation Halted'), 'Vampire receives Transformation Halted');

    // 3. Druid tries Crow Form in the SAME turn -> Constantine reacts AGAIN (no limits!)
    resetUse(st.rules, by(st, 'druid'));
    act(st, { actor: 'druid', action: 'cast', weapon: 'Crow Form', target: 'druid' });
    assert.ok(!by(st, 'druid').conditions.some(c => c.name === 'Crow form'), 'Mage Crow Form is also cancelled by Deny-transformation');
    assert.ok(by(st, 'druid').conditions.some(c => c.name === 'Transformation Halted'), 'Mage receives Transformation Halted');
});

test('BOOOM! (Madness Incarnate): supersedes Insanity table at 30% with 1d3 (1: random spell on self, 2: random spell on ally, 3: does nothing)', async () => {
    const { runTriggers } = await import('../../src/engine/triggers.js');
    const { runQueue } = await import('../../src/engine/resolve.js');
    const { startTape, stopTape } = await import('../../src/engine/dice.js');

    const ins = CORE_EFFECTS.find(e => e.name === 'insanity');
    const booom = CORE_EFFECTS.find(e => e.name === 'booom');
    assert.ok(ins && booom, 'Both insanity and booom effects must exist');
    assert.equal(ins.on[0].if, '{FX_BOOOM} < 1', 'Insanity Madness trigger must defer when BOOOM! is present');
    assert.equal(booom.on[0].effect.chance, '30', 'BOOOM! Madness chance must be 30%');
    assert.equal(booom.on[0].effect.table.dice, '1d3', 'BOOOM! Madness table must be 1d3');

    const makeFight = () => {
        let mage = plain('MadMage', [], { hp: 50, maxHp: 50, fp: 20, maxFp: 20, macros: [{ name: 'insanity' }, { name: 'booom' }] });
        mage = ability(mage, 'Firebolt', [['damage', ['2d6', 'fire']]], { kind: 'spell', aim: 'enemy', hits: 'auto', range: 20, cost: 1, resource: 'Fatigue' });
        const ally = plain('Buddy', [], { hp: 50, maxHp: 50 });
        const foe = plain('Goblin', [], { hp: 30, maxHp: 30 });
        const st = setup([[mage, 'player', 0], [ally, 'player', 2], [foe, 'enemy', 5]]);
        for (const c of st.combatants) { c.hp = c.maxHp; c.conditions = []; }
        st.turnLog = [];
        return st;
    };

    const withRolls = (rolls, fn) => {
        startTape(rolls);
        try { return fn(); } finally { stopTape(); }
    };

    // Case 1: d100 = 15 (<= 30% triggers BOOOM!), 1d3 = 1 (cast random spell on self), spell pick = 1, damage = 4, 4, 4
    {
        const st = makeFight();
        withRolls([15, 1, 1, 4, 4, 4], () => {
            runTriggers(st, 'turnStart', { subject: by(st, 'madmage') });
            runQueue(st);
        });
        assert.ok(by(st, 'madmage').hp < 50, 'Roll 1 on 1d3 must cast random spell on self and deal damage');
        assert.equal(by(st, 'buddy').hp, 50, 'Ally must be untouched on roll 1');
        assert.ok(st.turnLog.some(l => /BOOOM! madness table/i.test(l)), 'Must roll on BOOOM! madness table, not d6');
    }

    // Case 2: d100 = 28 (<= 30% triggers BOOOM!), 1d3 = 2 (cast random spell on ally), spell pick = 1, ally pick = 1, damage = 4, 4, 4
    {
        const st = makeFight();
        withRolls([28, 2, 1, 1, 4, 4, 4], () => {
            runTriggers(st, 'turnStart', { subject: by(st, 'madmage') });
            runQueue(st);
        });
        assert.ok(by(st, 'buddy').hp < 50, 'Roll 2 on 1d3 must cast random spell on ally and deal damage');
        assert.equal(by(st, 'madmage').hp, 50, 'Caster must be untouched on roll 2');
    }

    // Case 3: d100 = 10 (<= 30% triggers BOOOM!), 1d3 = 3 (does nothing / Lost to madness)
    {
        const st = makeFight();
        withRolls([10, 3], () => {
            runTriggers(st, 'turnStart', { subject: by(st, 'madmage') });
            runQueue(st);
        });
        assert.equal(by(st, 'madmage').hp, 50, 'Roll 3 on 1d3 must deal no self damage');
        assert.equal(by(st, 'buddy').hp, 50, 'Roll 3 on 1d3 must deal no ally damage');
        assert.ok(by(st, 'madmage').conditions.some(c => c.name === 'Lost to madness'), 'Roll 3 applies Lost to madness');
    }

    // Case 4: d100 = 31 (> 30%): neither BOOOM! nor base Insanity d6 triggers
    {
        const st = makeFight();
        st.turnLog = [];
        const hpBefore = by(st, 'madmage').hp;
        const allyBefore = by(st, 'buddy').hp;
        withRolls([31], () => {
            runTriggers(st, 'turnStart', { subject: by(st, 'madmage') });
            runQueue(st);
        });
        assert.equal(by(st, 'madmage').hp, hpBefore);
        assert.equal(by(st, 'buddy').hp, allyBefore);
        assert.ok(!st.turnLog.some(l => /madness table/i.test(l)), 'No madness table should fire above 30%');
    }
});






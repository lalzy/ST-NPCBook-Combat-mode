import { withOldActions } from '../fixtures/old-actions.mjs';
import { STANDARD_ACTIONS } from '../../src/core/constants.js';
// The action economy, all from config: defenses a turn, weapons in hand, attacks per weapon, reloading,
// cast time and concentration, shock, action modes (maneuvers), abilities that always hit and mixed damage dice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { playerAction, startPlayerTurn, setReview, runPlan, beginTurn, defend } from '../../src/engine/turns.js';
import { applyDamage } from '../../src/engine/resolve.js';
import { parseReply } from '../../src/llm/parse.js';
import { validateReview } from '../../src/engine/validate.js';
import { buildPrompt } from '../../src/llm/prompt.js';
import { condMod, conditions } from '../../src/engine/effects.js';
import { usableDefenses } from '../../src/engine/lookup.js';
import { CLASSIC_3D6 } from '../../../RollDice/tests/fixtures/packs.mjs';

const byId = (st, id) => st.combatants.find(c => c.id === id);
const LIMITS = { perTurn: { parry: 1, block: 1, dodge: 1 } };
const pack = (defense = {}) => normalizePack({ id: 'd6-test', base: CLASSIC_3D6, defense: { against: { melee: ['dodge', 'parry', 'block'], ranged: ['dodge', 'block'] }, ...defense } });

const hero = (over = {}) => ({
    key: 'npc-book-sheet:kara', sourceId: 'npc-book-sheet', name: 'Kara (you)', hp: 12, move: 6, speed: 6, dr: 0,
    attrs: { Str: 12, Dex: 12, Int: 12, Con: 12, Will: 12 },
    combat: [
        { group: 'Attack', name: 'Sword Attack', target: 14 },
        { group: 'Damage', kind: 'damage', name: 'Sword Damage', n: 1, sides: 6, add: 2, type: 'cut' },
        { group: 'Attack', name: 'Dagger Attack', target: 12 },
        { group: 'Damage', kind: 'damage', name: 'Dagger Damage', n: 1, sides: 6, add: 0, type: 'imp' },
        { group: 'Defense', name: 'Parry (Sword)', target: 10 },
        { group: 'Defense', name: 'Dodge', target: 9 },
    ],
    ...over,
});
const brute = (over = {}) => ({
    key: 'npc-book-sheet:gob', sourceId: 'npc-book-sheet', name: 'Brute', hp: 30, move: 5, speed: 5, dr: 0,
    attrs: { Str: 12, Dex: 11, Int: 9, Con: 11 },
    combat: [
        { group: 'Attack', name: 'Axe Attack', target: 12 },
        { group: 'Damage', kind: 'damage', name: 'Axe Damage', n: 1, sides: 6, add: 2, type: 'cut' },
        { group: 'Attack', name: 'Knife Attack', target: 11 },
        { group: 'Damage', kind: 'damage', name: 'Knife Damage', n: 1, sides: 6, add: 0, type: 'cut' },
        { group: 'Defense', name: 'Parry (Axe)', target: 11 },
        { group: 'Defense', name: 'Parry (Knife)', target: 9 },
        { group: 'Defense', name: 'Block (Shield)', target: 10 },
        { group: 'Defense', name: 'Dodge', target: 8 },
    ],
    ...over,
});

const EXTRA_TURN = { name: 'extra-turn', params: ['n'], defaults: { n: '1' }, text: '{N} extra action(s) a turn', actions: 'max(1, floor({N}))' };
function fight({ rules = {}, p = pack(), a = hero(), b = brute(), dist = 1 } = {}) {
    const r = normalizeRules(rules);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: dist },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, r, p));
    const st = createCombat({ title: 'T', scene: 'S', combatants, rules: r, pack: p, first: 'player' });
    setReview(st, validateReview(st, parseReply('NARRATION:\nGo.\nREACTIONS:\n', st)));
    startPlayerTurn(st);
    return st;
}
const hit = () => forceDice(3, 3, 3);   // attack 9: a hit
const fail = () => forceDice(6, 6, 5);  // defense 17: a failed defense
const swing = (st, weapon = 'Sword Attack') => { st.turnLog = []; playerAction(st, { actor: 'kara', action: 'attack', target: 'brute', weapon }); return st.turnLog; };
const nextTurn = (st) => { st.turnNo += 1; st.phase = 'player'; beginTurn(st, st.combatants); };

test('defenses: each kind once a turn (pack defense.perTurn); then none left', () => {
    const st = fight({ p: pack(LIMITS) });
    const lines = [];
    for (let i = 0; i < 4; i++) { hit(); fail(); forceDice(1); lines.push(...swing(st)); }
    clearForcedDice();
    const defs = lines.filter(l => /^brute (Parry|Block|Dodge)/.test(l)).map(l => l.split(' ')[1]);
    assert.deepEqual(defs, ['Parry', 'Block', 'Dodge'], 'parry, block and dodge once each');
    assert.ok(lines.some(l => /brute: no defense \[its defenses are used up this turn\]/.test(l)));
    nextTurn(st);
    assert.equal(usableDefenses(st, byId(st, 'brute'), byId(st, 'kara').weapons[0]).length, 4, 'all back at its next turn');
});

test('defenses: defense.again allows a repeat at a penalty', () => {
    const st = fight({ p: pack({ perTurn: { parry: 1, block: 0, dodge: 0 }, again: { parry: -4 } }) });
    hit(); fail(); forceDice(1); swing(st);
    hit(); fail(); forceDice(1); const l = swing(st);
    clearForcedDice();
    assert.ok(l.some(x => /brute Parry \(Axe\) \(again: -4\)/.test(x)), l.join('\n'));
});

test('two attackers: block one, parry the other, never block both', () => {
    const st = fight({ p: pack(LIMITS) });
    const b = byId(st, 'brute');
    const k = byId(st, 'kara');
    hit(); fail(); forceDice(1); swing(st);
    // the brute has used its parry (best) on the first; the second gets block, not parry
    assert.equal(b.defUsed.parry, 1);
    const left = usableDefenses(st, b, k.weapons[0]).map(d => d.name);
    assert.ok(!left.some(n => /Parry/.test(n)) && left.includes('Block (Shield)'));
});

test('attacks per weapon: one hand never attacks twice in a turn', () => {
    const st = fight({ rules: { attacksPerWeapon: 1 } });
    hit(); fail(); forceDice(1); swing(st);
    const second = swing(st);
    assert.ok(second.some(l => /Sword Attack: already used once this turn/.test(l)), second.join('\n'));
    hit(); fail(); forceDice(1);
    const other = swing(st, 'Dagger Attack');
    clearForcedDice();
    assert.ok(other.some(l => /kara Dagger Attack → brute/.test(l)), 'the other hand can');
    nextTurn(st);
    hit(); fail(); forceDice(1);
    assert.ok(swing(st).some(l => /kara Sword Attack → brute/.test(l)), 'next turn again');
    clearForcedDice();
});

test('weapons in hand: start with the best, ready the other (an action), parry only with what is held', () => {
    const st = fight({ rules: withOldActions({ held: { weapons: 1, free: ['punch'] } }) });
    const k = byId(st, 'kara'); const b = byId(st, 'brute');
    assert.deepEqual(k.held, ['Sword Attack']);
    assert.deepEqual(b.held, ['Axe Attack']);
    // a weapon not in hand can't attack: readying it is the rules' own action
    const l = swing(st, 'Dagger Attack');
    assert.ok(l.some(x => /kara Dagger Attack: not in hand \(use Ready first\) · step skipped/.test(x)), l.join('\n'));
    assert.ok(!l.some(x => /→ brute/.test(x)));
    st.turnLog = [];
    playerAction(st, { actor: 'kara', action: 'ready', weapon: 'Dagger Attack' });
    assert.ok(st.turnLog.some(x => /kara readies Dagger Attack \(puts away Sword Attack\)/.test(x)), st.turnLog.join('\n'));
    assert.deepEqual(k.held, ['Dagger Attack']);
    // the brute can't parry with the knife it isn't holding
    assert.ok(!usableDefenses(st, b, k.weapons[0]).some(d => d.name === 'Parry (Knife)'));
    assert.ok(usableDefenses(st, b, k.weapons[0]).some(d => d.name === 'Parry (Axe)'));
    // nor can Kara parry with the sword she put away
    assert.ok(!usableDefenses(st, k, b.weapons[0]).some(d => d.name === 'Parry (Sword)'));
});

test('reload: shots run out, reloading takes its turns', () => {
    const a = hero({ combat: [
        { group: 'Attack', name: 'Crossbow Attack', target: 13, note: 'ranged, range 60, shots 1(2)' },
        { group: 'Damage', kind: 'damage', name: 'Crossbow Damage', n: 1, sides: 6, add: 4, type: 'imp' },
        { group: 'Defense', name: 'Dodge', target: 9 },
    ] });
    const st = fight({ a, dist: 10, rules: withOldActions({}) });
    const reload = () => { st.turnLog = []; playerAction(st, { actor: 'kara', action: 'reload', weapon: 'Crossbow Attack' }); return st.turnLog; };
    hit(); fail(); forceDice(1);
    const first = swing(st, 'Crossbow Attack');
    clearForcedDice();
    assert.ok(first.some(l => /Crossbow Attack is empty \(reload: 2 turns\)/.test(l)), first.join('\n'));
    // empty: it can't shoot (no ammo spent, nothing rolled) until it is reloaded
    const dry = swing(st, 'Crossbow Attack');
    assert.ok(dry.some(l => /kara Crossbow Attack: empty \(Reload it first\) · step skipped/.test(l)), dry.join('\n'));
    assert.ok(!dry.some(l => /→ brute/.test(l)));
    assert.ok(reload().some(l => /reloads Crossbow Attack \(1\/2 turns\)/.test(l)));
    assert.ok(reload().some(l => /reloads Crossbow Attack \(1 shot\)/.test(l)));
    assert.ok(reload().some(l => /already loaded/.test(l)), 'a loaded weapon is not reloaded');
    hit(); fail(); forceDice(1);
    assert.ok(swing(st, 'Crossbow Attack').some(l => /Crossbow Attack → brute/.test(l)));
    clearForcedDice();
});

const mage = (over = {}) => hero({
    combat: [
        { group: 'Abilities', name: 'Fireball', target: 15, ability: 'spell', use: 'ranged', range: 25, cost: 0, castTime: 2 },
        { group: 'Damage', kind: 'damage', name: 'Fireball Damage', n: 3, sides: 6, add: 0, type: 'burn', ability: 'spell' },
        { group: 'Abilities', name: 'Missile', target: 12, ability: 'spell', use: 'ranged', range: 25, cost: 0, hits: 'auto' },
        { group: 'Damage', kind: 'damage', name: 'Missile Damage', n: 1, sides: 4, add: 1, type: 'force', ability: 'spell', more: [{ n: 1, sides: 6 }] },
        { group: 'Defense', name: 'Dodge', target: 9 },
    ],
    ...over,
});
const cast = (st, weapon) => { st.turnLog = []; playerAction(st, { actor: 'kara', action: 'cast', target: 'brute', weapon }); return st.turnLog; };

test('cast time: concentrate, and it goes off on the last turn', () => {
    const st = fight({ a: mage(), dist: 10 });
    const l1 = cast(st, 'Fireball');
    assert.ok(l1.some(l => /kara begins casting Fireball at brute \(1\/2 turns\)/.test(l)), l1.join('\n'));
    assert.ok(cast(st, 'Fireball').some(l => /already concentrating on Fireball this turn/.test(l)));
    nextTurn(st);
    hit(); fail(); forceDice(4, 4, 4);
    st.turnLog = []; playerAction(st, { actor: 'kara', action: 'cast', target: 'brute' }); // "cast" goes on with it
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /kara finishes casting Fireball/.test(l)), st.turnLog.join('\n'));
    assert.ok(st.turnLog.some(l => /Damage 3d6 burn/.test(l)));
    assert.equal(byId(st, 'kara').charging, null);
});

test('cast time: an area spell whose target fell during the cast lands where the target was', () => {
    const st = fight({ a: mage(), dist: 10 });
    // a second foe a yard behind the first, so the fight goes on and the blast has someone to catch
    const [e2] = assignIds([{ name: 'brute', ch: { ...brute(), name: 'ogg' }, side: 'enemy', controller: 'llm', pos: 11 }]);
    st.combatants.push(buildCombatant(e2.ch, { ...e2, id: 'ogg' }, st.rules, st.pack));
    const fb = byId(st, 'kara').weapons.find(w => w.name === 'Fireball');
    fb.hb = { ...(fb.hb || {}), area: { radius: '2', hits: 'all', falloff: '', center: 'target', defenses: [], defended: 'none', scatter: '' } };
    cast(st, 'Fireball');
    byId(st, 'brute').status = 'dead';
    nextTurn(st);
    hit(); forceDice(4, 4, 4);
    st.turnLog = []; playerAction(st, { actor: 'kara', action: 'cast', target: 'brute' });
    clearForcedDice();
    const log = st.turnLog.join('\n');
    assert.doesNotMatch(log, /no valid target/, log);
    assert.match(log, /brute fell during the cast · it lands where brute was/, log);
    assert.match(log, /kara finishes casting Fireball/, log);
    assert.match(log, /Fireball → brute's spot/, log);
    assert.match(log, /ogg \(1 yd\)/, log);
    // a one-target spell has no spot to land on: it still needs its target
    const st2 = fight({ a: mage(), dist: 10 });
    const [f2] = assignIds([{ name: 'brute', ch: { ...brute(), name: 'ogg' }, side: 'enemy', controller: 'llm', pos: 11 }]);
    st2.combatants.push(buildCombatant(f2.ch, { ...f2, id: 'ogg' }, st2.rules, st2.pack));
    cast(st2, 'Fireball');
    byId(st2, 'brute').status = 'dead';
    nextTurn(st2);
    st2.turnLog = []; playerAction(st2, { actor: 'kara', action: 'cast', target: 'brute' });
    assert.match(st2.turnLog.join('\n'), /no valid target/);
});

test('cast time: hurt while casting, a failed roll loses it (rules castBreak)', () => {
    const st = fight({ a: mage(), dist: 10, rules: { castBreak: { stat: 'Will', mod: '-{INJURY}' } } });
    cast(st, 'Fireball');
    const k = byId(st, 'kara'); const b = byId(st, 'brute');
    forceDice(3, 6, 6); // damage roll 1d6+2 → 5; Will 12 − 5 = 7 vs 12+… fails
    st.turnLog = [];
    applyDamage(st, b, k, b.weapons[0]);
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /keeps casting Fireball\? Will -5: .* → loses the spell/.test(l)), st.turnLog.join('\n'));
    assert.equal(k.charging, null);
});

test('always hits: no roll, no defense, no resistance · mixed dice add up', () => {
    const st = fight({ a: mage(), dist: 10 });
    forceDice(3, 5);
    const l = cast(st, 'Missile');
    clearForcedDice();
    assert.ok(l.some(x => /kara Missile → brute: hits automatically/.test(x)), l.join('\n'));
    assert.ok(!l.some(x => /Dodge|Parry|resists/.test(x)));
    assert.ok(l.some(x => /Damage 1d4\+1d6\+1 force: 3 \+ 5 \+ 1 = 9/.test(x)), l.join('\n'));
});

test('shock: injury gives a penalty to attack and defense until the end of its next turn', () => {
    const st = fight({ rules: { shock: { per: '1', max: 4, applies: ['attack', 'defense'] } } });
    const b = byId(st, 'brute');
    hit(); fail(); forceDice(1);
    swing(st);
    clearForcedDice();
    assert.equal(condMod(b, 'attack'), -3);
    assert.equal(condMod(b, 'defense'), -3);
    hit(); fail(); forceDice(6);
    swing(st);
    clearForcedDice();
    assert.equal(condMod(b, 'attack'), -4, 'at most max');
});

const MODES = { actions: [
    ...STANDARD_ACTIONS,
    { id: 'all_out_attack', effect: 'maneuver', aliases: ['all-out attack'], self: { attack: 4, uses: 1, noDefense: true }, then: 'attack' },
    { id: 'all_out_defense', effect: 'maneuver', self: { defense: 2 } },
    { id: 'feint', effect: 'maneuver', contest: { stat: 'weapon', vs: 'defense' }, target: { defense: '-{MARGIN}', uses: 1 } },
    { id: 'evaluate', effect: 'maneuver', self: { attack: 1, uses: 1 }, turns: 1 },
] };

test('maneuvers: all-out attack is +4 and leaves no defense until the next turn', () => {
    const st = fight({ rules: MODES });
    const k = byId(st, 'kara');
    forceDice(6, 6, 2, 6, 6, 5, 1); // 14 vs 14 + 4 = 18: hits only with the bonus
    st.turnLog = []; playerAction(st, { actor: 'kara', action: 'all_out_attack', target: 'brute', weapon: 'Sword Attack' });
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /kara Sword Attack → brute \(\+4\): .* success/.test(l)), st.turnLog.join('\n'));
    assert.deepEqual(usableDefenses(st, k, byId(st, 'brute').weapons[0]), []);
    beginTurn(st, [k]);
    assert.ok(usableDefenses(st, k, byId(st, 'brute').weapons[0]).length > 0, 'defends again from its next turn');
});

test('maneuvers: a feint that wins puts its margin on the target\'s next defense', () => {
    const st = fight({ rules: MODES });
    const b = byId(st, 'brute');
    forceDice(2, 2, 2, 5, 5, 5); // Kara 6 vs 14 (by 8) · brute 15 vs 11 (fails) → margin 8
    st.turnLog = []; playerAction(st, { actor: 'kara', action: 'feint', target: 'brute' });
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /kara feint → brute: .* wins by 8/.test(l)), st.turnLog.join('\n'));
    assert.equal(condMod(b, 'defense'), -8);
    hit(); fail(); forceDice(1); swing(st); clearForcedDice();
    assert.equal(condMod(b, 'defense'), 0, 'used up by that defense');
});

test('maneuvers: evaluate lasts through the next turn for one attack', () => {
    const st = fight({ rules: MODES });
    const k = byId(st, 'kara');
    playerAction(st, { actor: 'kara', action: 'evaluate' });
    assert.equal(condMod(k, 'attack'), 1);
    beginTurn(st, [k]);
    assert.equal(condMod(k, 'attack'), 1);
    hit(); fail(); forceDice(1); swing(st); clearForcedDice();
    assert.equal(condMod(k, 'attack'), 0);
});

test('the LLM sees hands, ammo, casting, action modes and defense limits', () => {
    const st = fight({ rules: { ...MODES, held: { weapons: 1 }, attacksPerWeapon: 1 }, p: pack(LIMITS), a: mage() });
    cast(st, 'Fireball');
    const text = JSON.stringify(buildPrompt(st));
    assert.match(text, /in hand: Axe Attack/);
    assert.match(text, /casting: Fireball \(1\/2 turns/);
    assert.match(text, /\[Action modes\] all_out_attack/);
    assert.match(text, /\[Defense limits\] each defense a turn: parry 1×, block 1×, dodge 1× · each weapon attacks 1× a turn/);
    assert.ok(!conditions(byId(st, 'brute')).length);
});

test('the LLM plan: attacks with two weapons in one turn, the second hand only once', () => {
    const st = fight({ rules: { attacksPerWeapon: 1, macros: [EXTRA_TURN] }, b: brute({ macros: [{ name: 'extra-turn', arg: 2 }] }) });
    st.phase = 'thinking'; st.next = 'enemy';
    setReview(st, validateReview(st, parseReply('NARRATION:\n.\nPLAN:\n- brute attack kara with Axe\n- brute attack kara with Axe\n- brute attack kara with Knife\nREACTIONS:\n', st)));
    forceDice(3, 3, 3, 1, 3, 3, 3, 1);
    st.turnLog = [];
    runPlan(st);
    for (let i = 0; i < 5 && st.pending; i++) defend(st, null);
    clearForcedDice();
    assert.ok(st.turnLog.some(l => /brute Knife Attack → kara/.test(l)), 'the other hand attacks');
    assert.ok(st.turnLog.some(l => /brute Axe Attack: already used once this turn/.test(l)), st.turnLog.join('\n'));
});

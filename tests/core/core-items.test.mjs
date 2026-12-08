// Core items in play: reloading (bow: minor, crossbow: primary, fast reload one action lower), a shield blocks only
// while held, weapon coatings (venom, oils) and the short blinding (dazzle). Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction, endTurn } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { leftOf, lowerCost } from '../../src/engine/economy.js';
import { putCondition } from '../../src/engine/effects.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const plain = (name, opts = {}, macros = []) => ({ ...soldier(name, opts), macros: [...(soldier(name, opts).macros || []).filter(m => m.name === 'block'), ...macros] });
const trait = (name, ...args) => ({ name, args, from: 'Trait', row: 'trait' });

/** A shooter with one ranged weapon (its attack row has the reload effect at `cost`). */
const shooter = (name, weapon, cost, more = []) => {
    const s = soldier(name);
    return {
        ...s,
        combat: [
            { group: 'Attack', kind: 'roll', name: `${weapon} Attack`, target: 50, item: weapon, use: 'ranged', ranged: true, range: 50 },
            { group: 'Damage', kind: 'damage', name: `${weapon} Damage`, n: 1, sides: 6, add: 1, type: 'pierce', mult: 1, item: weapon },
        ],
        macros: [...(cost ? [{ name: 'reload', args: [cost], from: `${weapon} Attack`, row: 'attack' }] : []), ...more],
        held: { primary: weapon, off: '' }, holdable: [{ name: weapon, hands: 2 }],
    };
};

function duel(a, b, dist = 1) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: dist },
    ]);
    const st = createCombat({ title: 'Duel', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const logOf = (st) => st.turnLog.join('\n');
const shoot = (st, weapon, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', action: 'attack', target: 'bo', weapon: `${weapon} Attack` }); clearForcedDice(); return logOf(st); };
const reload = (st, weapon) => { st.turnLog = []; playerAction(st, { actor: 'ash', action: 'reload', weapon: `${weapon} Attack` }); return logOf(st); };
const nextTurn = (st) => { endTurn(st); st.phase = 'enemyDone'; endTurn(st); startPlayerTurn(st); };

test('lowerCost: one action lower down the kinds (primary → minor → free); other costs kept', () => {
    const rules = normalizeRules(CORE_RULES);
    assert.equal(lowerCost(rules, 'primary', 1), 'minor');
    assert.equal(lowerCost(rules, 'minor', 1), 'free');
    assert.equal(lowerCost(rules, 'primary', 2), 'free');
    assert.equal(lowerCost(rules, 'turn', 1), 'turn');
    assert.equal(lowerCost(rules, 'minor', 0), 'minor');
});

test('a bow reloads with the minor action (Reload): it shoots every turn; empty, it can\'t shoot', () => {
    const st = duel(shooter('ash', 'Longbow', 'minor'), plain('bo'), 20);
    assert.match(shoot(st, 'Longbow', 30, 3), /ash's Longbow Attack is empty/);
    nextTurn(st);
    const dry = shoot(st, 'Longbow', 30, 3);
    assert.match(dry, /ash Longbow Attack: empty \(Reload it first\) · step skipped/);
    assert.doesNotMatch(dry, /Longbow Attack → bo/);
    assert.deepEqual(leftOf(st.rules, by(st, 'ash')), { primary: 1, minor: 1, tail: 0 }, 'nothing spent');
    assert.match(reload(st, 'Longbow'), /ash reloads Longbow Attack/);
    assert.match(shoot(st, 'Longbow', 30, 3), /Longbow Attack → bo/);
    assert.deepEqual(leftOf(st.rules, by(st, 'ash')), { primary: 0, minor: 0, tail: 0 });
});

test('a crossbow reloads with the primary action: it shoots every other turn', () => {
    const st = duel(shooter('ash', 'Crossbow', 'primary'), plain('bo'), 20);
    shoot(st, 'Crossbow', 30, 3);
    nextTurn(st);
    assert.match(reload(st, 'Crossbow'), /ash reloads Crossbow Attack/);
    assert.deepEqual(leftOf(st.rules, by(st, 'ash')), { primary: 0, minor: 1, tail: 0 });
});

test('a sling or thrown weapon without the reload effect never reloads', () => {
    const st = duel(shooter('ash', 'Sling', ''), plain('bo'), 20);
    assert.doesNotMatch(shoot(st, 'Sling', 30, 3), /empty/);
    nextTurn(st);
    assert.doesNotMatch(shoot(st, 'Sling', 30, 3), /reloads/);
});

test('fast reload: crossbow reloads with the minor action, bow for free', () => {
    let st = duel(shooter('ash', 'Crossbow', 'primary', [trait('fast-reload')]), plain('bo'), 20);
    shoot(st, 'Crossbow', 30, 3);
    nextTurn(st);
    assert.match(reload(st, 'Crossbow'), /ash reloads Crossbow Attack/);
    let l = shoot(st, 'Crossbow', 30, 3);
    assert.match(l, /Crossbow Attack → bo/);
    assert.deepEqual(leftOf(st.rules, by(st, 'ash')), { primary: 0, minor: 0, tail: 0 });
    st = duel(shooter('ash', 'Longbow', 'minor', [trait('fast-reload')]), plain('bo'), 20);
    shoot(st, 'Longbow', 30, 3);
    nextTurn(st);
    assert.match(reload(st, 'Longbow'), /ash reloads Longbow Attack/);
    l = shoot(st, 'Longbow', 30, 3);
    assert.match(l, /Longbow Attack → bo/);
    assert.deepEqual(leftOf(st.rules, by(st, 'ash')), { primary: 0, minor: 1, tail: 0 });
});

test('a shield blocks only while it is held', () => {
    let st = duel(plain('ash'), plain('bo', { shield: true }));
    assert.deepEqual(by(st, 'bo').inHand, { primary: 'Sword', off: 'Shield' });
    shoot(st, 'Sword', 10);
    assert.match(logOf(st), /bo reacts: Block/);
    // not in hand (the off-hand holds nothing): no block
    st = duel(plain('ash'), plain('bo', { shield: true }));
    by(st, 'bo').inHand = { primary: 'Sword', off: '' }; by(st, 'bo').held = ['Sword'];
    shoot(st, 'Sword', 10, 3);
    assert.doesNotMatch(logOf(st), /Block/);
    assert.ok(by(st, 'bo').hp < 10, logOf(st));
});

test('with nothing asked, a shield goes in the off-hand', () => {
    const s = soldier('bo', { shield: true });
    const st = duel(plain('ash'), { ...s, held: null });
    assert.deepEqual(by(st, 'bo').inHand, { primary: 'Sword', off: 'Shield' });
});

test('venom on the weapon: its next hit Poisons, then it is used up', () => {
    const st = duel(plain('ash'), plain('bo'));
    putCondition(st, by(st, 'ash'), by(st, 'ash'), 'Envenomed weapon');
    shoot(st, 'Sword', 10, 3, 99);
    assert.ok(by(st, 'bo').conditions.some(c => c.name === 'Poisoned'), logOf(st));
    assert.ok(!by(st, 'ash').conditions.some(c => c.name === 'Envenomed weapon'), logOf(st));
    assert.match(logOf(st), /Envenomed weapon is used up/);
});

test('fire oil: +1d4 fire and Burning on hits while it lasts', () => {
    const st = duel(plain('ash'), plain('bo'));
    putCondition(st, by(st, 'ash'), by(st, 'ash'), 'Burning weapon');
    shoot(st, 'Sword', 10, 3, 2, 1);
    assert.ok(by(st, 'bo').conditions.some(c => c.name === 'Burning'), logOf(st));
    assert.ok(by(st, 'bo').hp <= 10 - (3 + 2 + 2), logOf(st));
    assert.ok(by(st, 'ash').conditions.some(c => c.name === 'Burning weapon'));
});

test('dazzle: blinded (-40) for 2 turns, not the whole fight', () => {
    const st = duel(plain('ash'), plain('bo'));
    const x = putCondition(st, by(st, 'ash'), by(st, 'bo'), 'Dazzled');
    assert.equal(x.turns, 2);
    assert.equal(x.mods.attack, -40);
    assert.ok(!x.permanent);
});

test('block params: a buckler (block 2 1) blocks twice a round at 1 Fatigue each', () => {
    const s = soldier('bo', { shield: true });
    const bo = { ...s, name: 'bo', macros: [{ name: 'block', args: ['2', '1'], from: 'Shield', row: 'item' }] };
    const st = duel(plain('ash', {}, [trait('extra-primary'), trait('extra-primary')]), bo);
    for (let i = 0; i < 3; i++) shoot(st, 'Sword', 10, 3, 3); // the attack, the block's roll (Vigor 25: made), the damage when it lands
    const b = by(st, 'bo');
    assert.equal(b.fp, 13, 'two blocks at 1 Fatigue');
    assert.ok(b.hp < 10, 'the third hit lands');
});

test('an item ability puts the coating on: Blade venom (Coat weapon), then the sword Poisons', () => {
    const s = soldier('ash');
    const ash = { ...plain('ash'), combat: [...s.combat,
        { group: 'Abilities', kind: 'roll', name: 'Coat weapon (Blade venom)', target: 0, ability: 'ability', attack: true, use: 'ranged', aim: 'self', hits: 'auto', range: 0, cost: 0, item: 'Blade venom' }],
        macros: [{ name: 'venom-coat', args: [], from: 'Coat weapon (Blade venom)', row: 'ability' }] };
    const st = duel(ash, plain('bo'));
    st.turnLog = [];
    playerAction(st, { actor: 'ash', action: 'cast', target: 'ash', weapon: 'Coat weapon (Blade venom)' });
    assert.ok(by(st, 'ash').conditions.some(c => c.name === 'Envenomed weapon'), logOf(st));
    nextTurn(st);
    shoot(st, 'Sword', 10, 3, 99);
    assert.ok(by(st, 'bo').conditions.some(c => c.name === 'Poisoned'), logOf(st));
});

test('a bola does no damage but Roots', () => {
    const s = soldier('ash');
    const ash = { ...s, macros: [{ name: 'bind', args: [], from: 'Bola Attack', row: 'attack' }], combat: [
        { group: 'Attack', kind: 'roll', name: 'Bola Attack', target: 50, item: 'Bola', use: 'ranged', ranged: true, range: 10 },
        { group: 'Damage', kind: 'damage', name: 'Bola Damage', n: 0, sides: 0, add: 0, type: '', mult: 1, item: 'Bola' }],
        held: { primary: 'Bola', off: '' }, holdable: [{ name: 'Bola', hands: 1 }] };
    const st = duel(ash, plain('bo'), 5);
    shoot(st, 'Bola', 10);
    assert.ok(by(st, 'bo').conditions.some(c => c.name === 'Rooted'), logOf(st));
    assert.equal(by(st, 'bo').hp, 10);
});

test('the player\'s form: Weapon lists only what is in hand; Swap held lists the rest; Reload the weapons with shots; the in-hand bar shows loaded and ammo', async () => {
    const { inHandBar, playerView } = await import('../../src/ui/views/player.js');
    const a = shooter('ash', 'Longbow', 'minor');
    a.combat.push({ group: 'Attack', kind: 'roll', name: 'Dagger Attack', target: 40, item: 'Dagger', use: 'melee' },
        { group: 'Attack', kind: 'roll', name: 'Longbow Attack', target: 50, item: 'Longbow', use: 'ranged', ranged: true, range: 50, ammo: [{ item: 'Arrows', per: 1, left: 3 }] });
    a.combat.splice(0, 1);
    a.holdable.push({ name: 'Dagger', hands: 1 });
    const st = duel(a, plain('bo'), 20);
    const ash = by(st, 'ash');
    const bar = inHandBar(st, ash);
    assert.match(bar, /In hand/);
    assert.match(bar, /Longbow<\/b> 1\/1 loaded · 3 Arrows/);
    const opts = (action) => [...playerView(st, { actor: 'ash', action, target: 'bo' }).matchAll(/data-form="weapon">([\s\S]*?)<\/select>/g)].map(m => [...m[1].matchAll(/<option[^>]*>([^<]*)</g)].map(x => x[1])).flat();
    assert.ok(opts('attack').some(x => /^Longbow Attack/.test(x)));
    assert.ok(!opts('attack').some(x => /^Dagger/.test(x)), 'not in hand: not a Weapon choice');
    assert.ok(!opts('attack').some(x => /loaded|Arrows/.test(x)), 'no ammo text in the weapon list');
    assert.deepEqual(opts('swap').filter(Boolean), ['Dagger Attack']);
    assert.ok(opts('reload').some(x => /^Longbow Attack · 1\/1 loaded/.test(x)));
});

/** A bow that shoots the ammo type "arrow": `choices` the carried arrows ({ item, left, dmg, macros }), `item` the loaded one. */
const archer = (name, item, choices) => {
    const s = shooter(name, 'Longbow', 'minor');
    const ammo = [{ type: 'arrow', item, per: 1, left: choices.find(c => c.item === item)?.left || 0, choices: choices.map(c => ({ mod: 0, dmg: 0, ...c })) }];
    s.combat[0] = { ...s.combat[0], ammo };
    s.combat[1] = { ...s.combat[1], add: 1 + (choices.find(c => c.item === item)?.dmg || 0) };
    return s;
};
const FIRE = { item: 'Fire arrows', left: 2, dmg: 2, macros: [{ name: 'burn', arg: '', args: [] }] };

test('ammo types: the bow is loaded with the picked arrows; Reload loads another kind, with its damage and effects', () => {
    const st = duel(archer('ash', 'Arrows', [{ item: 'Arrows', left: 5 }, FIRE]), plain('bo'), 20);
    const ash = by(st, 'ash');
    const bow = ash.weapons.find(w => w.name === 'Longbow Attack');
    assert.equal(bow.ammo.item, 'Arrows');
    assert.deepEqual(ash.pools.filter(p => p.kind === 'ammo').map(p => [p.name, p.cur]), [['Arrows', 5], ['Fire arrows', 2]]);
    assert.equal(bow.damage.add, 1);
    shoot(st, 'Longbow', 30, 3);
    assert.equal(ash.pools.find(p => p.name === 'Arrows').cur, 4, 'a shot uses the loaded arrows');
    nextTurn(st);
    st.turnLog = [];
    playerAction(st, { actor: 'ash', action: 'reload', weapon: 'Longbow Attack', ammo: 'Fire arrows' });
    assert.match(logOf(st), /ash reloads Longbow Attack with Fire arrows/);
    assert.equal(bow.ammo.item, 'Fire arrows');
    assert.equal(bow.damage.add, 3, 'the fire arrows\' +2 damage');
    assert.ok(bow.hb?.condition?.length > 0 && bow.keywords.includes('burn'), 'burn on the shot');
    assert.ok(!bow.ammo.hbBase.condition, 'not on the bow itself');
    assert.equal(ash.lastAmmoOf.Longbow, 'Fire arrows', 'remembered for the next Reload');
    shoot(st, 'Longbow', 30, 3, 99);
    assert.equal(ash.pools.find(p => p.name === 'Fire arrows').cur, 1);
    assert.equal(ash.pools.find(p => p.name === 'Arrows').cur, 4);
    // back to plain arrows: the +2 goes again
    nextTurn(st);
    playerAction(st, { actor: 'ash', action: 'reload', weapon: 'Longbow Attack', ammo: 'Arrows' });
    assert.equal(bow.damage.add, 1);
    assert.ok(!bow.keywords?.includes('burn'));
    assert.ok(!bow.hb?.condition?.length, 'no burn with plain arrows');
});

test('ammo types: none carried, the bow starts unloaded; Reload with nothing to load is skipped', () => {
    const st = duel(archer('ash', '', []), plain('bo'), 20);
    const bow = by(st, 'ash').weapons.find(w => w.name === 'Longbow Attack');
    assert.equal(bow.loaded, 0);
    assert.match(shoot(st, 'Longbow', 30, 3), /ash Longbow Attack: empty \(Reload it first\) · step skipped/);
    assert.match(reload(st, 'Longbow'), /no arrow left to load/);
});

test('ammo types: the Reload form offers the carried arrows, the last one loaded preselected', async () => {
    const { playerView, normalizeForm, inHandBar } = await import('../../src/ui/views/player.js');
    const st = duel(archer('ash', 'Arrows', [{ item: 'Arrows', left: 5 }, FIRE]), plain('bo'), 20);
    const ash = by(st, 'ash');
    const html = playerView(st, { actor: 'ash', action: 'reload', target: 'bo' });
    const list = /data-form="ammo"[^>]*>([\s\S]*?)<\/select>/.exec(html)?.[1] || '';
    assert.deepEqual([...list.matchAll(/<option[^>]*>([^<]*)</g)].map(x => x[1]), ['Arrows (5)', 'Fire arrows (2)']);
    assert.equal(normalizeForm(st, { actor: 'ash', action: 'reload' }).ammo, 'Arrows');
    ash.lastAmmoOf = { Longbow: 'Fire arrows' };
    assert.equal(normalizeForm(st, { actor: 'ash', action: 'reload' }).ammo, 'Fire arrows', 'the previous pick');
    assert.equal(normalizeForm(st, { actor: 'ash', action: 'reload', ammo: 'Arrows' }).ammo, 'Arrows', 'the player\'s pick stays');
    assert.match(inHandBar(st, ash), /5 Arrows/);
    // unloaded: the bar says so
    const st2 = duel(archer('ash', '', []), plain('bo'), 20);
    assert.match(inHandBar(st2, by(st2, 'ash')), /no arrow loaded/);
});

test('after the fight: the arrows shot and the kind last loaded go back to the sheet', async () => {
    const { spentBack } = await import('../../src/ui/heldBack.js');
    const st = duel(archer('ash', 'Arrows', [{ item: 'Arrows', left: 5 }, FIRE]), plain('bo'), 20);
    const ash = by(st, 'ash');
    ash.npcId = 'ash';
    playerAction(st, { actor: 'ash', action: 'reload', weapon: 'Longbow Attack', ammo: 'Fire arrows' });
    by(st, 'ash').pools.find(p => p.name === 'Fire arrows').cur = 1;
    const calls = [];
    globalThis.window = globalThis.window || {};
    const before = window.NPCBookSheet;
    window.NPCBookSheet = { setItemQty: (...a) => { calls.push(['qty', ...a]); return true; }, setLoadedWith: (...a) => { calls.push(['loaded', ...a]); return true; } };
    try { spentBack(st); } finally { window.NPCBookSheet = before; }
    assert.deepEqual(calls, [['qty', 'ash', 'Fire arrows', 1], ['loaded', 'ash', 'Longbow', 'arrow', 'Fire arrows']]);
});

test('Do it is off for an empty weapon (Unloaded) and for a Reload of a full one (Fully loaded)', async () => {
    const { playerView, weaponBlock } = await import('../../src/ui/views/player.js');
    const doBtn = (st, form) => /<button[^>]*data-act="do"[^>]*>[\s\S]*?<\/button>/.exec(playerView(st, form))?.[0] || '';
    const st = duel(archer('ash', 'Arrows', [{ item: 'Arrows', left: 5 }, FIRE]), plain('bo'), 20);
    const bow = by(st, 'ash').weapons.find(w => w.name === 'Longbow Attack');
    const atk = { actor: 'ash', action: 'attack', target: 'bo', weapon: 'Longbow Attack' };
    const rl = { actor: 'ash', action: 'reload', target: 'bo', weapon: 'Longbow Attack' };
    // loaded 1/1: shoot yes; reload with the same arrows no, with fire arrows yes (switching)
    assert.doesNotMatch(doBtn(st, atk), /disabled/);
    assert.match(doBtn(st, { ...rl, ammo: 'Arrows' }), /disabled[\s\S]*Fully loaded/);
    assert.equal(weaponBlock(st, by(st, 'ash'), { ...rl, ammo: 'Fire arrows' }), null);
    // empty 0/1: shoot no (Unloaded), reload yes
    bow.loaded = 0;
    assert.match(doBtn(st, atk), /disabled[\s\S]*Unloaded/);
    assert.doesNotMatch(doBtn(st, { ...rl, ammo: 'Arrows' }), /disabled/);
    // a 5-shot magazine: 4/5 may reload, 5/5 may not
    bow.shots = 5; bow.loaded = 4;
    assert.equal(weaponBlock(st, by(st, 'ash'), { ...rl, ammo: 'Arrows' }), null);
    bow.loaded = 5;
    assert.equal(weaponBlock(st, by(st, 'ash'), { ...rl, ammo: 'Arrows' }).label, 'Fully loaded');
    // nothing of its type carried: Unloaded, and nothing to load
    const st2 = duel(archer('ash', '', []), plain('bo'), 20);
    assert.match(doBtn(st2, atk), /disabled[\s\S]*Unloaded/);
    assert.equal(weaponBlock(st2, by(st2, 'ash'), rl).label, 'No arrow to load');
});

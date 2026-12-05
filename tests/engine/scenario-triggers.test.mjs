import { packFor } from '../../src/engine/system.js';
// Reactions and home-brew callbacks at every stage, condition forms, concentration, countdowns, summons, auto-hit
// conditions and armor on damage tracks. Every behavior here comes from rule data in the test, none from the engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { normalizePack } from '../../../RollDice/src/system/packs.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { attack, applyDamage, execStep } from '../../src/engine/resolve.js';
import { putCondition, conditions } from '../../src/engine/effects.js';
import { inReach } from '../../src/engine/geometry.js';
import { tickCountdowns, startCountdown, addCombatant } from '../../src/engine/scenario.js';
import { hooks, on } from '../../src/engine/hooks.js';
import { buildPrompt } from '../../src/llm/prompt.js';
import { parseReply } from '../../src/llm/parse.js';
import { setReview, runPlan } from '../../src/engine/turns.js';
import { GENERIC_D20 } from '../../../RollDice/tests/fixtures/packs.mjs';

const D20 = normalizePack({ id: 'd20-trig', base: GENERIC_D20 });
const CLASSIC = packFor(normalizeRules({}), 'classic-3d6');

const hero = (over = {}) => ({
    key: 'npc-book-sheet:kara', sourceId: 'npc-book-sheet', name: 'Kara (you)', hp: 20, move: 6, speed: 6, ac: 12,
    attrs: { Str: 10, Dex: 10, Con: 10, Will: 14 },
    combat: [
        { group: 'Attack', name: 'Mace Attack', target: 5 },
        { group: 'Damage', kind: 'damage', name: 'Mace Damage', n: 0, sides: 6, add: 6, type: 'bludgeoning' },
    ],
    ...over,
});
const foe = (over = {}) => ({
    key: 'npc-book-sheet:ogre', sourceId: 'npc-book-sheet', name: 'Ogre', hp: 30, move: 6, speed: 5, ac: 12, dr: 0,
    attrs: { Str: 10, Dex: 10, Con: 10, Will: 10 },
    combat: [{ group: 'Attack', name: 'Club Attack', target: 4 }, { group: 'Damage', kind: 'damage', name: 'Club Damage', n: 0, sides: 6, add: 3, type: 'bludgeoning' }],
    ...over,
});

function fight(rules = {}, { a = hero(), b = foe(), pack = D20, countdowns = [], gap = 1 } = {}) {
    const r = normalizeRules(rules);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: gap },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, r, pack));
    return createCombat({ title: 'T', scene: 'S', combatants, rules: r, pack, first: 'player', countdowns });
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const weapon = (c, name) => c.weapons.find(w => w.name.startsWith(name));
const logText = (st) => st.turnLog.join('\n');

// a Shield-like reaction: +5 to the defense when hit, once a turn, paid with the reaction
const SHIELD = {
    macros: [{ name: 'shield-spell', text: '+5 defense as a reaction when hit', on: [{ name: 'Shield', at: 'hit', reaction: true, perTurn: 1, if: '{MARGIN} < 5', effect: { mod: '5' } }] }],
};

test('reactions: none by default, a ruleset turns a stage on (Shield at "hit" under a passive defense)', () => {
    const ogre = foe({ macros: [{ name: 'shield-spell', args: [], from: 'Shield', row: 'ability' }] });
    // the rules allow no reactions: Shield never fires
    let st = fight(SHIELD, { b: ogre });
    forceDice(14); // 14 + 5 = 19 vs AC 12: hits by 7 (the if: margin < 5 is not met either)
    attack(st, by(st, 'kara'), by(st, 'ogre'), weapon(by(st, 'kara'), 'Mace'), 0);
    clearForcedDice();
    assert.ok(by(st, 'ogre').hp < 30, logText(st));
    // reactions allowed at 'hit': a hit by 2 becomes a miss
    st = fight({ ...SHIELD, reactions: { stages: ['hit'] } }, { b: ogre });
    forceDice(9); // 9 + 5 = 14 vs 12: by 2
    attack(st, by(st, 'kara'), by(st, 'ogre'), weapon(by(st, 'kara'), 'Mace'), 0);
    clearForcedDice();
    assert.equal(by(st, 'ogre').hp, 30, logText(st));
    assert.match(logText(st), /ogre reacts: Shield/);
    assert.match(logText(st), /misses ogre now/);
    // once a turn: the next hit lands
    forceDice(9);
    attack(st, by(st, 'kara'), by(st, 'ogre'), weapon(by(st, 'kara'), 'Mace'), 0);
    clearForcedDice();
    assert.ok(by(st, 'ogre').hp < 30, logText(st));
});

test('home-brew callback "defense": defend with another stat (a Will defense), no engine change', () => {
    // active defense (Classic 3d6: roll under); the ogre defends with Will against everything
    const rules = { hooks: [{ name: 'Will defense', at: 'defense', who: 'self', effect: { defendWith: { stat: 'Will', mod: '0' } } }] };
    const ogre = { key: 'npcbook:ogre', name: 'Ogre', hp: 30, move: 5, dr: 0, attrs: { Will: 14 }, combat: [{ group: 'Melee', name: 'Club', target: 10 }, { kind: 'damage', name: 'Club', n: 1, add: 0, type: 'cr' }, { group: 'Defenses', name: 'Dodge', target: 3 }] };
    const bob = { key: 'npcbook:bob', name: 'Bob (you)', hp: 12, move: 5, dr: 0, combat: [{ group: 'Melee', name: 'Sword', target: 14, note: 'Reach 1' }, { kind: 'damage', name: 'Sword', n: 2, add: 0, type: 'cut' }] };
    const st = fight(rules, { a: bob, b: ogre, pack: CLASSIC });
    forceDice(3, 3, 3, 4, 4, 4); // Bob hits with 9; Will 14 rolls 12: made
    attack(st, by(st, 'bob'), by(st, 'ogre'), weapon(by(st, 'bob'), 'Sword'), 0);
    clearForcedDice();
    assert.match(logText(st), /ogre defends with Will/);
    assert.equal(by(st, 'ogre').hp, 30, logText(st));
});

test('"defended" strike back, "damage" override, "condition" cancel, "declare" cancel', () => {
    // a defense that wins also strikes back
    let st = fight({ hooks: [{ name: 'Riposte', at: 'defended', who: 'self', effect: { strike: { roll: false } } }] }, {
        pack: CLASSIC,
        a: { key: 'npcbook:bob', name: 'Bob (you)', hp: 12, move: 5, dr: 0, combat: [{ group: 'Melee', name: 'Sword', target: 14 }, { kind: 'damage', name: 'Sword', n: 1, add: 0, type: 'cut' }] },
        b: { key: 'npcbook:duelist', name: 'Duelist', hp: 12, move: 5, dr: 0, combat: [{ group: 'Melee', name: 'Rapier', target: 14 }, { kind: 'damage', name: 'Rapier', n: 0, add: 4, type: 'imp' }, { group: 'Defenses', name: 'Parry (Rapier)', target: 16 }] },
    });
    forceDice(3, 3, 3, 3, 3, 3);
    attack(st, by(st, 'bob'), by(st, 'duelist'), weapon(by(st, 'bob'), 'Sword'), 0);
    clearForcedDice();
    assert.match(logText(st), /duelist strikes bob with Rapier/);
    assert.equal(by(st, 'bob').hp, 8, logText(st));

    // damage: halved for a "stoneskin" condition the target has (condition `on`)
    st = fight({ conditions: [{ name: 'stoneskin', turns: 3, on: [{ at: 'damage', who: 'self', effect: { damage: 'floor({DAMAGE} / 2)' } }] }] });
    putCondition(st, null, by(st, 'ogre'), 'stoneskin');
    applyDamage(st, by(st, 'kara'), by(st, 'ogre'), weapon(by(st, 'kara'), 'Mace'));
    assert.equal(by(st, 'ogre').hp, 27, logText(st));

    // condition: a ward that stops being frightened
    st = fight({ conditions: [{ name: 'frightened', turns: 2 }], hooks: [{ name: 'Brave', at: 'condition', who: 'self', only: ['frightened'], effect: { cancel: true } }] });
    putCondition(st, by(st, 'ogre'), by(st, 'kara'), 'frightened');
    assert.equal(conditions(by(st, 'kara')).length, 0, logText(st));

    // declare: a silence that stops abilities only (`only` keyword: the ability kind)
    st = fight({ hooks: [{ name: 'Silence', at: 'declare', who: 'self', only: ['spell'], effect: { cancel: true } }] }, {
        a: hero({ combat: [{ group: 'Abilities', kind: 'roll', name: 'Firebolt', target: 5, ability: 'spell', attack: true, ranged: true, range: 20 }, { group: 'Damage', kind: 'damage', name: 'Firebolt Damage', n: 0, sides: 6, add: 5, type: 'fire', ability: 'spell' }, ...hero().combat] }),
    });
    execStep(st, { actor: 'kara', action: 'attack', target: 'ogre', weapon: 'Firebolt' }, 'player');
    assert.equal(by(st, 'ogre').hp, 30, logText(st));
    assert.match(logText(st), /stopped before it starts/);
});

test('condition forms: Ethereal (a phase) for 1 turn, Enlarged (reach), Shrunk (wound multiplier)', () => {
    const st = fight({ conditions: [
        { name: 'ethereal', turns: 1, phase: 'ethereal' },
        { name: 'enlarged', turns: 10, reach: 1 },
        { name: 'shrunk', turns: 10, woundMult: { bludgeoning: 2 }, woundMultAt: 'all' },
    ] }, { gap: 2 });
    const k = by(st, 'kara'), o = by(st, 'ogre');
    putCondition(st, k, o, 'ethereal');
    applyDamage(st, k, o, weapon(k, 'Mace'));
    assert.equal(o.hp, 30, logText(st));
    o.conditions = [];
    assert.equal(inReach(k, weapon(k, 'Mace'), o), false);
    putCondition(st, k, k, 'enlarged');
    assert.equal(inReach(k, weapon(k, 'Mace'), o), true);
    putCondition(st, k, o, 'shrunk');
    applyDamage(st, k, o, weapon(k, 'Mace'));
    assert.equal(o.hp, 18, logText(st)); // 6 × 2
});

test('concentration: one condition kept up at a time, lost on a failed roll when hurt; endOnDamage', () => {
    const st = fight({
        concentration: { stat: 'Con', dc: 'max(10, floor({DAMAGE} / 2))' },
        conditions: [{ name: 'blessed', turns: 10, concentration: true }, { name: 'hasted', turns: 10, concentration: true }, { name: 'asleep', turns: 10, endOnDamage: true, noActions: true }],
    });
    const k = by(st, 'kara'), o = by(st, 'ogre');
    putCondition(st, k, k, 'blessed');
    putCondition(st, k, k, 'hasted'); // the older one ends
    assert.deepEqual(conditions(k).map(x => x.name), ['hasted']);
    forceDice(2); // Con save: 2 vs DC 10 → fails
    applyDamage(st, o, k, weapon(o, 'Club'));
    clearForcedDice();
    assert.deepEqual(conditions(k).map(x => x.name), [], logText(st));
    putCondition(st, k, o, 'asleep');
    applyDamage(st, k, o, weapon(k, 'Mace'));
    assert.ok(!conditions(o).some(x => x.name === 'asleep'), logText(st));
});

test('countdowns: the LLM sets one at setup ("5 rounds, then it ends"), the engine ends the fight', () => {
    const st = fight({}, { countdowns: [{ text: 'the hostage is shot', turns: 2, end: true }] });
    assert.match(buildPrompt(st), /\[Countdowns\] the hostage is shot in 2 rounds \(the fight ends then\)/);
    tickCountdowns(st);
    assert.notEqual(st.phase, 'over');
    tickCountdowns(st);
    assert.equal(st.phase, 'over');
    assert.equal(st.endedBy, 'the hostage is shot');
    assert.match(logText(st), /Combat over: the hostage is shot/);
});

test('countdowns from the rules and from a trigger; summons join the turn order', () => {
    const wolf = foe({ key: 'npc-book-sheet:wolf', name: 'Wolf', hp: 8 });
    hooks.summon = (name) => (name === 'Wolf' ? wolf : null);
    try {
        const st = fight({
            initiative: { mode: 'stat', stat: 'speed' },
            countdowns: [{ text: 'the pack arrives', turns: 1, summon: { name: 'Wolf', count: 2 } }],
        });
        tickCountdowns(st);
        const ids = st.combatants.map(c => c.id);
        assert.ok(ids.includes('wolf') && ids.includes('wolf#2'), ids.join());
        assert.equal(by(st, 'wolf').side, 'enemy');
        assert.ok(st.init.order.includes('wolf#2'), st.init.order.join());
        // a trigger starts one: a spell that calls an ally in 1 round, for 2 rounds
        startCountdown(st, { text: 'help comes', turns: 1, effect: { summon: { name: 'Wolf', count: 1, side: 'player' } } });
        tickCountdowns(st);
        assert.equal(st.combatants.filter(c => c.name === 'Wolf' && c.side === 'player').length, 1, logText(st));
        // by hand (the fight screen's Add combatant)
        const [x] = addCombatant(st, wolf, { side: 'player', controller: 'user', role: 'party' });
        assert.equal(x.controller, 'user');
        assert.ok(st.init.order.includes(x.id));
    } finally { hooks.summon = null; }
});

test('hits: auto puts its conditions on; armor protects a damage track only when rules.armorTracks lists it', () => {
    const rules = {
        conditions: [{ name: 'marked', turns: 2 }],
        macros: [
            { name: 'mark', attack: { condition: ['marked'] } },
            { name: 'mind', attack: { track: 'Sanity' } },
        ],
    };
    const k = hero({ combat: [...hero().combat, { group: 'Abilities', kind: 'roll', name: 'Mark', target: 5, ability: 'spell', attack: true, ranged: true, range: 20, hits: 'auto' }, { group: 'Damage', kind: 'damage', name: 'Mark Damage', n: 0, sides: 6, add: 1, type: 'force', ability: 'spell' }], macros: [{ name: 'mark', args: [], from: 'Mark', row: 'ability' }, { name: 'mind', args: [], from: 'Mace', row: 'item' }] });
    const o = foe({ dr: 2, resources: [{ name: 'FP', max: 10 }, { name: 'Sanity', max: 10 }] });
    let st = fight(rules, { a: k, b: o });
    execStep(st, { actor: 'kara', action: 'attack', target: 'ogre', weapon: 'Mark' }, 'player');
    assert.ok(conditions(by(st, 'ogre')).some(x => x.name === 'marked'), logText(st));
    // armor on Sanity: none by default
    st = fight(rules, { a: k, b: o, pack: normalizePack({ id: 'd20-soak', base: GENERIC_D20, armor: 'reduce' }) });
    applyDamage(st, by(st, 'kara'), by(st, 'ogre'), weapon(by(st, 'kara'), 'Mace'));
    const san = () => (by(st, 'ogre').pools || []).find(p => p.name === 'Sanity');
    assert.ok(san(), JSON.stringify(by(st, 'ogre').pools));
    const noArmor = san().cur;
    st = fight({ ...rules, armorTracks: ['sanity'] }, { a: k, b: o, pack: normalizePack({ id: 'd20-soak2', base: GENERIC_D20, armor: 'reduce' }) });
    applyDamage(st, by(st, 'kara'), by(st, 'ogre'), weapon(by(st, 'kara'), 'Mace'));
    assert.ok(san().cur > noArmor, `${noArmor} vs ${san().cur}\n${logText(st)}`);
});

test('mixed pools: a modifier per die kind (mods pool_<kind>) and the row\'s own counts, spent symbols at "roll"', () => {
    const plus = [{}, { hit: 1 }, { hit: 1 }, { boon: 1 }, { hit: 1, boon: 1 }, { hit: 2 }];
    const minus = [{}, { miss: 1 }, { miss: 1 }, { bane: 1 }, { miss: 1, bane: 1 }, { miss: 2 }];
    const POOL = normalizePack({
        id: 'pool-trig', base: GENERIC_D20, test: 'over',
        dice: { need: '1', kinds: { good: { die: 6, faces: plus, count: '{VALUE}' }, boost: { die: 6, faces: plus, count: '0' }, bad: { die: 6, faces: minus, count: '1' } } },
        symbols: { total: 'hit', cancel: [['hit', 'miss'], ['boon', 'bane']] },
        crit: { mode: 'none' }, defense: { model: 'passive' },
    });
    const rules = {
        macros: [{ name: 'aided', mods: { pool_boost: '2' } }],
        // two boons left over: the roll gets +1 (a spent advantage)
        hooks: [{ name: 'Spend boons', at: 'roll', who: 'self', if: '{S_BOON} >= 2', effect: { mod: '1' } }],
    };
    const k = hero({ macros: [{ name: 'aided', args: [], from: 'Helped', row: 'trait' }], combat: [{ group: 'Attack', name: 'Blaster Attack', target: 1, pool: { good: 1 } }, { group: 'Damage', kind: 'damage', name: 'Blaster Damage', n: 0, sides: 6, add: 4, type: 'energy' }] });
    const st = fight(rules, { a: k, pack: POOL });
    const rolls = [];
    const off = on('roll', (r) => rolls.push(r));
    try {
        forceDice(4, 4, 4, 1); // good: hit+boon · boost: hit+boon, hit+boon · bad: blank → 3 hits, 3 boons
        attack(st, by(st, 'kara'), by(st, 'ogre'), weapon(by(st, 'kara'), 'Blaster'), 0);
    } finally { off(); clearForcedDice(); }
    assert.deepEqual(rolls[0].kinds, ['good', 'boost', 'boost', 'bad'], logText(st));
    assert.match(logText(st), /kara Spend boons/);
});

test('the LLM sets a new countdown in its reply: it starts when the reply is run, and is not narration', () => {
    const st = fight({});
    st.next = 'enemy';
    const rv = parseReply('NARRATION:\nThe ogre lights the fuse.\n[countdown 2: the powder keg explodes | end]\nPLAN:\nogre attack kara with Club\nREACTIONS:\nnone', st);
    assert.deepEqual(rv.countdowns, [{ text: 'the powder keg explodes', turns: 2, end: true }]);
    assert.ok(!/countdown/.test(rv.narration), rv.narration);
    setReview(st, rv);
    runPlan(st);
    assert.ok(st.countdowns.some(c => c.text === 'the powder keg explodes' && c.effect.endFight), JSON.stringify(st.countdowns));
});

test('RULES.md ritual example: a macro trigger at "cast" starts a countdown; the summon joins the caster\'s side', () => {
    const spirit = foe({ key: 'npc-book-sheet:spirit', name: 'Bound spirit', hp: 5 });
    hooks.summon = (name) => (name === 'Bound spirit' ? spirit : null);
    try {
        const rules = { macros: [{ name: 'ritual', params: ['turns'], text: 'a ritual: done after {turns} rounds', on: [{ name: 'Ritual', at: 'cast', who: 'self', effect: { countdown: { text: 'the ritual is done', turns: '{TURNS}', effect: { summon: { name: 'Bound spirit' } } } } }] }] };
        const k = hero({ macros: [{ name: 'ritual', args: ['2'], arg: '2', from: 'Call Spirit', row: 'ability' }], combat: [{ group: 'Abilities', kind: 'roll', name: 'Call Spirit', target: 5, ability: 'ritual', attack: true, aim: 'self', hits: 'auto' }, ...hero().combat] });
        const st = fight(rules, { a: k });
        execStep(st, { actor: 'kara', action: 'cast', target: 'kara', weapon: 'Call Spirit' }, 'player');
        assert.equal(st.countdowns.length, 1, logText(st));
        tickCountdowns(st); tickCountdowns(st);
        const s = st.combatants.find(c => c.name === 'Bound spirit');
        assert.ok(s && s.side === 'player', logText(st));
    } finally { hooks.summon = null; }
});

test('the roll math shows every modifier by name: posture, conditions, the target\'s, and the passive defense number', () => {
    const rules = { postures: { list: [{ name: 'Standing' }, { name: 'Lying down', mods: { attack: '-4', defense: '-3' } }] }, conditions: [{ name: 'Blessed', mods: { attack: '1' }, turns: 3 }] };
    // roll under (Classic 3d6)
    const bob = { key: 'npcbook:bob', name: 'Bob (you)', hp: 12, move: 5, dr: 0, posture: 'Lying down', combat: [{ group: 'Melee', name: 'Punch', target: 10 }, { kind: 'damage', name: 'Punch', n: 1, add: -2, type: 'cr' }] };
    const gob = { key: 'npcbook:gob', name: 'Goblin', hp: 10, move: 5, dr: 0, combat: [{ group: 'Melee', name: 'Club', target: 10 }, { kind: 'damage', name: 'Club', n: 1, add: 0, type: 'cr' }] };
    let st = fight(rules, { a: bob, b: gob, pack: CLASSIC });
    putCondition(st, null, by(st, 'bob'), 'Blessed');
    forceDice(6, 1, 1);
    attack(st, by(st, 'bob'), by(st, 'goblin'), weapon(by(st, 'bob'), 'Punch'), 0);
    clearForcedDice();
    assert.match(logText(st), /6 \+ 1 \+ 1 = 8 vs 10 \(Punch\) \+ 1 \(Blessed\) - 4 \(lying down\) = 7 · failure by 1/, logText(st));
    // roll over with a passive defense: the bonus and the target's number, each by its parts
    st = fight(rules, { b: foe({ posture: 'Lying down' }) });
    forceDice(10);
    attack(st, by(st, 'kara'), by(st, 'ogre'), weapon(by(st, 'kara'), 'Mace'), 0);
    clearForcedDice();
    assert.match(logText(st), /10 \+ 5 = 15 vs AC 12 \(ogre\) - 3 \(lying down\) = 9/, logText(st));
});

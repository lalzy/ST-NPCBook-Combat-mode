// Batch 15 Core changes in a fight (newchanges.md): scrolls and wands need their traits (Booksmart, You're a wizard
// Harry!: the effects' `needs`), Makes your teeth go gray (critDice on a ranged pierce torso hit), Not my table!
// (critRange), only cut (and bites) dismember, a piercing critical in the torso ×2 (critMult), severed-bleed (onSever
// effects), Awesome Beast's limbs are never severed (noSever). Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { conditions } from '../../src/engine/effects.js';
import { bindFight } from '../../src/engine/vars.js';
import { locationWound } from '../../src/engine/wounds.js';
import { locationList } from '../../src/engine/locations.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const trait = (name, args = [], from = 'Trait') => ({ name, args, from, row: 'trait' });
/** A soldier with these effects; no reactions unless asked (parry, dodge are the soldier's). */
const plain = (name, macros = [], o = {}) => { const s = soldier(name, o); return { ...s, hp: 40, macros: [...(o.reactions ? s.macros : []), ...macros] }; };
/** A soldier whose weapon is `item` (damage type `type`, ranged or melee) at skill `skill`. */
const armed = (name, item, type, { ranged = false, skill = 50, macros = [] } = {}) => {
    const s = plain(name, macros);
    return { ...s,
        rollables: [{ group: 'Skills & spells', name: item, target: skill }],
        combat: [
            { group: 'Attack', kind: 'roll', name: `${item} Attack`, target: skill, item, use: ranged ? 'ranged' : 'melee', ...(ranged ? { ranged: true, range: 50 } : { reach: 1 }) },
            { group: 'Damage', kind: 'damage', name: `${item} Damage`, n: 1, sides: 6, add: 0, type, mult: 1, item },
        ],
        held: { primary: item, off: '' }, holdable: [{ name: item, hands: ranged ? 2 : 1 }] };
};
const withAbility = (ch, name, effects) => ({ ...ch, macros: [...ch.macros, ...effects.map(([e, args = []]) => ({ name: e, args, from: name, row: 'ability' }))],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 90, ability: 'spell', attack: true, use: 'ranged', aim: 'self', range: 20, hits: 'auto' }] });

function fight(a, b, dist = 1) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds([{ name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 }, { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: dist }]);
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    bindFight(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return st.turnLog.join('\n'); };
const shoot = (st, ...dice) => act(st, { action: 'attack', target: 'bo', weapon: 'Bow Attack' }, ...dice);

// ── scrolls and wands ──
test('a scroll needs Booksmart (read-scrolls) and a wand You\'re a wizard Harry! (wield-wands): without the trait it can\'t be used', () => {
    const scroll = (macros) => withAbility(plain('ash', macros), 'Mend (scroll)', [['scroll'], ['heal', ['1d6']]]);
    let st = fight(scroll([]), plain('bo'));
    let log = act(st, { action: 'cast', target: 'ash', weapon: 'Mend (scroll)' }, 3);
    assert.match(log, /can't be used \(scroll: ash needs read-scrolls\)/, log);
    st = fight(scroll([trait('read-scrolls', [], 'Booksmart')]), plain('bo'));
    log = act(st, { action: 'cast', target: 'ash', weapon: 'Mend (scroll)' }, 3);
    assert.doesNotMatch(log, /can't be used/, log);
    const wand = (macros) => withAbility(plain('ash', macros), 'Spark (wand)', [['wand'], ['heal', ['1d6']]]);
    st = fight(wand([trait('read-scrolls', [], 'Booksmart')]), plain('bo'));
    log = act(st, { action: 'cast', target: 'ash', weapon: 'Spark (wand)' }, 3);
    assert.match(log, /can't be used \(wand: ash needs wield-wands\)/, log);
    st = fight(wand([trait('wield-wands', [], "You're a wizard Harry!")]), plain('bo'));
    log = act(st, { action: 'cast', target: 'ash', weapon: 'Spark (wand)' }, 3);
    assert.doesNotMatch(log, /can't be used/, log);
});

// ── Makes your teeth go gray ──
test('Makes your teeth go gray: a ranged pierce hit on the torso rolls 4d100 more; a 01 among them makes it a critical (×2 on top: an organ)', () => {
    const archer = (macros = []) => armed('ash', 'Bow', 'pierce', { ranged: true, macros });
    let st = fight(archer([trait('torso-shot', ['4'], 'Makes your teeth go gray')]), plain('bo'), 10);
    // hit (30), four more rolls (one is a 01): critical; 2d6 (3 + 3) = 6, ×2 at the torso = 12
    let log = shoot(st, 30, 50, 60, 1, 70, 3, 3);
    assert.match(log, /a chance at a critical, 4 more rolls: 50, 60, 1, 70 → critical success/, log);
    assert.equal(by(st, 'bo').hp, 28, log);
    // no 01 among them: a plain hit, 1d6
    st = fight(archer([trait('torso-shot', ['4'], 'Makes your teeth go gray')]), plain('bo'), 10);
    log = shoot(st, 30, 50, 60, 70, 80, 3);
    assert.match(log, /→ no critical/, log);
    assert.equal(by(st, 'bo').hp, 37, log);
    // not on the torso (an aimed leg), or not ranged (a spear), or not pierce: no extra rolls
    st = fight(archer([trait('torso-shot', ['4'], 'Makes your teeth go gray')]), plain('bo'), 10);
    log = act(st, { action: 'attack', target: 'bo', weapon: 'Bow Attack', location: 'left leg' }, 10, 3);
    assert.doesNotMatch(log, /a chance at a critical/, log);
    st = fight(armed('ash', 'Spear', 'pierce', { macros: [trait('torso-shot', ['4'])] }), plain('bo'));
    log = act(st, { action: 'attack', target: 'bo', weapon: 'Spear Attack' }, 30, 3);
    assert.doesNotMatch(log, /a chance at a critical/, log);
    st = fight(armed('ash', 'Sling', 'blunt', { ranged: true, macros: [trait('torso-shot', ['4'])] }), plain('bo'), 10);
    log = act(st, { action: 'attack', target: 'bo', weapon: 'Sling Attack' }, 30, 3);
    assert.doesNotMatch(log, /a chance at a critical/, log);
});

// ── Not my table! ──
test('Not my table! (crit-range 1): a 02 is a critical success; with Makes your teeth go gray a 02 in the 4d100 counts too', () => {
    let st = fight(armed('ash', 'Sword', 'cut', { macros: [trait('crit-range', ['1'], 'Not my table!')] }), plain('bo'));
    let log = act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 2, 3, 3);
    assert.match(log, /critical success \(its critical range is 1 wider\)/, log);
    assert.equal(by(st, 'bo').hp, 34, log); // 2d6 = 6, cut: no organ ×2
    st = fight(armed('ash', 'Sword', 'cut'), plain('bo'));
    log = act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 2, 3);
    assert.doesNotMatch(log, /critical/i, log);
    st = fight(armed('ash', 'Bow', 'pierce', { ranged: true, macros: [trait('torso-shot', ['4']), trait('crit-range', ['1'])] }), plain('bo'), 10);
    log = shoot(st, 30, 50, 2, 60, 70, 3, 3);
    assert.match(log, /→ critical success/, log);
});

test('a critical its effects made is not stopped by a reaction either (the reactions ask {CRIT} < 1)', () => {
    const st = fight(armed('ash', 'Sword', 'cut', { macros: [trait('crit-range', ['1'])] }), plain('bo', [], { reactions: true }));
    const log = act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 2, 3, 3);
    assert.doesNotMatch(log, /reacts/, log);
    assert.equal(by(st, 'bo').hp, 34, log);
});

// ── a piercing critical in the torso ──
test('a piercing critical in the torso does ×2 (an organ pierced); a cutting or blunt one does not', () => {
    let st = fight(armed('ash', 'Spear', 'pierce'), plain('bo'));
    let log = act(st, { action: 'attack', target: 'bo', weapon: 'Spear Attack' }, 1, 3, 3);
    assert.match(log, /critical pierce at the torso: ×2/, log);
    assert.equal(by(st, 'bo').hp, 28, log);
    st = fight(armed('ash', 'Mace', 'blunt'), plain('bo'));
    log = act(st, { action: 'attack', target: 'bo', weapon: 'Mace Attack' }, 1, 3, 3);
    assert.equal(by(st, 'bo').hp, 34, log);
    // not critical: no ×2
    st = fight(armed('ash', 'Spear', 'pierce'), plain('bo'));
    log = act(st, { action: 'attack', target: 'bo', weapon: 'Spear Attack' }, 30, 3);
    assert.equal(by(st, 'bo').hp, 37, log);
});

// ── only cut dismembers; severed-bleed ──
test('only cut dismembers: a blunt or piercing critical aimed at an arm cripples it; a cutting one severs it and it bleeds (severed-bleed)', () => {
    for (const [item, type] of [['Mace', 'blunt'], ['Spear', 'pierce']]) {
        const st = fight(armed('ash', item, type, { skill: 99 }), plain('bo'));
        const log = act(st, { action: 'attack', target: 'bo', weapon: `${item} Attack`, location: 'off arm' }, 1, 6, 6);
        assert.notEqual(by(st, 'bo').wounds?.['off arm']?.state, 'severed', log);
        assert.ok(!conditions(by(st, 'bo')).some(c => c.name === 'Severed limb'), log);
    }
    const st = fight(armed('ash', 'Axe', 'cut', { skill: 99 }), plain('bo'));
    const log = act(st, { action: 'attack', target: 'bo', weapon: 'Axe Attack', location: 'off arm' }, 1, 1, 1);
    assert.equal(by(st, 'bo').wounds['off arm'].state, 'severed', log);
    assert.ok(conditions(by(st, 'bo')).some(c => c.name === 'Severed limb'), log);
});

test('a blunt hit of far more than twice the Limb Health on a leg cripples it, never severs it; a cutting one does (and it bleeds)', () => {
    const st = fight(plain('ash'), plain('bo'));
    const bo = by(st, 'bo');
    const leg = locationList(st, bo).find(l => l.name === 'left leg');
    locationWound(st, bo, leg, 99, { name: 'Maul', damage: { type: 'blunt' } }, 99);
    assert.equal(bo.wounds['left leg'].state, 'crippled');
    locationWound(st, bo, leg, 99, { name: 'Axe', damage: { type: 'cut' } }, 99);
    assert.equal(bo.wounds['left leg'].state, 'severed');
    assert.ok(conditions(bo).some(c => c.name === 'Severed limb'));
    // a bite severs like a cut (the bite tag on a piercing attack)
    const st2 = fight(plain('ash'), plain('bo'));
    const bo2 = by(st2, 'bo');
    const leg2 = locationList(st2, bo2).find(l => l.name === 'left leg');
    locationWound(st2, bo2, leg2, 99, { name: 'Bite (Wolf)', damage: { type: 'pierce' }, keywords: ['bite'] }, 99);
    assert.equal(bo2.wounds['left leg'].state, 'severed');
});

// ── Awesome Beast ──
test('Awesome Beast (no-sever): a cutting critical aimed at its arm cripples it (useless) but never severs it', () => {
    const st = fight(armed('ash', 'Axe', 'cut', { skill: 99 }), plain('bo', [trait('no-sever', [], 'Awesome Beast')]));
    const log = act(st, { action: 'attack', target: 'bo', weapon: 'Axe Attack', location: 'off arm' }, 1, 1, 1);
    assert.match(log, /bo's off arm can't be severed/, log);
    assert.equal(by(st, 'bo').wounds['off arm'].state, 'crippled', log);
    assert.ok(!conditions(by(st, 'bo')).some(c => c.name === 'Severed limb'), log);
});

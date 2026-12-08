// The balance pass (CORE-RULES-2.md): Resurrect is rolled (a failure is Beyond Return), the Maw's awesome beast at 60
// down to 30, a school's signature (+1 die on the main roll), Meteors 2d6 under the open sky, the Russian Doll's
// shell (whole again, shed by choice), the war god's scars, Wrath of the Heavens. Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { conditions, nameMatches } from '../../src/engine/effects.js';
import { killNow, afterHpChange } from '../../src/engine/resolve.js';
import { immuneToCondition } from '../../src/engine/homebrew.js';
import { formulaVars } from '../../src/core/formula.js';
import { bindFight } from '../../src/engine/vars.js';
import { hooks } from '../../src/engine/hooks.js';
import { spentBack } from '../../src/ui/heldBack.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const fx = (name, args = [], from = 'Trait') => ({ name, args, from, row: 'trait' });
const plain = (name, macros = [], opts = {}) => ({ ...soldier(name, opts), macros });
const spell = (ch, name, effect, args, row = {}) => ({ ...ch, macros: [...ch.macros, ...(Array.isArray(effect) ? effect : [[effect, args]]).map(([n, a]) => ({ name: n, args: a, from: name, row: 'ability' }))],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 90, ability: 'spell', attack: true, use: 'ranged', aim: 'any', range: 20, hits: 'auto', cost: 1, resource: 'Fatigue', ...row }] });

/** ash (the player's) and its ally cy against bo. */
function fight(list, o = {}) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds(list.map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack, terrain: o.terrain ?? 'outside' });
    startPlayerTurn(st);
    bindFight(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return st.turnLog.join('\n'); };

const RES = { hits: 'direct', aim: 'any', range: 1 };

test('Resurrect: rolled like any spell; made, the dead ally lives again', () => {
    const st = fight([[spell(plain('ash'), 'Resurrect', 'resurrect', ['0.25'], RES), 'player', 0], [plain('cy'), 'player', 1], [plain('bo'), 'enemy', 10]]);
    killNow(st, by(st, 'cy'), 'test');
    const log = act(st, { action: 'cast', target: 'cy', weapon: 'Resurrect' }, 5);
    assert.equal(by(st, 'cy').status, 'ok', log);
});

test('Resurrect failed: Beyond Return for good, nothing raises it again, the trait goes to the sheet', () => {
    const st = fight([[spell(plain('ash'), 'Resurrect', 'resurrect', ['0.25'], RES), 'player', 0], [plain('cy'), 'player', 1], [plain('bo'), 'enemy', 10]]);
    const cy = by(st, 'cy');
    cy.npcId = 'cy';
    killNow(st, cy, 'test');
    let log = act(st, { action: 'cast', target: 'cy', weapon: 'Resurrect' }, 100); // the spell curve (2 × skill + 10) caps at 99: only 100 fails it
    assert.equal(cy.status, 'dead', log);
    assert.equal(cy.noReturn, true, log);
    assert.deepEqual(cy.gainedTraits, ['Beyond Return']);
    assert.match(log, /lost for good/, log);
    st.turnNo = (Number(st.turnNo) || 0) + 1; by(st, 'ash').actionsUsed = 0; startPlayerTurn(st);
    log = act(st, { action: 'cast', target: 'cy', weapon: 'Resurrect' }, 5);
    assert.equal(cy.status, 'dead', log);
    // End & send summary: the sheet gets the trait
    const calls = [];
    window.NPCBookSheet = { applyChanges: (id, ch) => { calls.push([id, ch]); return { ok: true }; } };
    try { spentBack(st); } finally { delete window.NPCBookSheet; }
    assert.ok(calls.some(([id, ch]) => id === 'cy' && ch.traits?.add?.includes('Beyond Return')), JSON.stringify(calls));
});

test('Beyond Return (no-resurrect) on the sheet: a later resurrection does nothing, even a made one', () => {
    const st = fight([[spell(plain('ash'), 'Resurrect', 'resurrect', ['0.25'], RES), 'player', 0], [plain('cy', [fx('no-resurrect', [], 'Beyond Return')]), 'player', 1], [plain('bo'), 'enemy', 10]]);
    killNow(st, by(st, 'cy'), 'test');
    const log = act(st, { action: 'cast', target: 'cy', weapon: 'Resurrect' }, 5);
    assert.equal(by(st, 'cy').status, 'dead', log);
    assert.match(log, /beyond return/, log);
});

test('the Maw: an awesome beast once it reaches 60 Health, until it falls to 30', () => {
    const st = fight([[plain('ash'), 'player', 0], [plain('bo', [fx('ancient-maw', ['60', '30'], 'Maw')]), 'enemy', 1]]);
    const bo = by(st, 'bo');
    const beast = () => immuneToCondition(bo, 'Frozen', formulaVars(bo), nameMatches);
    const set = (hp) => { const was = bo.hp; bo.maxHp = Math.max(bo.maxHp, hp); bo.hp = hp; afterHpChange(st, bo, was); };
    set(50);
    assert.equal(beast(), false, '50: not yet');
    set(60);
    assert.equal(beast(), true, '60: gained');
    assert.equal(formulaVars(bo).LATCH_ANCIENT_MAW, 1);
    set(40);
    assert.equal(beast(), true, '40: kept (lost only at 30)');
    set(30);
    assert.equal(beast(), false, '30: lost');
    set(50);
    assert.equal(beast(), false, '50 again: not back until 60');
});

test('Signature school: one more of the spell\'s own element die; Glacial Spike\'s second part gets none', () => {
    const sig = fx('signature-school', ['Cold Magic'], 'Signature School (Cold)');
    const spike = (macros) => spell(plain('ash', macros), 'Glacial Spike', [['damage', ['1d6', 'cold']], ['damage', ['2d6', 'pierce']]], null, { skillName: 'Cold Magic', hits: 'direct', aim: 'enemy' });
    let st = fight([[spike([sig]), 'player', 0], [plain('bo'), 'enemy', 5]]);
    by(st, 'bo').hp = 200; by(st, 'bo').maxHp = 200;
    let log = act(st, { action: 'cast', target: 'bo', weapon: 'Glacial Spike' }, 5, 1, 1, 1, 1, 1, 1, 1, 1);
    assert.match(log, /Damage 2d6 cold/, log);
    assert.match(log, /Damage 2d6 pierce/, log);
    // without the signature: one cold die
    st = fight([[spike([]), 'player', 0], [plain('bo'), 'enemy', 5]]);
    by(st, 'bo').hp = 200; by(st, 'bo').maxHp = 200;
    log = act(st, { action: 'cast', target: 'bo', weapon: 'Glacial Spike' }, 5, 1, 1, 1, 1, 1, 1, 1, 1);
    assert.match(log, /Damage 1d6 cold/, log);
    assert.match(log, /Damage 2d6 pierce/, log);
});

test('Signature school on a volley: one more strike die (Meteors 2d6 → 3d6); each strike its own damage', () => {
    const sig = fx('signature-school', ['Fire Magic'], 'Signature School (Fire)');
    const met = (macros) => spell(plain('ash', macros), 'Meteors', [['damage', ['1d6', 'fire']], ['meteors', ['2d6', '0']]], null, { skillName: 'Fire Magic' });
    let st = fight([[met([sig]), 'player', 0], [plain('bo'), 'enemy', 5]]);
    by(st, 'bo').hp = 500; by(st, 'bo').maxHp = 500;
    let log = act(st, { action: 'cast', target: 'bo', weapon: 'Meteors' }, 2, 2, 2);
    assert.match(log, /Meteors: 6 strikes/, log);
    st = fight([[met([]), 'player', 0], [plain('bo'), 'enemy', 5]]);
    by(st, 'bo').hp = 500; by(st, 'bo').maxHp = 500;
    log = act(st, { action: 'cast', target: 'bo', weapon: 'Meteors' }, 2, 2, 2);
    assert.match(log, /Meteors: 4 strikes/, log);
});

test('Signature school on a summon: what it brings in has one more damage die', () => {
    const sig = fx('signature-school', ['Primal Magic'], 'Signature School (Primal)');
    const wolf = { ...soldier('Wolf'), key: 'wolf', name: 'Wolf' };
    hooks.summon = (name) => (name === 'Wolf' ? wolf : null);
    try {
        const st = fight([[spell(plain('ash', [sig]), 'Call Wolf', 'summon', ['Wolf', '1', '3'], { skillName: 'Primal Magic', aim: 'self', range: 0 }), 'player', 0], [plain('bo'), 'enemy', 5]]);
        const log = act(st, { action: 'cast', target: 'ash', weapon: 'Call Wolf' }, 5);
        const w = st.combatants.find(c => /wolf/i.test(c.id));
        assert.ok(w, log);
        assert.equal(w.ownDice, 1, log);
    } finally { hooks.summon = null; }
});

test('Meteors and Wrath of the Heavens need the open sky: inside, nothing happens and nothing is paid', () => {
    const met = spell(plain('ash'), 'Meteors', [['meteors', ['2d6', '0']], ['outdoors', []]], null, { skillName: 'Fire Magic', cost: 8 });
    const st = fight([[met, 'player', 0], [plain('bo'), 'enemy', 5]], { terrain: 'inside' });
    const fp = by(st, 'ash').fp;
    const log = act(st, { action: 'cast', target: 'bo', weapon: 'Meteors' }, 2, 2);
    assert.doesNotMatch(log, /strikes/, log);
    assert.equal(by(st, 'ash').fp, fp, log);
});

test('Wrath of the Heavens: bolts at random, metal armor first, then metal in hand; nothing spares its own side', () => {
    const wrath = spell(plain('ash', [fx('spare-allies', ['*'], 'Controlled Chaos')]), 'Wrath of the Heavens', [['damage', ['3d6', 'shock']], ['heaven-wrath', ['3']]], null, { skillName: 'Shock Magic', aim: 'self', range: 0 });
    const st = fight([[wrath, 'player', 0], [plain('cy'), 'player', 1], [plain('bo'), 'enemy', 40], [plain('di'), 'enemy', 80]]);
    for (const c of st.combatants) { c.hp = 500; c.maxHp = 500; c.armor = []; c.held = []; }
    // only cy (an ally, near) wears metal: every bolt goes to it
    by(st, 'cy').armor = [{ name: 'Plate', dr: 0, tags: ['metal'] }];
    let log = act(st, { action: 'cast', target: 'ash', weapon: 'Wrath of the Heavens' }, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1);
    assert.match(log, /3 strikes fall at random/, log);
    assert.equal((log.match(/strikes cy/g) || []).length, 3, log);
    assert.ok(by(st, 'cy').hp < 500, log);
    // nobody in metal armor: metal in hand next (bo, far away: no range limit)
    by(st, 'cy').armor = [];
    by(st, 'bo').itemTags = { sword: ['metal'] }; by(st, 'bo').held = ['Sword'];
    st.turnNo = (Number(st.turnNo) || 0) + 1; by(st, 'ash').actionsUsed = 0; startPlayerTurn(st);
    log = act(st, { action: 'cast', target: 'ash', weapon: 'Wrath of the Heavens' }, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1);
    assert.equal((log.match(/strikes bo/g) || []).length, 3, log);
});

test('Russian Doll: the shell breaks and the doll inside is whole again; shedding by choice does the same, once', () => {
    const doll = (extra = []) => plain('ash', [fx('nesting-shell', [], 'Matryoshka'), ...extra]);
    // by choice
    const shed = spell(doll(), 'Shed Shell', 'shed-shell', [], { aim: 'self', range: 0, cost: 0 });
    const st = fight([[shed, 'player', 0], [plain('bo'), 'enemy', 5]]);
    const ash = by(st, 'ash');
    ash.wounds = { 'off arm': { state: 'severed' } };
    let log = act(st, { action: 'cast', target: 'ash', weapon: 'Shed Shell' }, 5);
    assert.ok(conditions(ash).some(c => c.name === 'Nested'), log);
    assert.equal(ash.hp, Math.floor(ash.maxHp / 2), log);
    assert.ok(!ash.wounds['off arm'], log);
    // the shell is gone: dropping to 0 now is not saved by it
    ash.hp = 1;
    const was = ash.hp; ash.hp = -1; ash.status = 'down';
    afterHpChange(st, ash, was);
    assert.notEqual(ash.status, 'ok');
    // at 0 HP with the shell still on: it splits open, whole again
    const st2 = fight([[doll(), 'player', 0], [plain('bo'), 'enemy', 1]]);
    const a2 = by(st2, 'ash');
    a2.wounds = { 'right leg': { state: 'crippled' } };
    killNow(st2, a2, 'test');
    log = st2.turnLog.join('\n');
    assert.equal(a2.status, 'ok', log);
    assert.ok(!a2.wounds['right leg'], log);
});

test('War god incarnate: risen from its own death, its lost limbs stay lost; nothing regrows them', () => {
    const st = fight([[plain('ash', [fx('no-regrow', [], 'War God Incarnate')]), 'player', 0], [plain('bo'), 'enemy', 1]]);
    const ash = by(st, 'ash');
    ash.wounds = { 'off arm': { state: 'severed' } };
    const C = normalizeRules({ ...CORE_RULES, macros: CORE_EFFECTS }).conditions.find(c => c.name === 'War-god incarnation');
    assert.equal(C.keepWounds, true);
    assert.equal(C.refresh, true);
    // regrow does nothing
    const healer = spell(plain('cy'), 'Regrow', 'regrow', [], { aim: 'any', range: 5 });
    const st2 = fight([[healer, 'player', 0], [plain('ash2', [fx('no-regrow', [], 'War God Incarnate')]), 'player', 1], [plain('bo'), 'enemy', 9]]);
    const a2 = by(st2, 'ash2');
    a2.wounds = { 'off arm': { state: 'severed' } };
    st2.turnLog = []; forceDice(5); playerAction(st2, { actor: 'cy', action: 'cast', target: 'ash2', weapon: 'Regrow' }); clearForcedDice();
    assert.equal(a2.wounds['off arm']?.state, 'severed', st2.turnLog.join('\n'));
});

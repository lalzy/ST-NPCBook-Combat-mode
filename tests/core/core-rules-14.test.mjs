// Batch 14 Core changes in a fight (CORE-RULES-2.md): The Ritual and Divinity (hidden traits), the stages 'resolved' and
// 'summoned', the signal effect, Lichdom / Ascension (keepOwn, refresh). Every name here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRules } from '../../src/core/rules.js';
import { buildCombatant, assignIds } from '../../src/engine/combatants.js';
import { createCombat } from '../../src/engine/state.js';
import { startPlayerTurn, playerAction } from '../../src/engine/turns.js';
import { forceDice, clearForcedDice } from '../setup-system.mjs';
import { conditions, putCondition } from '../../src/engine/effects.js';
import { killNow } from '../../src/engine/resolve.js';
import { canPay, leftOf } from '../../src/engine/economy.js';
import { hooks, on } from '../../src/engine/hooks.js';
import { bindFight } from '../../src/engine/vars.js';
import { macroSummary } from '../../src/engine/homebrew.js';
import { CORE_RULES, CORE_EFFECTS } from '../../src/core/core.js';
import { CORE_D100, normalizePack } from '../../../RollDice/src/system/packs.js';
import { soldier } from '../core-sim.mjs';

const plain = (name, macros = []) => ({ ...soldier(name), macros });
const ability = (ch, name, effects, row = {}) => ({ ...ch, macros: [...ch.macros, ...effects.map(([e, args = []]) => ({ name: e, args, from: name, row: 'ability' }))],
    combat: [...ch.combat, { group: 'Abilities', kind: 'roll', name, target: 80, ability: 'spell', attack: true, use: 'ranged', aim: 'self', range: 20, hits: 'auto', ...row }] });
const ritual = { name: 'the-ritual', args: [], from: 'The Ritual', row: 'trait', hidden: true };

function setup(list) {
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds(list.map(([ch, side, pos]) => ({ name: ch.name, ch, side, controller: side === 'player' ? 'user' : 'llm', pos })));
    const st = createCombat({ title: 'Test', combatants: entries.map(e => buildCombatant(e.ch, e, rules, pack)), rules, first: 'player', pack });
    startPlayerTurn(st);
    bindFight(st);
    return st;
}
const by = (st, id) => st.combatants.find(c => c.id === id);
const act = (st, step, ...dice) => { st.turnLog = []; forceDice(...dice); playerAction(st, { actor: 'ash', ...step }); clearForcedDice(); return st.turnLog.join('\n'); };
const zombie = { ...plain('Zombie'), name: 'Zombie', race: 'Zombie' };
const caster = () => ability(plain('ash', [ritual]), 'All Life Must End', [['burst-others', ['30']], ['end-life'], ['unsparing']], { target: 90, hits: 'roll', resist: 'Acuity' });
const foes = (n, extra = []) => Array.from({ length: n }, (_, i) => [plain(`f${i}`, extra), 'enemy', 2 + i]);

function withHooks(fn) {
    const off = [];
    hooks.summon = (name) => (name === 'Zombie' ? structuredClone(zombie) : null);
    hooks.form = (c, race, opts) => ({ ...plain(c.name, opts.keepOwn ? [] : []), name: c.name, race, hp: 40, _keepOwn: opts.keepOwn });
    try { return fn(off); } finally { off.forEach(f => f()); hooks.summon = null; hooks.form = null; }
}

test('The Ritual: one All Life Must End that kills 10 living beings sends the signal; the answer\'s Lichdom makes the caster a lich (its own rows kept, fully refreshed); nothing of it is logged', () => withHooks((off) => {
    const got = [];
    off.push(on('signal', (st, s) => { got.push(s); return s.name === 'the-ritual' ? { conditions: ['Lichdom'] } : null; }));
    let seen = null;
    hooks.form = (c, race, opts) => { seen = opts; return { ...plain(c.name), name: c.name, race }; };
    const st = setup([[caster(), 'player', 0], ...foes(10)]);
    by(st, 'ash').hp = 3;
    const log = act(st, { action: 'cast', target: 'ash', weapon: 'All Life Must End' }, 5, ...Array(10).fill(95));
    // each one dies and rises in place as a zombie on the caster's side
    assert.equal(st.combatants.filter(c => /^f\d/.test(c.id) && c.raisedBy === 'ash').length, 10, log);
    assert.equal(got.length, 1, log);
    assert.equal(got[0].name, 'the-ritual');
    assert.equal(got[0].vars.KILLS_LIVING, 10);
    const ash = by(st, 'ash');
    assert.ok(conditions(ash).some(x => x.name === 'Lichdom' && x.irreversible), log);
    assert.equal(ash.shape?.race, 'Lich', log);
    assert.equal(seen.keepOwn, true);
    assert.equal(ash.hp, ash.maxHp, `fully refreshed\n${log}`);
    assert.doesNotMatch(log, /Ritual|the-ritual/i, 'hidden: not logged');
    assert.doesNotMatch(macroSummary({ homebrew: { list: [{ name: 'the-ritual', args: [], hidden: true }, { name: 'haste', args: [] }] } }), /ritual/);
}));

test('The Ritual: 9 kills, or 10 kills where some are not living (undead, constructs), send nothing', () => withHooks((off) => {
    const got = [];
    off.push(on('signal', (st, s) => { got.push(s); return null; }));
    const st = setup([[caster(), 'player', 0], ...foes(9)]);
    act(st, { action: 'cast', target: 'ash', weapon: 'All Life Must End' }, 5, ...Array(9).fill(95));
    assert.equal(got.length, 0);
    const undead = { name: 'undead', args: [], from: 'Undead', row: 'trait' };
    const st2 = setup([[caster(), 'player', 0], ...foes(9), [plain('dead1', [undead]), 'enemy', 15]]);
    const log = act(st2, { action: 'cast', target: 'ash', weapon: 'All Life Must End' }, 5, ...Array(10).fill(95));
    assert.equal(by(st2, 'dead1').status, 'ok', `an undead is past it (no life to end)\n${log}`);
    assert.equal(got.length, 0, 'an undead is not a living being');
    assert.ok(CORE_RULES.nonLiving.includes('undead'));
}));

test('Blessed Virgin\'s calling: summoning a Celestial patron, a made Persuasion roll sends the signal "celestial-calling" (once a fight); a patron of another race, or a failed roll, sends nothing', () => withHooks((off) => {
    const got = [];
    off.push(on('signal', (st, s) => { got.push(s.name); return { conditions: ['Ascension'] }; }));
    const seraph = { ...plain('Seraph'), name: 'Seraph', race: 'Celestial' };
    const imp = { ...plain('Imp'), name: 'Imp', race: 'Demon' };
    hooks.summon = (name) => structuredClone(name === 'Seraph' ? seraph : name === 'Imp' ? imp : null);
    const calling = { name: 'celestial-calling', args: [], from: 'Blessed Virgin', row: 'trait', hidden: true };
    const summoner = (who) => ability({ ...plain('ash', [calling]), skills: [{ name: 'Persuasion', value: 60 }] }, 'Summon Patron', [['summon', [who, '1', '5']]], { hits: 'auto' });
    const st = setup([[summoner('Imp'), 'player', 0], [plain('bo'), 'enemy', 20]]);
    act(st, { action: 'cast', target: 'ash', weapon: 'Summon Patron' }, 5, 5);
    assert.equal(got.length, 0, 'not a celestial: the hidden clause');
    const st2 = setup([[summoner('Seraph'), 'player', 0], [plain('bo'), 'enemy', 20]]);
    let log = act(st2, { action: 'cast', target: 'ash', weapon: 'Summon Patron' }, 99, 99);
    assert.equal(got.length, 0, `a failed roll\n${log}`);
    const st3 = setup([[summoner('Seraph'), 'player', 0], [plain('bo'), 'enemy', 20]]);
    log = act(st3, { action: 'cast', target: 'ash', weapon: 'Summon Patron' }, 5, 5);
    assert.deepEqual(got, ['celestial-calling'], log);
    assert.equal(by(st3, 'ash').shape?.race, 'Celestial', log);
    assert.doesNotMatch(log, /Blessed Virgin|Divinity|Persuasion/, 'hidden: the roll is not logged');
}));

const lvl = (ch, level, race = '') => ({ ...ch, level, race });
const trial = { name: 'war-gods-trial', args: [], from: "War God's Trial", row: 'trait', hidden: true };

test("War God's Trial: its holder's killing blow on an awesome beast sends the signal (hidden); a party member's kill, or a plain foe, doesn't", () => withHooks((off) => {
    const got = [];
    off.push(on('signal', (st, s) => { got.push(s.name); return { conditions: ['War-god incarnation'] }; }));
    hooks.form = (c, race) => ({ ...plain(c.name), name: c.name, race, level: 10 });
    const beast = { name: 'awesome-beast', args: [], from: 'Awesome Beast', row: 'trait' };
    // the foe is down and all but dead: the next blow kills it
    const fight = (foe) => {
        const st = setup([[lvl(plain('ash', [trial]), 10), 'player', 0], [lvl(plain('pal'), 10), 'player', 0], [foe, 'enemy', 1]]);
        const t = st.combatants.find(c => c.side === 'enemy');
        t.status = 'down'; t.hp = -9;
        return st;
    };
    const blow = (st, actor) => { st.turnLog = []; forceDice(5, 6, 6); playerAction(st, { actor, action: 'attack', target: 'wyrm', weapon: 'Sword Attack' }); clearForcedDice(); return st.turnLog.join('\n'); };
    // a party member deals the killing blow: nothing
    let st = fight(plain('wyrm', [beast]));
    let log = blow(st, 'pal');
    assert.equal(by(st, 'wyrm').status, 'dead', log);
    assert.equal(got.length, 0, log);
    // its holder kills a foe that is no awesome beast: nothing
    st = fight(plain('wyrm'));
    log = blow(st, 'ash');
    assert.equal(by(st, 'wyrm').status, 'dead', log);
    assert.equal(got.length, 0, log);
    // its holder's own killing blow on an awesome beast: the war god incarnate, fully refreshed
    st = fight(plain('wyrm', [beast]));
    const ash = by(st, 'ash');
    ash.hp = 3;
    log = blow(st, 'ash');
    assert.deepEqual(got, ['war-gods-trial'], log);
    assert.equal(ash.shape?.race, 'War God Incarnate', log);
    assert.equal(ash.hp, ash.maxHp, log);
    assert.doesNotMatch(log, /Trial/, 'hidden: never logged');
}));

test('Deathless (rise-again): once a fight, dead, it rises at full Health, every condition gone, crippled limbs whole; a lost limb stays lost', () => {
    const deathless = [{ name: 'deathless', args: [], from: 'Deathless', row: 'trait' }, { name: 'rise-again', args: [], from: 'Deathless', row: 'trait' }];
    const st = setup([[plain('ash'), 'player', 0], [plain('bo', deathless), 'enemy', 1]]);
    const bo = by(st, 'bo');
    putCondition(st, null, bo, 'Frightened');
    bo.wounds = { 'off arm': { state: 'severed' }, 'right leg': { state: 'crippled' } };
    st.turnLog = [];
    killNow(st, bo, 'slain');
    let log = st.turnLog.join('\n');
    assert.equal(bo.status, 'ok', log);
    assert.equal(bo.hp, bo.maxHp, log);
    assert.equal(conditions(bo).length, 0, log);
    assert.equal(bo.wounds['off arm']?.state, 'severed', 'a lost limb stays lost');
    assert.equal(bo.wounds['right leg'], undefined, 'its wounds closed: the crippled leg is whole');
    // once a fight
    st.turnLog = [];
    killNow(st, bo, 'slain again');
    log = st.turnLog.join('\n');
    assert.equal(bo.status, 'dead', log);
    // beyond return (its head gone): no rising
    const st2 = setup([[plain('ash'), 'player', 0], [plain('bo', deathless), 'enemy', 1]]);
    const headless = by(st2, 'bo');
    headless.noReturn = true;
    st2.turnLog = [];
    killNow(st2, headless, 'beheaded');
    assert.equal(headless.status, 'dead', st2.turnLog.join('\n'));
    assert.doesNotMatch(st2.turnLog.join('\n'), /rises|up again/);
});

test('Burned to a crisp: a hit with the corpse field destroyed that kills leaves a destroyed body before the death triggers; Deathless does not rise from it', () => {
    const deathless = [{ name: 'deathless', args: [], from: 'Deathless', row: 'trait' }, { name: 'rise-again', args: [], from: 'Deathless', row: 'trait' }];
    const run = (crisp) => {
        const st = setup([[plain('ash', crisp ? [{ name: 'corpse', args: ['destroyed'], from: 'Sword Attack', row: 'ability' }] : []), 'player', 0], [plain('bo', deathless), 'enemy', 1]]);
        const bo = by(st, 'bo');
        bo.status = 'down'; bo.hp = -9;
        const log = act(st, { action: 'attack', target: 'bo', weapon: 'Sword Attack' }, 5, 6, 6);
        return { bo, log };
    };
    let { bo, log } = run(false);
    assert.equal(bo.status, 'ok', log);
    ({ bo, log } = run(true));
    assert.equal(bo.status, 'dead', log);
    assert.equal(bo.corpse, 'destroyed', log);
    assert.doesNotMatch(log, /rises|up again/, log);
});

test('Mail order bride!: fleeing alone, leaving a party of 4 or more (players or allies) in the fight, sends the signal; with 3 it doesn\'t', () => withHooks((off) => {
    const got = [];
    off.push(on('signal', (st, s) => { got.push(s.name); return null; }));
    const ship = { name: 'express-shipping', args: [], from: 'Mail order bride!', row: 'trait', hidden: true };
    const run = (party) => {
        // its party: other players and the AI's allies, on its side
        const allies = Array.from({ length: party }, (_, i) => [plain(`pal${i}`), 'player', 1]);
        const st = setup([[lvl({ ...plain('ash', [ship]), move: 99 }, 10), 'player', 0], ...allies, [plain('bo'), 'enemy', 2]]);
        return act(st, { action: 'flee' });
    };
    let log = run(3);
    assert.match(log, /ash/, log);
    assert.equal(got.length, 0, log);
    log = run(4);
    assert.deepEqual(got, ['express-shipping'], log);
}));

test('Matryoshka: at 0 HP once a fight, a smaller doll pops out at half Health, +10 Defense, conditions gone', () => withHooks(() => {
    const shell = { name: 'nesting-shell', args: [], from: 'Matryoshka', row: 'trait' };
    const st = setup([[plain('ash', [shell]), 'player', 0], [plain('bo'), 'enemy', 2]]);
    const ash = by(st, 'ash');
    putCondition(st, ash, ash, 'Sundered');
    killNow(st, ash, 'slain');
    assert.equal(ash.status, 'ok');
    assert.equal(ash.hp, Math.floor(ash.maxHp / 2));
    assert.ok(conditions(ash).some(x => x.name === 'Nested'));
    assert.ok(!conditions(ash).some(x => x.name === 'Sundered'));
    killNow(st, ash, 'slain again');
    assert.equal(ash.status, 'dead', 'once a fight');
    assert.deepEqual(CORE_RULES.nonLiving, ['undead', 'construct', 'wall', 'non-living']);
}));

test('free-moves (the Russian Doll): moving toward or away costs no action', () => withHooks(() => {
    const doll = { name: 'free-moves', args: [], from: 'Doll-body', row: 'trait' };
    const st = setup([[plain('ash', [doll]), 'player', 0], [plain('bo'), 'enemy', 20]]);
    const log = act(st, { action: 'move', target: 'bo', yards: 2 });
    assert.match(log, /ash/, log);
    assert.deepEqual(Object.values(by(st, 'ash').usedBy || {}).filter(Boolean), [], `nothing used\n${log}`);
    const st2 = setup([[plain('ash'), 'player', 0], [plain('bo'), 'enemy', 20]]);
    const log2 = act(st2, { action: 'move', target: 'bo', yards: 2 });
    assert.ok(Object.values(by(st2, 'ash').usedBy || {}).some(Boolean), `without it the move takes an action: ${JSON.stringify(by(st2, 'ash').usedBy)}\n${log2}`);
}));

// ── batch 14 review fixes ──
test('canPay on a hydra: its heads give it primary actions ({LOCS_HEAD} reads the fight), and trying a cost changes nothing', () => withHooks(() => {
    const hydra = { ...plain('hyd', [{ name: 'heads', args: ['5'], from: 'Many Heads', row: 'trait' }]), name: 'hyd' };
    const st = setup([[plain('ash'), 'player', 0], [hydra, 'enemy', 3]]);
    const h = by(st, 'hyd');
    assert.equal(leftOf(st.rules, h).primary, 5);
    assert.equal(canPay(st.rules, h, 'primary'), true);
    assert.deepEqual(h.usedBy || {}, {}, 'nothing used by trying');
    assert.equal(leftOf(st.rules, structuredClone(h)).primary, 5, 'a copy (the plan check) reads the same fight');
}));

test('All Life Must End: the undead, constructs, walls, the non-living and celestials (death-ward) are past it', () => withHooks(() => {
    const tag = (n) => [{ name: n, args: [], from: n, row: 'trait' }];
    const st = setup([[caster(), 'player', 0], [plain('sk', tag('undead')), 'enemy', 2], [plain('go', tag('construct')), 'enemy', 3],
        [plain('dl', tag('non-living')), 'enemy', 4], [plain('ce', tag('death-ward')), 'enemy', 5], [plain('man'), 'enemy', 6]]);
    const log = act(st, { action: 'cast', target: 'ash', weapon: 'All Life Must End' }, 5, ...Array(5).fill(95));
    for (const id of ['sk', 'go', 'dl', 'ce']) assert.equal(by(st, id).status, 'ok', `${id}\n${log}`);
    assert.equal(by(st, 'man').raisedBy, 'ash', `the living one dies and rises as the caster's zombie\n${log}`);
    assert.ok(CORE_EFFECTS.find(e => e.name === 'death-ward').immuneConditions.includes('Rotting flesh'));
}));

test('free-moves: free twice a turn, then a move costs as usual', () => withHooks(() => {
    const doll = { name: 'free-moves', args: [], from: 'Doll-body', row: 'trait' };
    const st = setup([[plain('ash', [doll]), 'player', 0], [plain('bo'), 'enemy', 40]]);
    act(st, { action: 'move', target: 'bo', yards: 1 });
    act(st, { action: 'move', target: 'bo', yards: 1, dir: '-' });
    assert.deepEqual(Object.values(by(st, 'ash').usedBy || {}).filter(Boolean), [], 'two free moves (toward and away)');
    const log = act(st, { action: 'move', target: 'bo', yards: 1 });
    assert.ok(Object.values(by(st, 'ash').usedBy || {}).some(Boolean), `the third costs\n${log}`);
}));

test('armor that spoils a spell: said only when it does, as a fizzle (not a counter)', () => withHooks(() => {
    const heal = ability(plain('ash'), 'Mend', [['heal', ['1d6']]]);
    const run = (...dice) => { const st = setup([[heal, 'player', 0], [plain('bo'), 'enemy', 5]]); by(st, 'ash').armor = [{ name: 'Plate', tags: ['heavy'] }]; by(st, 'ash').hp = 2; return act(st, { action: 'cast', target: 'ash', weapon: 'Mend' }, ...dice); };
    const spoilt = run(1, 3);
    assert.match(spoilt, /Mend fizzles \(the armor spoils the spell\)/, spoilt);
    assert.doesNotMatch(spoilt, /countered/, spoilt);
    const fine = run(99, 3);
    assert.doesNotMatch(fine, /spoils|fizzles|countered/, fine);
}));

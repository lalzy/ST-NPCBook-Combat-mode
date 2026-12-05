// The Core creatures (CORE-RULES-2.md, Core Bestiary): each is a Core race plus a level and a build, made into a sheet
// by the character sheet (creatureSheet). Every build is checked against the sheet's library and the requirements of
// what it takes, and a non-boss against the level-up budget of its level.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CORE_BESTIARY } from '../../src/core/core.js';
import { CORE_RULES as SHEET_RULES } from '../../../NPC-Book-character-sheet/src/core/core.js';
import { setRules, compute, creatureSheet, unmetRequires, isRaceRow } from '../../../NPC-Book-character-sheet/src/engine/index.js';
import { seedCoreLibraries, libraryEntry } from '../../../NPC-Book-character-sheet/src/library/store.js';
import { resetLibraries } from '../../../NPC-Book-character-sheet/tests/setup-st.mjs';

const built = CORE_BESTIARY.filter(e => e.build);
const setup = () => { setRules(SHEET_RULES); resetLibraries(); seedCoreLibraries(); };

/**
 * The level-up budget of a level in skill points (Progression's Core Threshold XP), counting an attribute as 5 skill
 * points and a trait or an ability as 10 (the creation exchanges): creation 30 SP + 2 traits, then each level's grants.
 * Monsters go past level 10: each level after it adds what level 10 gave (70).
 */
const PER_LEVEL = { 1: 50, 2: 20, 3: 30, 4: 30, 5: 55, 6: 30, 7: 40, 8: 60, 9: 50, 10: 70 };
const budget = (level) => Object.entries(PER_LEVEL).filter(([l]) => Number(l) <= level).reduce((s, [, v]) => s + v, 0) + 70 * Math.max(0, level - 10);

/** What a creature's sheet spent, in skill points (its race's rows are free; a secondary step 5, a Legendary action 100). */
function spent(sheet) {
    let sp = 0;
    for (const v of Object.values(sheet.attrs)) sp += (Number(v) - 5) * 5;
    for (const v of Object.values(sheet.sec || {})) sp += Number(v) * 5;
    for (const t of sheet.traits) { const m = /^legendary (\d+)$/.exec(String(t.effects || '')); if (m) sp += 100 * Number(m[1]) - 10; }
    for (const s of sheet.skills) sp += Number(s.level) - 5 + (isRaceRow(s) ? 0 : 1);
    for (const t of sheet.traits) if (!isRaceRow(t)) sp += t.kind === 'negative' ? -10 : 10;
    for (const a of sheet.abilities) if (!isRaceRow(a)) sp += 10;
    return sp;
}

test('every Core creature is a Core race with a level (1 or more: monsters go past 10), and a unique id', () => {
    setup();
    const ids = new Set();
    for (const e of CORE_BESTIARY) { assert.ok(!ids.has(e.id), e.id); ids.add(e.id); }
    for (const e of built) {
        assert.ok(libraryEntry('races', e.race), `${e.name}: race ${e.race}`);
        assert.ok(Number.isInteger(e.level) && e.level >= 1, `${e.name}: level ${e.level}`);
    }
    assert.ok(built.length >= 40);
});

test('every build names only library entries, and meets what each trait and ability asks', () => {
    setup();
    for (const e of built) {
        const b = e.build;
        for (const k of ['traits', 'abilities', 'items']) for (const x of b[k] || []) {
            if (typeof x === 'string' || x.kind !== 'innate') assert.ok(libraryEntry(k, typeof x === 'string' ? x : x.name), `${e.name}: ${k} ${typeof x === 'string' ? x : x.name}`);
        }
        for (const n of Object.keys(b.skills || {})) assert.ok(libraryEntry('skills', n), `${e.name}: skill ${n}`);
        const sh = creatureSheet({ ...b, race: e.race, level: e.level });
        assert.ok(sh, e.name);
        for (const k of ['traits', 'abilities']) for (const row of sh[k]) {
            if (isRaceRow(row)) continue;
            const miss = unmetRequires(sh, libraryEntry(k, row.name)?.requires || '');
            assert.equal(miss.length, 0, `${e.name}: ${row.name}: ${miss.map(m => m.reason).join(', ')}`);
        }
        for (const s of sh.skills) assert.ok(Number(s.level) <= 99, `${e.name}: ${s.name}`);
        if (b.held?.primary) assert.equal(compute(sh) && sh.held.primary, b.held.primary, `${e.name} holds ${b.held.primary}`);
    }
});

test('a creature fits the level-up budget of its level (a boss may go past it, at most twice over)', () => {
    setup();
    for (const e of built) {
        const sh = creatureSheet({ ...e.build, race: e.race, level: e.level });
        const s = spent(sh), max = budget(e.level) * (e.boss ? 2 : 1);
        assert.ok(s <= max, `${e.name} (level ${e.level}): spent ${s}, budget ${max}`);
        if (!e.boss) assert.ok(s >= budget(e.level - 1) * 0.6 || e.level === 1, `${e.name} (level ${e.level}): spent only ${s}`);
    }
});

test('Web-walk: spiders and arachne are immune to webs (the web tag), not to other binding', async () => {
    setup();
    const { normalizeRules } = await import('../../src/core/rules.js');
    const { buildCombatant } = await import('../../src/engine/combatants.js');
    const { immunityTo } = await import('../../src/engine/homebrew.js');
    const { CORE_RULES, CORE_EFFECTS } = await import('../../src/core/core.js');
    const { soldier } = await import('../core-sim.mjs');
    const rules = normalizeRules({ ...CORE_RULES, macros: CORE_EFFECTS });
    const walker = buildCombatant({ ...soldier('sp'), macros: [{ name: 'immune', args: ['web'], from: 'Web-walk', row: 'trait' }] }, { id: 'sp', side: 'enemy', pos: 0 }, rules);
    assert.equal(immunityTo(walker, { ability: 'innate', use: 'ranged', keywords: ['bind', 'web'] }), 'web');
    assert.equal(immunityTo(walker, { ability: 'innate', use: 'ranged', keywords: ['bind'] }), '', 'roots and other binds still hold it');
    for (const race of ['Spider', 'Arachne']) {
        const r = libraryEntry('races', race);
        assert.ok(r.traits.includes('Web-walk'), race);
        assert.ok(r.abilities.includes('Web'), race);
        assert.ok(libraryEntry('abilities', 'Web').effects.split(';').map(x => x.trim()).includes('web'), `${race}: its Web is a web`);
    }
    assert.equal(libraryEntry('traits', 'Web-walk').noEarn, true);
    assert.ok(CORE_EFFECTS.find(e => e.name === 'web'));
});

test('creatures override their race rows: an adult hydra has five heads, the ancient one seven; older dragons breathe more fire', () => {
    setup();
    const sheetOf = (id) => { const e = CORE_BESTIARY.find(x => x.id === id); return creatureSheet({ ...e.build, race: e.race, level: e.level }); };
    const headsOf = (sh) => sh.traits.filter(t => t.name === 'Many Heads');
    assert.equal(headsOf(sheetOf('hydra_youngling'))[0].effects, 'heads 3');
    assert.equal(headsOf(sheetOf('hydra_adult')).length, 1);
    assert.equal(headsOf(sheetOf('hydra_adult'))[0].effects, 'heads 5');
    assert.equal(headsOf(sheetOf('hydra_adult'))[0].race, 'Hydra', 'still the race\'s row (locked)');
    assert.equal(headsOf(sheetOf('hydra_ancient'))[0].effects, 'heads 7');
    // an older dragon's breath (the library's Fire Breath of its age) takes the place of the race's Fire Breath, and stays the race's row
    const breath = (id) => sheetOf(id).abilities.filter(a => /^Fire Breath\b/.test(a.name));
    assert.equal(breath('dragon_young').length, 1);
    assert.equal(breath('dragon_young')[0].name, 'Fire Breath (Young Dragon)');
    assert.equal(breath('dragon_young')[0].race, 'Dragon');
    assert.equal(breath('dragon_young')[0].replaces, undefined);
    assert.match(breath('dragon_wyrmling')[0].effects, /^damage 3d6 damage-fire; blast 3/, 'the race\'s own');
    assert.match(breath('dragon_young')[0].effects, /^damage 4d6 damage-fire; blast 4/);
    assert.match(breath('dragon_adult')[0].effects, /^damage 5d6 damage-fire; blast 5/);
    assert.match(breath('dragon_ancient')[0].effects, /^damage 6d6 damage-fire; blast 5/);
    const bare = creatureSheet({ race: 'Dragon' });
    assert.deepEqual(bare.attrs, { Body: 5, Mind: 5, Personality: 5 }, 'a bare Dragon has nothing allocated');
    assert.ok(bare.traits.every(t => t.race) && bare.abilities.every(a => a.race), 'only its race rows');
});

test('arachne are high-level, strong and have deep magic (Magic Capacity, a big Fatigue pool)', () => {
    setup();
    for (const e of built.filter(x => x.race === 'Arachne')) {
        assert.ok(e.level >= 10, e.name);
        const sh = creatureSheet({ ...e.build, race: e.race, level: e.level });
        assert.ok(sh.traits.some(t => t.name === 'Magic Capacity'), e.name);
        const fp = compute(sh).values.Fatigue;
        assert.ok(fp >= 24, `${e.name}: Fatigue ${fp}`);
    }
});

test('end bosses are past level 10: the ancient dragon and hydra are level 30 or more, with Health a level-10 party can\'t burn through', () => {
    setup();
    for (const id of ['dragon_ancient', 'hydra_ancient']) {
        const e = CORE_BESTIARY.find(x => x.id === id);
        assert.ok(e.boss && e.level >= 30, id);
    }
    const d = CORE_BESTIARY.find(x => x.id === 'dragon_ancient');
    assert.ok(compute(creatureSheet({ ...d.build, race: d.race, level: d.level })).values.Health >= 250);
    assert.equal(libraryEntry('traits', 'Legendary').noEarn, true);
    const m = CORE_BESTIARY.find(x => x.id === 'arachne_matriarch');
    assert.ok(creatureSheet({ ...m.build, race: m.race, level: m.level }).traits.some(t => t.name === 'Legendary' && t.effects === 'legendary 2'));
});


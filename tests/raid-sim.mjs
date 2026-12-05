// Raid sim (not part of the test run): level-10 adventurers against a Core Bestiary boss, to tune the bosses.
// node --import ./tests/setup-system.mjs tests/raid-sim.mjs <boss id> <4|8> <runs|log>. Crude AI on both sides:
// the party attacks (hydra heads aimed), archers reload, mages cast; the boss breathes, bites, claws and casts.
import { CORE_BESTIARY, CORE_RULES as C_RULES, CORE_EFFECTS } from '../src/core/core.js';
import { normalizeRules } from '../src/core/rules.js';
import { buildCombatant, assignIds } from '../src/engine/combatants.js';
import { createCombat } from '../src/engine/state.js';
import { setReview, runPlan, endTurn, startPlayerTurn, playerAction } from '../src/engine/turns.js';
import { CORE_D100, normalizePack } from '../../RollDice/src/system/packs.js';
import { CORE_RULES } from '../../NPC-Book-character-sheet/src/core/core.js';
import { setRules, creatureSheet } from '../../NPC-Book-character-sheet/src/engine/index.js';
import { seedCoreLibraries } from '../../NPC-Book-character-sheet/src/library/store.js';
import { resetLibraries } from '../../NPC-Book-character-sheet/tests/setup-st.mjs';
import { entryFor } from '../../NPC-Book-character-sheet/src/integrations/rollDice/source.js';
setRules(CORE_RULES); resetLibraries(); seedCoreLibraries();

// level-10 adventurers: about the budget of level 10
const PC = {
  knight: { race: 'Human', level: 10, attrs: { Body: 11, Mind: 6, Personality: 6 }, skills: { Blades: 90, Shield: 80, Athletics: 40 }, traits: ['Tough', 'Armored Veteran', 'Guardian', 'Combat Reflexes', 'Relentless'], items: ['Longsword', 'Heater shield', 'Great helm', 'Plate cuirass', 'Plate vambraces', 'Plate gauntlets', 'Plate greaves', 'Sabatons', 'Healing potion'], held: { primary: 'Longsword', off: 'Heater shield' } },
  brute: { race: 'Orc', level: 10, attrs: { Body: 11, Personality: 6 }, skills: { 'Axes and Maces': 95, Athletics: 50, Intimidation: 40 }, traits: ['Tough', 'Executioner (Axes and Maces)', 'Hardy', 'Combat Reflexes', 'Relentless'], items: ['Greataxe', ...['Mail coif', 'Mail hauberk', 'Mail chausses', 'Reinforced boots']], held: { primary: 'Greataxe' } },
  archer: { race: 'Elf', level: 10, attrs: { Body: 9, Mind: 8 }, skills: { Bows: 95, Stealth: 50, Perception: 50 }, traits: ['Deadeye', 'Nimble', 'Alert', 'Fast Reload'], items: ['Longbow', { name: 'Bodkin arrows', qty: 40 }, 'Leather cap', 'Leather jerkin', 'Leather leggings', 'Leather boots'], held: { primary: 'Longbow' } },
  mage: { race: 'Human', level: 10, attrs: { Mind: 11, Body: 6 }, skills: { 'Cold Magic': 95, 'Arcane Magic': 70, Lore: 40 }, traits: ['Magic Capacity', 'Focused Caster (Cold)', 'Signature School (Cold)', 'Tireless'], abilities: ['Frost Shard', 'Ice Lance', 'Glacial Spike', 'Arcane Missile', 'Arcane Shield'], items: ['Mage robes', 'Quarterstaff'], held: { primary: 'Quarterstaff' } },
};
const PARTY8 = ['knight', 'knight', 'brute', 'brute', 'archer', 'archer', 'mage', 'mage'];
const PARTY4 = ['knight', 'brute', 'archer', 'mage'];

const chOf = (key, b, name) => entryFor(creatureSheet(b), key, name, '');
const attackNames = (ch) => (ch.combat || []).filter(r => r.kind === 'roll' && /Attack$|Bite|Claws|Breath|Shard|Lance|Spike|Missile/.test(r.name)).map(r => r.name);

export function raid(bossId, party, { log = false } = {}) {
  const e = CORE_BESTIARY.find(x => x.id === bossId);
  const rules = normalizeRules({ ...C_RULES, initiative: { ...C_RULES.initiative, mode: 'side' }, reactions: { ...C_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
  const pack = normalizePack(CORE_D100);
  const list = [{ name: e.name, ch: chOf('npcbook:boss', { ...e.build, race: e.race, level: e.level }, e.name), side: 'enemy', controller: 'llm', pos: 0 }];
  let r = 0, m = 0;
  party.forEach((p, i) => list.push({ name: `${p}${i}`, ch: chOf(`npcbook:${p}${i}`, PC[p], `${p}${i}`), side: 'player', controller: 'user', pos: p === 'archer' || p === 'mage' ? 10 + 6 * (r++) : (m++ % 2 ? -1 : 1) }));
  const entries = assignIds(list);
  const st = createCombat({ title: 'Raid', combatants: entries.map(x => buildCombatant(x.ch, x, rules, pack)), rules, first: 'player', pack });
  const boss = st.combatants.find(c => c.side === 'enemy');
  const lines = []; let et = 0;
  for (let turn = 0; turn < 80 && st.phase !== 'over'; turn++) {
    if (st.next === 'player') {
      startPlayerTurn(st);
      const hydra = boss.homebrew?.lifeLocations === 'head';
      let k = 0;
      for (const c of st.combatants.filter(c => c.side === 'player' && c.status !== 'dead' && c.hp > 0)) {
        if (st.phase === 'over') break;
        const ws = c.weapons.filter(w => w.name !== 'Unarmed');
        const spells = ws.filter(w => w.ability);
        const fpLeft = (c.maxFp || 0) - (c.fp || 0);
        let w = spells.find(x => /Lance/.test(x.name) && turn < 14) || spells.find(x => /Frost Shard/.test(x.name)) || ws.find(x => !x.ability) || ws[0];
        if (/Shoot/.test(w?.name || '') && turn % 4 === 2) { playerAction(st, { actor: c.id, action: 'reload', weapon: w.name }); continue; }
        const nH = boss.homebrew?.locationCopies?.head || 3;
        const live = Array.from({ length: nH }, (_, i) => `head ${i + 1}`).filter(h => boss.wounds?.[h]?.state !== 'severed');
        const loc = hydra && !w.ability && live.length ? live[Math.floor(k++ / 2) % live.length] : undefined;
        if (w) playerAction(st, { actor: c.id, action: 'attack', target: boss.id, weapon: w.name, ...(loc ? { location: loc } : {}) });
      }
    } else {
      const alive = st.combatants.filter(c => c.side === 'player' && c.hp > 0 && c.status !== 'dead');
      const steps = []; et++;
      const ws = boss.weapons.map(w => w.name);
      const t = alive[turn % Math.max(1, alive.length)];
      if (t) {
        const near = (x) => Math.abs(Number(x.pos) - Number(boss.pos)) <= 1;
        const melee = alive.filter(near);
        if (!melee.length) steps.push({ actor: boss.id, action: 'move_toward', target: alive[0].id });
        // the dragon's breath: the race's Fire Breath, or an older dragon's "Fire Breath (Adult Dragon)"
        const br = ws.find(n => /^Fire Breath\b/.test(n));
        if (br && et % 2) steps.push({ actor: boss.id, action: 'attack', target: (alive.find(x => !near(x)) || t).id, weapon: br });
        const atk = boss.weapons.filter(w => w.name !== 'Unarmed' && w.name !== br && !/Ward|Shield|Summon|Dispel|Counter|Teleport|Hex|Sleep|Toxin/.test(w.name)).map(w => w.name);
        for (let i = 0; i < 9; i++) { const v = (melee.length ? melee : alive)[(et + i) % (melee.length || alive.length)]; const n = atk[i % atk.length]; if (n) steps.push({ actor: boss.id, action: 'attack', target: v.id, weapon: n }); }
      }
      setReview(st, { steps, reactions: [], narration: '' }); runPlan(st);
    }
    lines.push(...st.turnLog.splice(0));
    endTurn(st);
  }
  if (log) console.log(lines.join('\n'));
  const dead = st.combatants.filter(c => c.side === 'player' && (c.hp <= 0 || c.status === 'dead')).length;
  return { rounds: st.round, bossHp: boss.hp, bossMax: boss.maxHp, won: boss.hp <= 0 || boss.status === 'dead', dead };
}

const [bossId = 'dragon_ancient', n = '8', runs = '30'] = process.argv.slice(2);
const party = n === '4' ? PARTY4 : PARTY8;
if (runs === 'log') { raid(bossId, party, { log: true }); }
else {
  const r = []; for (let i = 0; i < Number(runs); i++) r.push(raid(bossId, party));
  const won = r.filter(x => x.won).length;
  const avg = (f) => (r.reduce((s, x) => s + f(x), 0) / r.length).toFixed(1);
  console.log(`${bossId} vs ${party.length}: party wins ${won}/${r.length}, avg rounds ${avg(x => x.rounds)}, avg party dead ${avg(x => x.dead)}, boss HP ${r[0].bossMax}, avg boss HP left ${avg(x => Math.max(0, x.bossHp))}`);
}

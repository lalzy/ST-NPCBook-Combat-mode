// Soldier vs soldier under the Core rules (not part of the test run: node --import ./tests/setup-system.mjs tests/core-sim.mjs)
import { normalizeRules } from '../src/core/rules.js';
import { buildCombatant, assignIds } from '../src/engine/combatants.js';
import { createCombat } from '../src/engine/state.js';
import { setReview, runPlan, endTurn, startPlayerTurn, playerAction } from '../src/engine/turns.js';
import { CORE_RULES, CORE_EFFECTS } from '../src/core/core.js';
import { CORE_D100, normalizePack } from '../../RollDice/src/system/packs.js';

export const soldier = (name, { ac = 10, shield = false, skill = 50 } = {}) => ({
    key: `npcbook:${name}`, name, hp: 10, fp: 15, move: 5, speed: 10, ac, dr: 0,
    attrs: { Body: 5, Mind: 5, Personality: 5 },
    resources: [{ name: 'Fatigue', max: 15 }],
    rollables: [{ group: 'Skills & spells', name: 'Athletics', target: 40 }, { group: 'Skills & spells', name: 'Sword', target: skill }],
    combat: [
        { group: 'Attack', kind: 'roll', name: 'Sword Attack', target: skill, item: 'Sword', use: 'melee', reach: 1 },
        { group: 'Damage', kind: 'damage', name: 'Sword Damage', n: 1, sides: 6, add: 2, type: 'cut', mult: 1, item: 'Sword' },
        { group: 'Skills & spells', kind: 'roll', name: 'Athletics', target: 40 },
    ],
    macros: [...(shield ? [{ name: 'block', args: [], from: 'Shield', row: 'item' }] : []),
        { name: 'parry', args: [], from: 'Trained fighter', row: 'trait' }, { name: 'dodge', args: [], from: 'Nimble', row: 'trait' }],
    // a shield blocks only while it is held (in the off-hand)
    held: { primary: 'Sword', off: shield ? 'Shield' : '' }, holdable: [{ name: 'Sword', hands: 1 }, ...(shield ? [{ name: 'Shield', hands: 1 }] : [])],
});

export function fight(a, b, { log = false } = {}) {
    // your own side's reactions aren't asked here (a pop-up in the app): they fire on their own, like the LLM's
    const rules = normalizeRules({ ...CORE_RULES, initiative: { ...CORE_RULES.initiative, mode: 'side' }, reactions: { ...CORE_RULES.reactions, ask: false }, macros: CORE_EFFECTS });
    const pack = normalizePack(CORE_D100);
    const entries = assignIds([
        { name: a.name, ch: a, side: 'player', controller: 'user', pos: 0 },
        { name: b.name, ch: b, side: 'enemy', controller: 'llm', pos: 1 },
    ]);
    const cs = entries.map(e => buildCombatant(e.ch, e, rules, pack));
    const st = createCombat({ title: 'Duel', combatants: cs, rules, first: 'player', pack });
    const lines = [...st.turnLog];
    for (let turn = 0; turn < 60 && st.phase !== 'over'; turn++) {
        const side = st.next;
        const me = st.combatants.find(c => c.side === side);
        const foe = st.combatants.find(c => c.side !== side);
        const step = { actor: me.id, action: 'attack', target: foe.id, weapon: 'Sword Attack' };
        if (side === 'player') { startPlayerTurn(st); playerAction(st, step); } else { setReview(st, { steps: [step], reactions: [], narration: '' }); runPlan(st); }
        lines.push(...st.turnLog);
        endTurn(st);
    }
    if (log) console.log(lines.join('\n'));
    return { rounds: st.round, over: st.phase === 'over', st };
}

if (process.argv[1]?.endsWith('core-sim.mjs')) {
    fight(soldier('ash'), soldier('bo'), { log: true });
    for (const [label, A, B] of [
        ['no shield, Defense 10', { ac: 10 }, { ac: 10 }],
        ['no shield, Defense 15', { ac: 15 }, { ac: 15 }],
        ['shields, Defense 10', { ac: 10, shield: true }, { ac: 10, shield: true }],
    ]) {
        const r = [];
        for (let i = 0; i < 400; i++) r.push(fight(soldier('ash', A), soldier('bo', B)).rounds);
        r.sort((x, y) => x - y);
        console.log(label, 'median rounds', r[200], 'mean', (r.reduce((s, x) => s + x, 0) / r.length).toFixed(1));
    }
}

import { packFor } from '../src/engine/system.js';
import { normalizeRules } from '../src/core/rules.js';
import { buildCombatant, assignIds } from '../src/engine/combatants.js';
import { createCombat } from '../src/engine/state.js';

export const BOB = {
    key: 'npcbook:bob', name: 'Bob (you)', hp: 12, move: 5, dr: 3,
    rollables: [{ group: 'Skills', name: 'Perception', target: 12 }],
    combat: [
        { group: 'Melee', name: 'Broadsword (swing)', target: 14, note: 'Reach 1' },
        { kind: 'damage', group: 'Damage', name: 'Broadsword (swing)', n: 2, add: 1, type: 'cut', mult: 1.5 },
        { group: 'Defenses', name: 'Block (Shield)', target: 11 },
        { group: 'Defenses', name: 'Parry (Broadsword)', target: 10 },
        { group: 'Defenses', name: 'Dodge', target: 9 },
    ],
};
export const SPEARMAN = {
    key: 'npcbook:gob_spear', name: 'Goblin', hp: 11, move: 6, dr: 2,
    combat: [
        { group: 'Melee', name: 'Spear', target: 11, note: 'Reach 1' },
        { kind: 'damage', name: 'Spear thrust', n: 1, add: 2, type: 'imp', mult: 2 },
        { group: 'Defenses', name: 'Block (Shield)', target: 10 },
        { group: 'Defenses', name: 'Dodge', target: 8 },
    ],
};
export const ARCHER = {
    key: 'npcbook:gob_bow', name: 'Goblin', hp: 9, move: 6, dr: 1,
    combat: [
        { group: 'Ranged', name: 'Bow', target: 12, note: 'Range 150/200' },
        { kind: 'damage', name: 'Bow', n: 1, add: 1, type: 'imp', mult: 2 },
        { group: 'Defenses', name: 'Dodge', target: 8 },
    ],
};

export function makeCombat(extraRules = {}) {
    const rules = normalizeRules(extraRules);
    const entries = assignIds([
        { name: BOB.name, ch: BOB, side: 'player', controller: 'user', pos: 0 },
        { name: SPEARMAN.name, ch: SPEARMAN, side: 'enemy', controller: 'llm', pos: 1 },
        { name: ARCHER.name, ch: ARCHER, side: 'enemy', controller: 'llm', pos: 30 },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, rules, packFor(rules, 'classic-3d6')));
    return createCombat({ title: 'Goblin ambush', scene: 'Forest road', combatants, rules, pack: packFor(rules, 'classic-3d6'), first: 'player' });
}

/** A caster sheet shaped like NPC Book Character Sheet output: abilities flagged with `ability`, explicit range/reach, FP cost. */
export const MAGE = {
    key: 'npcbook:mage', name: 'Mira', hp: 10, fp: 6, move: 5, dr: 0,
    rollables: [{ group: 'Abilities', name: 'Fireball', target: 15 }],
    combat: [
        { group: 'Attack', name: 'Dagger Attack', target: 11, note: 'Knife' },
        { group: 'Damage', kind: 'damage', name: 'Dagger Damage', n: 1, add: -2, type: 'imp', mult: 2 },
        { group: 'Abilities', kind: 'roll', name: 'Fireball', target: 15, note: 'spell · Fireball · Range 25 · 4 FP', ability: 'spell', attack: true, ranged: true, range: 25, reach: null, cost: 4 },
        { group: 'Damage', kind: 'damage', name: 'Fireball Damage', n: 3, add: 0, type: 'burn', mult: 1, ability: 'spell' },
        { group: 'Abilities', kind: 'roll', name: 'Claws', target: 12, ability: 'power', attack: true, ranged: false, range: null, reach: 2, cost: 0 },
        { group: 'Damage', kind: 'damage', name: 'Claws Damage', n: 1, add: 0, type: 'cut', mult: 1.5, ability: 'power' },
        { group: 'Abilities', kind: 'roll', name: 'Heal', target: 14, ability: 'prayer', attack: false, cost: 2 },
        { group: 'Defense', kind: 'roll', name: 'Dodge', target: 8 },
    ],
};

export function makeMageCombat() {
    const rules = normalizeRules({});
    const entries = assignIds([
        { name: MAGE.name, ch: MAGE, side: 'player', controller: 'user', pos: 0 },
        { name: SPEARMAN.name, ch: SPEARMAN, side: 'enemy', controller: 'llm', pos: 20 },
        { name: MAGE.name.replace('Mira', 'Hexer'), ch: { ...MAGE, key: 'npcbook:hexer', name: 'Hexer' }, side: 'enemy', controller: 'llm', pos: 30 },
    ]);
    const combatants = entries.map(e => buildCombatant(e.ch, e, rules, packFor(rules, 'classic-3d6')));
    return createCombat({ title: 'Duel', scene: 'Tower', combatants, rules, pack: packFor(rules, 'classic-3d6'), first: 'player' });
}

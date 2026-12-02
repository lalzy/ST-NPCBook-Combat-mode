// Reaction tables written by the LLM (one call for one or many characters), from each character's card and, when
// Roll Dice has it, its sheet (weapons, abilities, defenses).
import { activeRules } from '../core/settings.js';
import { normalizeRules } from '../core/rules.js';
import { packFor } from '../engine/system.js';
import { readSheet, npcId } from '../engine/combatants.js';
import { askLlm } from '../llm/call.js';
import { debugOn, newDebugEntry, connectionInfo } from '../core/debug.js';
import { actionChoices, generatePrompt, parseGenerated, GENERATE_SYSTEM_PROMPT } from './table.js';

/** The active rules, the game system pack (null without Roll Dice) and what a reaction may do. */
export function vocabulary() {
    const rules = normalizeRules(activeRules());
    let pack = null;
    try { pack = packFor(rules); } catch { /* no Roll Dice: no defenses to offer */ }
    return { rules, pack, choices: actionChoices(rules, pack) };
}

/** A Roll Dice character of this chat by NPC Book id, or null. */
export function rollDiceCharacter(id) {
    const list = window.RollDice?.getCharacters?.() || [];
    return list.find(ch => npcId(ch) === id) || null;
}

/** What a sheet gives the request: weapon, ability and defense names (empty without a sheet). */
export function sheetNames(ch, rules, pack) {
    if (!ch) return { weapons: [], abilities: [], defenses: [] };
    const s = readSheet(ch, rules, pack);
    return {
        weapons: s.weapons.filter(w => !w.ability).map(w => w.name),
        abilities: s.weapons.filter(w => w.ability).map(w => w.name),
        defenses: s.defenses.map(d => d.name),
    };
}

/**
 * Ask the LLM for the tables of `chars` ([{ key, name, description, details, weapons, abilities, defenses }]).
 * Resolves to { [key]: table } for the keys it answered.
 */
export async function generateTables(chars, voc = vocabulary()) {
    const prompt = generatePrompt(chars, voc.choices);
    let dbg = null;
    if (debugOn()) {
        let connection = {};
        try { connection = connectionInfo(); } catch (e) { connection = { error: e?.message || String(e) }; }
        dbg = newDebugEntry({ purpose: `reaction tables: ${chars.map(c => c.key).join(', ')}`, systemPromptSource: 'built-in', systemPrompt: GENERATE_SYSTEM_PROMPT, prompt, connection, pending: true });
    }
    try {
        const raw = await askLlm(prompt, GENERATE_SYSTEM_PROMPT, dbg);
        return parseGenerated(raw, chars.map(c => c.key), voc.choices);
    } finally {
        if (dbg) dbg.pending = false;
    }
}

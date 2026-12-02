/** Optional observers (debug only), and where summoned characters come from. The engine works the same with them unset. */
export const hooks = {
    roll: null, // (rollResult) => void, after every success roll
    line: null, // (st, line) => void, after every engine log line
    summon: null, // (name) => Roll Dice character | null: who a summon brings in (the UI points it at the Bestiary and the scene)
    reactions: null, // (combatant) => reaction table | null: the table of an LLM combatant that joins a running fight
};

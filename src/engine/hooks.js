/**
 * Where the engine meets the outside: listeners other code (Debug, other extensions through window.CombatMode.api)
 * attach by name. The engine works the same with none attached. See extensions.md for every name.
 *
 * Two kinds, one registry:
 *  - events (emit): the engine says what happened; return values are ignored.
 *  - asks (collect / firstOf): the engine asks every listener and uses the answers (modifiers, vetoes, prompt lines).
 * A listener that throws is logged and skipped: one broken extension never stops a fight.
 */
const listeners = new Map();

/** Attach `fn` to `name`. Returns a function that detaches it. */
export function on(name, fn) {
    if (typeof fn !== 'function') throw new TypeError(`Combat Mode: listener for "${name}" must be a function`);
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(fn);
    return () => listeners.get(name)?.delete(fn);
}

const each = (name) => [...(listeners.get(name) || [])];
const warn = (name, e) => console.warn(`[Combat Mode] "${name}" listener failed`, e);

/** An event: every listener is called; answers are ignored. */
export function emit(name, ...args) {
    for (const fn of each(name)) { try { fn(...args); } catch (e) { warn(name, e); } }
}

/** An ask: every listener's answer, arrays flattened, empty answers (null, undefined, '', []) dropped. */
export function collect(name, ...args) {
    const out = [];
    for (const fn of each(name)) {
        let v;
        try { v = fn(...args); } catch (e) { warn(name, e); continue; }
        for (const x of Array.isArray(v) ? v : [v]) if (x !== null && x !== undefined && x !== '') out.push(x);
    }
    return out;
}

/** An ask where the first non-empty answer wins (a veto's reason). */
export const firstOf = (name, ...args) => collect(name, ...args)[0] ?? null;

/** Where summoned characters and a joiner's reactions come from: one each, set by the combat screen. */
export const hooks = {
    summon: null, // (name) => Roll Dice character | null: who a summon brings in (the UI points it at the Bestiary and the scene)
    reactions: null, // (combatant) => reaction table | null: the table of an LLM combatant that joins a running fight
    form: null, // (combatant, race) => Roll Dice character | null: that combatant as it is in that race's form (a transformation; the character sheet)
};

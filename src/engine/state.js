/** Combat state: plain JSON so it can live in chat metadata and be snapshotted for undo. */

export function createCombat({ title, scene, combatants, rules, first, bystanders = [] }) {
    return {
        v: 1,
        title: title || 'Combat',
        scene: scene || '',
        round: 1,
        phase: 'thinking',          // thinking | review | player | running | enemyDone | over
        next: first === 'enemy' ? 'enemy' : 'player',
        combatants,
        bystanders,                 // [{ name }] present in the scene, not fighting (told to the LLM)
        transcript: [],             // [{ who: 'narrator'|'engine'|'plan'|'note', text }]
        turnLog: ['Combat begins.'],
        lastResults: [],            // engine lines from the previous turn, sent to the LLM
        queue: [],
        pending: null,              // { type: 'defend', attacker, target, weapon }
        reactions: [],              // active reactions for the current player turn
        review: null,               // parsed LLM reply awaiting the user's check
        rules,
        history: [],
    };
}

export const byId = (st, id) => st.combatants.find(c => c.id === id);
export const log = (st, line) => { st.turnLog.push(line); };
export const active = (c) => c && c.status === 'ok';
export const sideOut = (st, side) => !st.combatants.some(c => c.side === side && active(c));

/** Save the current state for undo (keeps the last 25). */
export function snapshot(st) {
    const { history, ...rest } = st;
    st.history = [...(history || []).slice(-24), JSON.stringify(rest)];
}

export function undo(st) {
    const h = st.history || [];
    if (!h.length) return st;
    const prev = JSON.parse(h[h.length - 1]);
    prev.history = h.slice(0, -1);
    return prev;
}

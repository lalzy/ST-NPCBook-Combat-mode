// Enemies the AI brought in belong to the chat history that made them. A card the tracker created is
// dropped again when no message of its chat uses it any more: the reply was regenerated, or the chat
// was reverted to before it. A swipe keeps it (the old swipe still has it). Cards you made, imported
// or saved in the Bestiary are never dropped.
import { ctx } from '../core/context.js';
import { bestiary, removeCard } from './store.js';

const NPCB = 'npc_book'; // NPC Book's key in message extras and chat metadata

export const chatId = () => { try { return ctx().getCurrentChatId?.() ?? null; } catch { return null; } };

/** Card ids an NPC Book scene uses (its instances and what they were made from). */
function idsIn(scene, out) {
    const inst = scene?.instances;
    if (!inst || typeof inst !== 'object') return;
    for (const [k, v] of Object.entries(inst)) { out.add(k); if (v?.instanceOf) out.add(String(v.instanceOf)); if (v?.id) out.add(String(v.id)); }
}

/** Every card id the open chat uses, in any message or swipe. */
export function usedInChat() {
    const c = ctx();
    const out = new Set();
    idsIn(c.chatMetadata?.[NPCB]?.base, out);
    for (const msg of c.chat || []) {
        const extras = [msg?.extra, ...(Array.isArray(msg?.swipe_info) ? msg.swipe_info.map(si => si?.extra) : [])];
        for (const ex of extras) { const sn = ex?.[NPCB]; if (sn) { idsIn(sn.pre, out); idsIn(sn.post, out); } }
    }
    return out;
}

/** Drop this chat's AI-made enemy cards that no message uses. Returns the names dropped. */
export function pruneUnused() {
    const id = chatId();
    if (!id) return [];
    const used = usedInChat();
    const gone = [];
    for (const card of Object.values(bestiary())) {
        if (!card?.auto || card.kept || card.fromChat !== id || used.has(card.id)) continue;
        removeCard(card.id);
        gone.push(card.name || card.id);
    }
    if (gone.length) console.info('[Combat Mode] Bestiary: dropped enemies no message uses any more:', gone.join(', '));
    return gone;
}

/** After a reply is read, and when messages are deleted or swiped. */
export function watchPrune(after = () => {}) {
    const c = ctx();
    const run = () => setTimeout(() => { if (pruneUnused().length) after(); }, 0);
    document.addEventListener('npcbook:message', run);
    for (const ev of [c.event_types.MESSAGE_DELETED, c.event_types.MESSAGE_SWIPED]) if (ev) c.eventSource.on(ev, run);
}

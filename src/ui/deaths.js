// The dead leave NPC Book's scene only when the combat summary is sent, so the death belongs to that message:
// deleting the message (or going back to an earlier point of the chat) undoes it.
import { MODULE } from '../core/constants.js';
import { ctx, chatMeta } from '../core/context.js';
import { messageData } from '../core/migrate.js';
import { npcId } from '../engine/combatants.js';

const PENDING = `${MODULE}_dead`;     // chatMetadata: deaths waiting for the summary to be sent
const SUMMARY_MARK = '[Combat result';

/** The NPC Book ids that die in NPC Book: a character fielded as several copies only dies when every copy died. */
export function deadIds(combatants) {
    const idOf = (x) => x.npcId || npcId(x); // fights saved before npcId only have the Roll Dice key
    const ids = [];
    for (const x of combatants) {
        const id = idOf(x);
        if (!id || id === 'user' || ids.includes(id) || x.status !== 'dead') continue;
        if (combatants.every(y => idOf(y) !== id || y.status === 'dead')) ids.push(id);
    }
    return ids;
}

/** Remember who died, until the summary goes out. Nothing changes in NPC Book yet. */
export function holdDeaths(combatants) {
    const c = ctx();
    const ids = deadIds(combatants);
    if (ids.length) chatMeta()[PENDING] = { ids };
    else delete chatMeta()[PENDING];
    (c.saveMetadataDebounced || c.saveMetadata)?.call(c);
}

export function dropDeaths() {
    const c = ctx();
    if (!chatMeta()?.[PENDING]) return;
    delete chatMeta()[PENDING];
    (c.saveMetadataDebounced || c.saveMetadata)?.call(c);
}

/** Mark the ids dead in NPC Book's scene as of the last chat message. Returns the ids NPC Book took. */
function markDead(ids) {
    const api = window.NPCBook;
    if (typeof api?.markDead !== 'function') return [];
    const done = [];
    for (const id of ids) {
        try {
            if (api.markDead(id)) done.push(id);
            else console.warn('[Combat Mode] NPC Book has no character with this id in the chat', id);
        } catch (e) { console.warn('[Combat Mode] could not take the dead out of the scene', id, e); }
    }
    return done;
}

/** MESSAGE_SENT: the user sent the combat summary → the dead leave the scene from this message on. */
export function onMessageSent(idx) {
    const c = ctx();
    const chat = c.chat || [];
    const msg = chat[idx];
    const pending = chatMeta()?.[PENDING];
    if (!pending?.ids?.length || !msg?.is_user || !String(msg.mes || '').includes(SUMMARY_MARK)) return;
    if (idx !== chat.length - 1) return; // NPC Book writes to the last message only
    msg.extra = msg.extra || {};
    msg.extra[MODULE] = { ...(msg.extra[MODULE] || {}), dead: [...pending.ids] };
    const done = markDead(pending.ids);
    dropDeaths();
    c.saveChat?.();
    if (done.length) toastr.info(`${done.join(', ')} ${done.length === 1 ? 'is' : 'are'} dead and left the scene.`, 'Combat Mode');
}

/**
 * npcbook:message: NPC Book saved the reply to the summary from the scene it had when the generation started
 * (before the summary was sent), so the dead are marked again on that reply. Swipes start from the summary's scene.
 */
export function onNpcBookMessage(e) {
    const idx = e?.detail?.idx;
    const chat = ctx().chat || [];
    if (idx === undefined || idx !== chat.length - 1) return;
    const prev = chat[idx - 1];
    const ids = prev?.is_user ? messageData(prev)?.dead : null;
    if (Array.isArray(ids) && ids.length) markDead(ids);
}

export function watchDeaths() {
    const c = ctx();
    if (c.event_types.MESSAGE_SENT) c.eventSource.on(c.event_types.MESSAGE_SENT, onMessageSent);
    document.addEventListener('npcbook:message', onNpcBookMessage);
}

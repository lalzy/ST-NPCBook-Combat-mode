// The Bestiary's starting cast: a greeting's "enemies" key (src/bestiary/enemiesBlock.js) makes the cards it describes
// (when the Bestiary does not have them yet) and attaches those enemies to the chat, on the enemy side of NPC Book's
// scene, as NPC Book's "characters" does for NPCs. Each greeting swipe (alternate greeting) has its own enemies.
import { MODULE } from '../core/constants.js';
import { ctx, chatMeta } from '../core/context.js';
import { enemyCard } from './store.js';
import { extractEnemies } from './enemiesBlock.js';
import { refreshBestiary } from './modal.js';

/** chatMetadata key: the card ids each greeting swipe attaches, { [message index]: { [swipe]: [id] } }. */
const KEY = `${MODULE}_greeting_enemies`;

/**
 * Read and remove the "enemies" key of greeting `i`'s swipe `k`: make the cards, remember the ids for that swipe.
 * Returns { found, cleaned, ids: Map(entry id → card id), error }.
 */
export function takeEnemies(text, i, k) {
    const ex = extractEnemies(text, window.NPCBook.util);
    if (!ex.found || ex.error) return { found: ex.found, cleaned: String(text ?? ''), ids: new Map(), error: ex.error };
    const ids = new Map(ex.entries.map(e => [e.id, enemyCard(e.id, e.card)]));
    const meta = chatMeta();
    meta[KEY] = meta[KEY] || {};
    meta[KEY][i] = meta[KEY][i] || {};
    meta[KEY][i][k] = [...new Set(ids.values())];
    refreshBestiary();
    return { found: true, cleaned: ex.cleaned, ids, error: null };
}

/** The card ids a greeting's "enemies" made, for every greeting swipe: { [i]: { [k]: [id] } }. */
export const greetingEnemies = () => chatMeta()?.[KEY] || {};

/**
 * While the chat is at its start: the shown greetings' enemies in NPC Book's scene, and those only another greeting
 * swipe brought in out of it again (swiping to an alternate greeting).
 */
export function attachGreetingEnemies(greetings) {
    const nb = window.NPCBook;
    const kept = greetingEnemies();
    const chat = ctx().chat || [];
    const want = new Set();
    const other = new Set();
    for (const i of greetings) {
        const cur = chat[i]?.swipe_id ?? 0;
        for (const [k, ids] of Object.entries(kept[i] || {})) for (const id of ids) (Number(k) === cur ? want : other).add(id);
    }
    const inScene = new Set((nb.getScene()?.roster || []).map(x => x.id));
    for (const id of other) if (!want.has(id) && inScene.has(id)) nb.removeFromScene(id);
    for (const id of want) if (!inScene.has(id)) nb.addToScene(id);
}

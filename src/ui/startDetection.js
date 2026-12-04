// Starting a fight from the story: the "combat" key (src/chat/startBlock.js) in a greeting (the chat starts with a fight,
// one per alternate greeting) or in a reply of the story LLM (a fight broke out).
import { MODULE } from '../core/constants.js';
import { ctx, chatMeta } from '../core/context.js';
import { settings, activeRules } from '../core/settings.js';
import { normalizeRules } from '../core/rules.js';
import { openSetup } from './setup.js';
import { isOpen } from './arena.js';
import { getCard } from '../bestiary/store.js';
import { takeEnemies, attachGreetingEnemies } from '../bestiary/greeting.js';
import { npcId } from '../engine/combatants.js';
import { extractStart, startInstruction } from '../chat/startBlock.js';

const TITLE = 'Combat Mode';
/** NPC Book extension id: reads the "combat" key out of a reply before NPC Book reads its tracker block. */
export const START_ID = 'NPC_Book_Combat_start';
/** chatMetadata key: each greeting swipe's fight, { [message index]: { [swipe]: start } } (survives swiping). */
const GREETINGS = `${MODULE}_greetings`;

const api = () => window.NPCBook;
const norm = (s) => String(s ?? '').trim().toLowerCase();

export function updateStartInstruction() {
    const c = ctx();
    if (typeof c.setExtensionPrompt !== 'function') return;
    // the rules' terrains (inside / outside…) the story LLM may name
    let terrains = [];
    try { terrains = (normalizeRules(activeRules()).terrains?.list || []).map(x => x.name); } catch { /* no rules yet */ }
    c.setExtensionPrompt(MODULE, settings().llmStart ? startInstruction(c.name1 || 'the user', terrains) : '', 0, 0); // in prompt, depth 0
}

/** Is a Roll Dice character (its key holds the NPC Book id) an enemy in the scene, or a Bestiary card? */
export function isEnemyCharacter(ch) {
    const key = npcId(ch);
    if (!key || key === 'user') return false;
    if (api()) return !!api().isEnemy(key);
    return !!getCard(key); // without NPC Book only the Bestiary knows
}

/** Read the "combat" key of a text; a broken one is reported and left in the text. */
function extract(text) {
    const ex = extractStart(text, api().util);
    if (ex.error) toastr.error(`Could not read the "combat" block: ${ex.error}`, TITLE);
    return ex;
}

/** Keep a message swipe's fight on it (message extras, per swipe). */
function keep(msg, k, start) {
    const put = (extra) => { extra[MODULE] = { ...(extra[MODULE] || {}), start: structuredClone(start) }; };
    if (Array.isArray(msg.swipe_info)) {
        msg.swipe_info[k] = msg.swipe_info[k] || {};
        put(msg.swipe_info[k].extra = msg.swipe_info[k].extra || {});
    }
    if (k === (msg.swipe_id ?? 0)) put(msg.extra = msg.extra || {});
}

/** Greeting messages: the AI's messages before your first one. [index]. */
function greetingIndexes() {
    const chat = ctx().chat || [];
    const out = [];
    for (let i = 0; i < chat.length; i++) {
        if (chat[i]?.is_user) break;
        if (!chat[i]?.is_system) out.push(i);
    }
    return out;
}

/**
 * Take Combat Mode's keys out of every greeting (every swipe), in a fixed order whatever order they are written in:
 * first the Bestiary's "enemies" (the cards they describe are made), then "combat", whose names may be those entries' ids.
 */
async function readGreetings() {
    const c = ctx();
    const meta = chatMeta();
    if (!meta) return;
    let changed = false;
    const errors = new Set();
    for (const i of greetingIndexes()) {
        const msg = c.chat[i];
        const texts = Array.isArray(msg.swipes) && msg.swipes.length ? msg.swipes : [msg.mes];
        let msgChanged = false;
        for (let k = 0; k < texts.length; k++) {
            const en = takeEnemies(texts[k], i, k);
            if (en.error) errors.add(en.error);
            const ex = extract(en.cleaned);
            if (en.found && !en.error) {
                if (Array.isArray(msg.swipes) && msg.swipes.length) msg.swipes[k] = en.cleaned;
                if (k === (msg.swipe_id ?? 0)) msg.mes = en.cleaned;
                msgChanged = true;
            }
            if (!ex.start) continue;
            // names in "combat" that are ids of this greeting's "enemies" entries: the cards those became
            ex.start.sides = ex.start.sides.map(e => ({ ...e, ref: en.ids.get(e.ref) ?? e.ref }));
            meta[GREETINGS] = meta[GREETINGS] || {};
            meta[GREETINGS][i] = meta[GREETINGS][i] || {};
            meta[GREETINGS][i][k] = ex.start;
            keep(msg, k, ex.start);
            if (Array.isArray(msg.swipes) && msg.swipes.length) msg.swipes[k] = ex.cleaned;
            if (k === (msg.swipe_id ?? 0)) msg.mes = ex.cleaned;
            msgChanged = true;
        }
        if (msgChanged) {
            changed = true;
            try { c.updateMessageBlock(i, msg); } catch { /* not rendered yet */ }
        }
    }
    if (errors.size) toastr.error(`Could not read the greeting's "enemies" block: ${[...errors].join('; ')}`, TITLE);
    if (changed) { c.saveMetadataDebounced?.(); await c.saveChat?.(); }
}

/** The fight the greeting shown now asks for (the current swipe of the last greeting that has one), and its text. */
function greetingStart() {
    const chat = ctx().chat || [];
    const kept = chatMeta()?.[GREETINGS] || {};
    let found = null;
    for (const i of greetingIndexes()) {
        const cur = chat[i]?.swipe_id ?? 0;
        const start = kept[i]?.[cur] ?? (Array.isArray(chat[i]?.swipes) && chat[i].swipes.length > 1 ? null : chat[i]?.extra?.[MODULE]?.start);
        if (start) found = { start, text: chat[i].mes };
    }
    return found;
}

/** The story text for the setup's "Scene" box: the message without tracker / JSON blocks, its last part. */
function sceneOf(text) {
    return String(text ?? '').replace(/<npcs>[\s\S]*?<\/npcs>/gi, '').replace(/```[\s\S]*?```/g, '').trim().slice(-600);
}

/**
 * The characters a block names, as the setup finds them: each ref resolved to its id in NPC Book. Who is in the scene is
 * NPC Book's ("characters", replies) and the Bestiary's ("enemies") business: "combat" only says who fights where.
 * Returns a lookup for the setup: (Roll Dice character) → { side, count, pos } | null.
 */
export function presetFrom(start) {
    const nb = api();
    const byId = new Map();
    const byName = new Map();
    for (const e of start.sides) {
        if (['user', 'you', norm(ctx().name1)].includes(norm(e.ref))) continue; // you are always in your party
        const id = nb?.resolveNpc(e.ref) ?? null;
        const p = { side: e.side, count: e.count, pos: e.pos };
        if (id) byId.set(id, p); else byName.set(norm(e.ref), p);
    }
    return (ch) => byId.get(npcId(ch)) ?? byName.get(norm(ch.name)) ?? null;
}

/**
 * "count": N of a repeatable card (a Bestiary kind, NPC Book API 22): N of it in NPC Book's scene, each its own
 * character, so the scene bar shows them all (also after the setup is cancelled) and each one is one combatant of the
 * setup. Other entries are kept as they are. Returns the block with those entries split up (count 1 each).
 */
export function placeCounts(start) {
    const nb = api();
    if (typeof nb?.isRepeatable !== 'function' || typeof nb?.addToScene !== 'function') return start;
    const sides = [];
    for (const e of start.sides) {
        const id = e.count > 1 ? nb.resolveNpc(e.ref) : null;
        const card = id ? (nb.getInstance(id) || nb.getAnyTemplate(id)) : null;
        if (!card || !nb.isRepeatable(card)) { sides.push(e); continue; }
        const tid = card.instanceOf ?? card.id;
        const kin = () => (nb.getScene()?.roster || []).filter(r => (r.instance?.instanceOf ?? r.id) === tid).map(r => r.id);
        if (!kin().length) nb.addToScene(id);
        for (let n = kin().length; n < e.count && kin().length; n++) nb.addToScene(kin()[0], { another: true });
        const ids = kin().slice(0, e.count);
        if (!ids.length) { sides.push(e); continue; }
        for (const x of ids) sides.push({ ...e, ref: x, count: 1 });
    }
    return { ...start, sides };
}

let busy = false;

/** Open the fight setup the story asked for (a fight already saved in the chat is resumed from its own notice instead). */
async function begin(start, text, why) {
    if (isOpen() || busy || chatMeta()?.[MODULE]?.combatants) return;
    const go = async () => {
        if (isOpen() || busy) return;
        busy = true;
        try {
            start = placeCounts(start);
            await openSetup({ scene: start.scene || sceneOf(text), include: isEnemyCharacter, preset: presetFrom(start), ambush: start.ambush, countdowns: start.countdowns, terrain: start.terrain });
        } catch (e) {
            console.error('[Combat Mode] start failed', e);
        } finally {
            busy = false;
        }
    };
    if (!settings().autoStartCombat) {
        toastr.info(`${why} Click to set it up.`, TITLE, { timeOut: 0, extendedTimeOut: 0, closeButton: true, onclick: go });
        return;
    }
    toastr.info(why, TITLE);
    await go();
}

/** Greetings read; while the chat is still at its start (no message from you), the greeting's fight starts. */
async function onGreetings({ startNow = true } = {}) {
    if (!api()?.util?.extractJsonKey) return;
    await readGreetings();
    const chat = ctx().chat || [];
    if (!chat.length || chat.some(m => m?.is_user)) return;
    attachGreetingEnemies(greetingIndexes()); // the shown greetings' "enemies" in the scene
    if (!startNow) return;
    const g = greetingStart();
    if (g) await begin(g.start, g.text, 'The story starts with a fight.');
}

/** NPC Book reads each reply's <npcs> block after it arrives (and may ask who a new character is): wait for it. */
function afterNpcBook(idx, maxMs = 120000) {
    const nb = api();
    if (!nb || nb.getSettings()?.enabled === false) return Promise.resolve();
    return new Promise((resolve) => {
        const done = () => { clearTimeout(timer); document.removeEventListener('npcbook:message', onMsg); resolve(); };
        const onMsg = (e) => { if (e.detail?.idx === undefined || Number(e.detail.idx) === Number(idx)) done(); };
        const timer = setTimeout(done, maxMs);
        document.addEventListener('npcbook:message', onMsg);
    });
}

/** Before NPC Book reads a reply: take the "combat" key out and keep it on that reply's swipe. */
function takeFromReply(text, { messageIndex, swipeId }) {
    if (!settings().llmStart) return undefined;
    const ex = extract(text);
    if (!ex.start) return undefined;
    const msg = ctx().chat?.[messageIndex];
    if (msg) keep(msg, swipeId ?? msg.swipe_id ?? 0, ex.start);
    return ex.cleaned;
}

/** A reply of the story LLM arrived: when it asks for a fight, start it (once NPC Book has the reply's new characters). */
function onReply(id) {
    const msg = ctx().chat?.[id];
    if (!settings().llmStart || !msg || msg.is_user || msg.is_system) return;
    if (!msg.extra?.[MODULE]?.start && !/"combat"\s*:/i.test(msg.mes || '')) return;
    // not awaited: SillyTavern waits for each listener in turn, and NPC Book's may come after this one
    afterNpcBook(id).then(async () => {
        if (ctx().chat?.[id] !== msg) return; // the chat changed meanwhile
        let start = msg.extra?.[MODULE]?.start;
        if (!start) {
            // NPC Book did not hand the reply over (switched off): read the block here
            const ex = extract(msg.mes);
            if (!ex.start) return;
            start = ex.start;
            keep(msg, msg.swipe_id ?? 0, start);
            msg.mes = ex.cleaned;
            if (Array.isArray(msg.swipes) && msg.swipe_id !== undefined) msg.swipes[msg.swipe_id] = ex.cleaned;
            try { ctx().updateMessageBlock(id, msg); } catch { /* not rendered */ }
            await ctx().saveChat?.();
        }
        await begin(start, msg.mes, 'A fight broke out: combat mode.');
    }).catch(e => console.error('[Combat Mode] auto start failed', e));
}

/** After this event's other listeners (NPC Book puts the greeting's cast in the scene first). */
function later(opts) { setTimeout(() => onGreetings(opts).catch(e => console.error('[Combat Mode] greeting', e)), 300); }

function register(nb) {
    if (!nb?.registerExtension) return;
    nb.registerExtension({ id: START_ID, label: 'Combat start', transformReply: takeFromReply });
    later(); // NPC Book may have started after the chat opened: read its greetings now
}

/** Wire the story events: greetings (chat start, alternate greetings) and replies. */
export function watchForStart() {
    const c = ctx();
    const ev = c.event_types;
    c.eventSource.on(ev.CHAT_CHANGED, () => later());
    c.eventSource.on(ev.MESSAGE_RECEIVED, (id, type) => (type === 'first_message' ? later() : onReply(id)));
    // another greeting swiped in: its own fight
    c.eventSource.on(ev.MESSAGE_SWIPED, (id) => { if (greetingIndexes().includes(Number(id))) later(); });
    // a greeting edited: read a block written into it, without starting
    c.eventSource.on(ev.MESSAGE_EDITED, (id) => { if (greetingIndexes().includes(Number(id))) later({ startNow: false }); });
    if (api()?.registerExtension) register(api());
    else document.addEventListener('npcbook:ready', (e) => register(e.detail || api()), { once: true });
}

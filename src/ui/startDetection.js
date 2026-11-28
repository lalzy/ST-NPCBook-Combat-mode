import { MODULE } from '../core/constants.js';
import { ctx, chatMeta } from '../core/context.js';
import { settings } from '../core/settings.js';
import { openSetup } from './setup.js';
import { isOpen, openArena } from './arena.js';
import { getCard } from '../bestiary/store.js';
import { npcId } from '../engine/combatants.js';
import { parseCountdowns, CD_RX } from '../engine/scenario.js';

export { parseCountdowns };

const TITLE = 'Combat Mode';
const escRx = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Instruction in the main chat prompt so the LLM starts combat mode itself when a fight breaks out. */
export function tagInstruction(tag) {
    return `[Combat mode: fights are played out on a separate combat screen, not in this chat. When a fight breaks out in your reply (someone attacks or is attacked, an ambush springs, hostile creatures charge, or ${ctx().name1 || 'the user'} starts violence), stop at the moment the fighting begins and end the reply with ${tag} on its own line. Do not write ${tag} for threats, standoffs or arguments that have not turned violent, nor while a fight is already running. If the scene sets a time limit or a deadline (a hostage is shot in 5 rounds, guards arrive in 3), write it on its own line just before ${tag}, one line each: [countdown 5: the hostage is shot | end] (end = the fight ends then, whatever else happens) or [countdown 3: guards arrive | summon Guard 2] (2 Guards join the fight then) or [countdown 4: the roof caves in] (it just happens: you narrate it). The combat screen counts them down round by round and enforces them.]`;
}

// countdown lines: parseCountdowns / CD_RX live in the engine (the LLM can also write them during the fight)

export function updateTagInstruction() {
    const c = ctx();
    if (typeof c.setExtensionPrompt !== 'function') return;
    const s = settings();
    const text = s.injectTagInstruction && s.detectTag ? tagInstruction(s.startTag) : '';
    c.setExtensionPrompt(MODULE, text, 0, 0); // in prompt, depth 0
}

/** The tag as a pattern: case, spacing, "_" or "-" between its words don't matter. */
function tagPattern(tag) {
    const t = String(tag || '').trim();
    const bracketed = /^\[.*\]$/.test(t);
    const core = t.replace(/^\[|\]$/g, '').trim().split(/\s+/).filter(Boolean).map(escRx).join('[\\s_-]*');
    if (!core) return null;
    return bracketed ? `\\[\\s*${core}\\s*\\]` : core;
}

/** Does a message contain the start tag? */
export function hasStartTag(text, tag) {
    const p = tagPattern(tag);
    return !!p && new RegExp(p, 'i').test(String(text ?? ''));
}

/** The story text before the tag (for the setup's "Scene" box). */
export function sceneText(text, tag) {
    const p = tagPattern(tag);
    let out = String(text ?? '');
    if (p) out = out.replace(new RegExp(p, 'gi'), '');
    out = out.replace(CD_RX, '');
    return out.replace(/<npcs>[\s\S]*?<\/npcs>/gi, '').trim().slice(-600);
}

/** Is a Roll Dice character (its key holds the NPC Book id) an enemy in the scene, or a Bestiary card? */
export function isEnemyCharacter(ch) {
    const key = npcId(ch);
    if (!key || key === 'user') return false;
    const api = window.NPCBook;
    if (api) return !!api.isEnemy(key);
    return !!getCard(key); // without NPC Book only the Bestiary knows
}

/**
 * NPC Book reads each reply's <npcs> block after it arrives, and may ask the user who a new character is.
 * Wait for it (npcbook:message for that message), so enemies the reply just brought in are in the scene.
 */
function afterNpcBook(idx, maxMs = 120000) {
    const api = window.NPCBook;
    if (!api || api.getSettings()?.enabled === false) return Promise.resolve();
    return new Promise((resolve) => {
        const done = () => { clearTimeout(timer); document.removeEventListener('npcbook:message', onMsg); resolve(); };
        const onMsg = (e) => { if (e.detail?.idx === undefined || Number(e.detail.idx) === Number(idx)) done(); };
        const timer = setTimeout(done, maxMs);
        document.addEventListener('npcbook:message', onMsg);
    });
}

let pending = false;

/** Start combat for a story message: resume a saved fight, or open the setup with the scene's enemies ticked. */
export async function startFromStory(scene = '', countdowns = []) {
    if (isOpen()) return;
    const saved = chatMeta()?.[MODULE];
    if (saved?.combatants) { openArena(saved); return; }
    await openSetup({ scene, include: isEnemyCharacter, countdowns });
}

/** When an LLM message contains the start tag, start combat mode (or offer it, with auto-start off). */
export function watchForStartTag() {
    const c = ctx();
    c.eventSource.on(c.event_types.MESSAGE_RECEIVED, async (id) => {
        const s = settings();
        if (!s.detectTag || isOpen() || pending) return;
        const msg = ctx().chat?.[id];
        if (!msg || msg.is_user || msg.is_system || !hasStartTag(msg.mes, s.startTag)) return;
        const scene = sceneText(msg.mes, s.startTag);
        const countdowns = parseCountdowns(msg.mes);
        if (!s.autoStartCombat) {
            toastr.info('The story calls for combat. Click to set it up.', TITLE, {
                timeOut: 0, extendedTimeOut: 0, closeButton: true,
                onclick: () => startFromStory(scene, countdowns),
            });
            return;
        }
        pending = true;
        try {
            await afterNpcBook(id);
            if (ctx().chat?.[id] !== msg) return; // the chat changed meanwhile
            toastr.info('A fight broke out: combat mode.', TITLE);
            await startFromStory(scene, countdowns);
        } catch (e) {
            console.error('[Combat Mode] auto start failed', e);
        } finally {
            pending = false;
        }
    });
}

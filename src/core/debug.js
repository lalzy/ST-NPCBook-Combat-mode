/**
 * Debug log for LLM calls (Settings → Combat Mode → Debug).
 * Keeps the last few calls in memory only: never saved to the chat or settings.
 * Each entry holds what was sent, what came back, any error, and how the reply was parsed.
 * Also reachable from the browser console: CombatMode.debug.entries()
 */
import { ctx } from './context.js';
import { settings } from './settings.js';

const MAX_ENTRIES = 10;
const MAX_BODY = 200000; // characters kept per captured request / response body
const log = [];

export const debugOn = () => !!settings().debug;
export const debugEntries = () => log;
export const lastDebugEntry = () => log.at(-1) || null;
export function clearDebug() { log.length = 0; }

export function newDebugEntry(fields) {
    const entry = { id: Date.now(), time: new Date().toISOString(), ...fields, network: [], response: null, error: null, parse: null };
    log.push(entry);
    while (log.length > MAX_ENTRIES) log.shift();
    return entry;
}

const cut = (s) => (typeof s === 'string' && s.length > MAX_BODY ? `${s.slice(0, MAX_BODY)}\n… [cut, ${s.length} chars total]` : s);

function pretty(text) {
    if (typeof text !== 'string') return text;
    try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
}

/** Which API / model SillyTavern is set to use. Only a few safe fields, no keys. */
export function connectionInfo() {
    const c = ctx();
    const cc = c.chatCompletionSettings || {};
    const tc = c.textCompletionSettings || {};
    const info = {
        mainApi: c.mainApi ?? null,
        onlineStatus: c.onlineStatus ?? null,
        maxContext: c.maxContext ?? null,
        responseTokens: null,
    };
    try { if (typeof c.getChatCompletionModel === 'function') info.chatCompletionModel = c.getChatCompletionModel(); } catch { /* older ST */ }
    if (c.mainApi === 'openai' || cc.chat_completion_source) {
        info.chatCompletionSource = cc.chat_completion_source ?? null;
        for (const k of ['reasoning_effort', 'show_thoughts', 'stream_openai', 'openai_max_tokens', 'temp_openai', 'custom_url', 'reverse_proxy']) {
            if (cc[k] !== undefined && cc[k] !== '') info[k] = cc[k];
        }
    }
    if (c.mainApi === 'textgenerationwebui' || tc.type) {
        info.textCompletionType = tc.type ?? null;
        if (tc.server_urls && tc.type) info.textCompletionUrl = tc.server_urls[tc.type] ?? null;
    }
    // the response length generateRaw uses: chat completion → openai_max_tokens, text completion → amount_gen
    info.responseTokens = c.mainApi === 'openai' ? (cc.openai_max_tokens ?? null) : (c.amount_gen ?? c.mainSettings?.amount_gen ?? null);
    return info;
}

/**
 * Run fn while recording every POST to SillyTavern's /api/ that the page makes.
 * This is how the exact endpoint, request body and raw server reply end up in the log.
 */
export async function captureNetwork(entry, fn) {
    const orig = globalThis.fetch;
    if (typeof orig !== 'function') return fn();
    const wrapped = async function (input, init) {
        const url = typeof input === 'string' ? input : (input?.url ?? String(input));
        const method = (init?.method || input?.method || 'GET').toUpperCase();
        if (method !== 'POST' || !/\/api\//.test(url)) return orig.call(this, input, init);
        const rec = { url, method, started: new Date().toISOString() };
        try { rec.requestBody = cut(pretty(typeof init?.body === 'string' ? init.body : init?.body ? '[non-text body]' : '')); } catch { /* ignore */ }
        entry.network.push(rec);
        try {
            const res = await orig.call(this, input, init);
            rec.status = res.status;
            rec.statusText = res.statusText;
            rec.ok = res.ok;
            try { rec.responseBody = cut(pretty(await res.clone().text())); } catch (e) { rec.responseBody = `[could not read body: ${e?.message || e}]`; }
            return res;
        } catch (e) {
            rec.networkError = e?.message || String(e);
            throw e;
        }
    };
    globalThis.fetch = wrapped;
    try { return await fn(); } finally { if (globalThis.fetch === wrapped) globalThis.fetch = orig; }
}

export function describeValue(v) {
    if (v === undefined) return 'undefined';
    if (v === null) return 'null';
    if (typeof v === 'string') return v;
    try { return JSON.stringify(v, null, 2); } catch { return String(v); }
}

/** Plain-text dump of one entry, for the Copy button. */
export function entryText(e) {
    if (!e) return 'No LLM call logged yet.';
    return JSON.stringify(e, null, 2);
}

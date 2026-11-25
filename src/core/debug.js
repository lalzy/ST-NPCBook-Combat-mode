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

// ── combat roll log (Debug on only) ─────────────────────────────────────

import { hooks } from '../engine/hooks.js';
import { describeRoll } from '../engine/system.js';

const MAX_ROLLS = 3000;
const rolls = [];
let waiting = [];

/** Every success roll, matched to the log line that reports it: [{ who, what, kind, total, target, success, crit, margin, dice, round, line }] */
export const rollLog = () => rolls;
export function clearRolls() { rolls.length = 0; waiting = []; }

function rollKind(what) {
    if (/→/.test(what)) return 'attack';
    if (/^resists\b/i.test(what)) return 'resist';
    if (/\b(dodge|parry|block)\b/i.test(what)) return 'defense';
    if (/free-form/i.test(what)) return 'free-form';
    return 'other';
}

export function startRollLog() {
    hooks.roll = (r) => { if (debugOn()) { waiting.push(r); if (waiting.length > 20) waiting.shift(); } };
    hooks.line = (st, line) => {
        if (!waiting.length) return;
        const i = waiting.findIndex(r => line.includes(describeRoll(r)));
        if (i < 0) return;
        const [r] = waiting.splice(i, 1);
        const head = line.slice(0, line.indexOf(describeRoll(r))).replace(/:\s*$/, '');
        const sp = head.indexOf(' ');
        const who = sp > 0 ? head.slice(0, sp) : head;
        const what = sp > 0 ? head.slice(sp + 1) : '';
        rolls.push({ who, what, kind: rollKind(what), total: r.total, target: r.target, value: r.value, test: r.test, vs: r.vsLabel || '', chance: r.chance, success: r.success, crit: r.crit, margin: r.margin, dice: r.dice, round: st.round, fight: st.title, line });
        while (rolls.length > MAX_ROLLS) rolls.shift();
    };
}

// chance that 3d6 rolls the target or less (rolls logged before game system packs; new rolls carry their own chance)
const LE = (() => {
    const n = Array(19).fill(0);
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) for (let c = 1; c <= 6; c++) n[a + b + c]++;
    const out = Array(19).fill(0);
    let acc = 0;
    for (let t = 3; t <= 18; t++) { acc += n[t]; out[t] = acc / 216; }
    return out;
})();
export const chance = (target) => (target < 3 ? 0 : target >= 18 ? 1 : LE[Math.floor(target)]);

/** Per combatant and kind: rolls, successes, expected successes, longest run of the same result. */
export function rollStats(list = rolls) {
    const groups = new Map();
    for (const r of list) {
        const key = `${r.who}\u0000${r.kind}`;
        if (!groups.has(key)) groups.set(key, { who: r.who, kind: r.kind, n: 0, ok: 0, expected: 0, variance: 0, run: 0, runOk: null, longest: 0, longestOk: null });
        const g = groups.get(key);
        g.n++;
        if (r.success) g.ok++;
        const p = Number.isFinite(r.chance) ? r.chance : chance(r.target);
        g.expected += p;
        g.variance += p * (1 - p);
        g.run = g.runOk === r.success ? g.run + 1 : 1;
        g.runOk = r.success;
        if (g.run > g.longest) { g.longest = g.run; g.longestOk = r.success; }
    }
    return [...groups.values()].sort((a, b) => a.who.localeCompare(b.who) || a.kind.localeCompare(b.kind));
}

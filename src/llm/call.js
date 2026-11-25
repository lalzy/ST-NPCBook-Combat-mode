import { ctx } from '../core/context.js';
import { captureNetwork, describeValue } from '../core/debug.js';

/**
 * One isolated LLM request: no chat history, no character card, nothing written to the chat.
 * Uses SillyTavern's generateRaw. Newer ST takes an options object, older ST takes positional args.
 * The reply length is SillyTavern's own (Response tokens in the connection settings): none is passed.
 * dbg: optional debug entry (src/core/debug.js). When given, the call style, the network traffic,
 * the raw return value and any error are written into it.
 */
export async function askLlm(prompt, systemPrompt, dbg = null) {
    const c = ctx();
    if (typeof c.generateRaw !== 'function') {
        const err = new Error('This SillyTavern version has no generateRaw. Paste the reply by hand instead.');
        if (dbg) dbg.error = { message: err.message, where: 'before the call', stack: null };
        throw err;
    }
    const positional = c.generateRaw.length >= 2;
    if (dbg) {
        dbg.call = positional
            ? { style: 'generateRaw(prompt, api=null, instructOverride=false, quietToLoud=false, systemPrompt)', responseLength: 'from SillyTavern connection' }
            : { style: 'generateRaw({ prompt, systemPrompt })', responseLength: 'from SillyTavern connection' };
    }
    const run = () => (positional
        ? c.generateRaw(prompt, null, false, false, systemPrompt)
        : c.generateRaw({ prompt, systemPrompt }));
    const started = Date.now();
    let out;
    try {
        out = dbg ? await captureNetwork(dbg, run) : await run();
    } catch (e) {
        if (dbg) {
            dbg.ms = Date.now() - started;
            dbg.error = { message: e?.message || String(e), name: e?.name || null, stack: e?.stack || null, where: 'SillyTavern generateRaw threw' };
        }
        throw e;
    }
    if (dbg) {
        dbg.ms = Date.now() - started;
        dbg.response = { type: out === null ? 'null' : typeof out, value: describeValue(out) };
    }
    const text = typeof out === 'string' ? out : String(out?.text ?? out ?? '');
    if (!text.trim()) {
        const err = new Error('The LLM returned an empty reply.');
        if (dbg) dbg.error = { message: err.message, where: 'generateRaw returned nothing usable', stack: null };
        throw err;
    }
    return text.trim();
}

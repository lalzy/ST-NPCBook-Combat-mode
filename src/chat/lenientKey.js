// Reading one key of a JSON block the way a small model writes it. Pure (no DOM, no SillyTavern): testable in Node.
// `util` is NPC Book's util ({ extractJsonKey, parseJson, dropEmptyFences }), passed in.
//
// Forgiven: the key in any case ("Combat"), no braces around the block, trailing commas, bare words, curly quotes
// (NPC Book's parseJson), a value written as a string, and a value that is never closed (the model stopped or forgot
// the brackets): it is read up to the end of its code fence (else the next tag, such as <npcs>, else the end of the
// message) and the open brackets are closed.

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Close what is still open at the end of a cut-off JSON text: an open string, a dangling comma / key, brackets. */
export function closeOpen(text) {
    let s = String(text ?? '').replace(/```[\s\S]*$/, '').trimEnd();
    const stack = [];
    let inStr = false;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (inStr) { if (ch === '\\') i++; else if (ch === '"') inStr = false; continue; }
        if (ch === '"') inStr = true;
        else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']');
        else if ((ch === '}' || ch === ']') && stack.length) stack.pop();
    }
    if (inStr) s += '"';
    // a dangling separator or a key without its value: drop it ("a": 1,  /  "a": 1, "b":  /  "a": 1, "b")
    for (let k = 0; k < 3; k++) s = s.replace(/,\s*$/, '').replace(/,?\s*"[^"]*"\s*:\s*$/, '').replace(/([{,])\s*"[^"]*"\s*$/, '$1').trimEnd();
    s = s.replace(/,\s*$/, '');
    return s + stack.reverse().join('');
}

/** A JSON value from its text, forgiving what can be forgiven. undefined when it cannot be read. */
export function lenientValue(raw, util) {
    const s = String(raw ?? '').trim();
    if (!s) return undefined;
    const tries = [() => JSON.parse(s), () => util.parseJson(s), () => util.parseJson(closeOpen(s))];
    for (const t of tries) {
        try {
            const v = t();
            // a value written as a string holding JSON
            if (typeof v === 'string' && /^\s*[[{]/.test(v)) { const inner = lenientValue(v, util); if (inner !== undefined) return inner; }
            if (v !== undefined) return v;
        } catch { /* next try */ }
    }
    return undefined;
}

/** Remove a code fence that holds nothing but brackets, commas and whitespace (what is left of a block once its keys are gone). */
function dropHollowFences(text) {
    return String(text).replace(/(^|\n)[ \t]*```[\w-]*[ \t]*\r?\n[\s{}[\],]*```[ \t]*(?=\r?\n|$)/g, '$1');
}

/**
 * Find a top-level key of a JSON block in a message (any letter case), read its value leniently and remove the key.
 * { found, value, cleaned, error }: `value` undefined (and `error` set) when nothing could be read; `cleaned` is the text
 * without the key, unchanged when the value could not be read.
 */
export function takeKey(text, key, util) {
    const src = String(text ?? '');
    const spellings = [...new Set([...src.matchAll(new RegExp(`"(${esc(key)})"\\s*:`, 'gi'))].map(m => m[1]))];
    for (const spelling of spellings) {
        const ex = util.extractJsonKey(src, spelling);
        if (!ex.found) continue; // only nested ones with this spelling (a list inside another key)
        if (!ex.error || !/unclosed/.test(ex.error)) {
            let value = ex.error ? lenientValue(ex.raw, util) : ex.value;
            if (typeof value === 'string' && /^\s*[[{]/.test(value)) value = lenientValue(value, util) ?? value; // JSON written as a string
            if (value === undefined) return { found: true, value, cleaned: src, error: ex.error };
            return { found: true, value, cleaned: dropHollowFences(ex.cleaned).replace(/\n{3,}/g, '\n\n').trim(), error: null };
        }
        // never closed: the value runs to the end of its code fence, else to the next tag (a <npcs> block), else to the end
        const valAt = src.length - ex.raw.length;
        const keyAt = src.lastIndexOf(`"${spelling}"`, valAt);
        const stop = /```|<\/?[a-z]/i.exec(src.slice(valAt));
        const end = stop ? valAt + stop.index : src.length;
        const value = lenientValue(src.slice(valAt, end), util);
        if (value === undefined) return { found: true, value, cleaned: src, error: ex.error };
        const lineStart = src.lastIndexOf('\n', keyAt - 1) + 1;
        const from = /^[ \t]*$/.test(src.slice(lineStart, keyAt)) ? lineStart : keyAt;
        // what is left of the block before the key (its opening brace, a comma) goes when nothing follows in the block
        const before = src.slice(0, from).replace(/,\s*$/, '\n');
        const cut = before.replace(/\n?[ \t]*[{[][\s{[]*$/, '\n') + src.slice(end);
        return { found: true, value, cleaned: dropHollowFences(util.dropEmptyFences(cut)).replace(/\n{3,}/g, '\n\n').trim(), error: null };
    }
    return { found: false, value: undefined, cleaned: src, error: null };
}

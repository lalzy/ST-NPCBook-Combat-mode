/** Escape a value for HTML. */
export function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Lowercase, drop "damage"/"dmg", collapse non-alphanumerics to single spaces. */
export function norm(s) {
    return String(s ?? '').toLowerCase().replace(/\b(damage|dmg)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Escape for use inside a RegExp. */
export function rx(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** "+2" / "-1" / "" */
export function signed(n) {
    return n ? (n > 0 ? `+${n}` : `${n}`) : '';
}

/** First finite number among the arguments. */
export function firstNumber(...vals) {
    for (const v of vals) {
        if (v === undefined || v === null || v === '') continue;
        const n = Number(v);
        if (Number.isFinite(n)) return n;
    }
    return undefined;
}

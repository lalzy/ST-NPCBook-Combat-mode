// Rule formulas such as "-{HPMAX}", "-{HPMAX} * 2", "floor({HPMAX} / 2)" or a plain "-2".
// Safe arithmetic only: numbers, {VARIABLES}, + - * /, brackets, floor ceil round abs min max. No eval.

const FN = { floor: Math.floor, ceil: Math.ceil, round: Math.round, abs: Math.abs, min: Math.min, max: Math.max };

/** Variables a rule formula can use for a combatant. */
export const formulaVars = (c) => ({ HPMAX: Number(c?.maxHp) || 0, HP: Number(c?.hp) || 0, FPMAX: Number(c?.maxFp) || 0, FP: Number(c?.fp) || 0 });

/** Problem with a formula ('' when it is fine). An empty formula is fine (it means "off"). */
export function formulaError(src) {
    if (String(src ?? '').trim() === '') return '';
    try { run(src, { HPMAX: 10, HP: 10, FPMAX: 10, FP: 10 }); return ''; } catch (e) { return e.message; }
}

/** Value of a formula, or null when it is empty or broken. */
export function evalFormula(src, vars = {}) {
    if (src === null || src === undefined || String(src).trim() === '') return null;
    try {
        const v = run(src, vars);
        return Number.isFinite(v) ? v : null;
    } catch { return null; }
}

function run(src, vars) {
    const text = String(src);
    const toks = [];
    const rx = /\s*(?:(\d+(?:\.\d+)?)|\{\s*([A-Za-z_]+)\s*\}|([A-Za-z_]+)|([-+*/(),]))/y;
    let pos = 0;
    while (pos < text.length) {
        if (/^\s*$/.test(text.slice(pos))) break;
        rx.lastIndex = pos;
        const m = rx.exec(text);
        if (!m) throw new Error(`can't read "${text.slice(pos).trim()}"`);
        pos = rx.lastIndex;
        if (m[1] !== undefined) toks.push({ n: Number(m[1]) });
        else if (m[2] !== undefined) {
            const k = m[2].toUpperCase();
            if (!(k in vars)) throw new Error(`unknown variable {${m[2]}}`);
            toks.push({ n: Number(vars[k]) || 0 });
        } else if (m[3] !== undefined) {
            if (!FN[m[3].toLowerCase()]) throw new Error(`unknown name "${m[3]}" (variables go in braces, e.g. {HPMAX})`);
            toks.push({ f: m[3].toLowerCase() });
        } else toks.push({ op: m[4] });
    }
    let i = 0;
    const peek = () => toks[i]?.op;
    const atom = () => {
        const t = toks[i++];
        if (!t) throw new Error('formula ends too early');
        if (t.n !== undefined) return t.n;
        if (t.op === '(') { const v = expr(); if (toks[i++]?.op !== ')') throw new Error('missing )'); return v; }
        if (t.op === '-') return -atom();
        if (t.op === '+') return atom();
        if (t.f) {
            if (toks[i++]?.op !== '(') throw new Error(`${t.f} needs brackets`);
            const args = [expr()];
            while (peek() === ',') { i++; args.push(expr()); }
            if (toks[i++]?.op !== ')') throw new Error('missing )');
            return FN[t.f](...args);
        }
        throw new Error(`unexpected "${t.op}"`);
    };
    const term = () => {
        let v = atom();
        while (peek() === '*' || peek() === '/') { const op = toks[i++].op; const r = atom(); v = op === '*' ? v * r : v / r; }
        return v;
    };
    const expr = () => {
        let v = term();
        while (peek() === '+' || peek() === '-') { const op = toks[i++].op; const r = term(); v = op === '+' ? v + r : v - r; }
        return v;
    };
    const v = expr();
    if (i < toks.length) throw new Error(`unexpected "${toks[i].op ?? toks[i].n ?? toks[i].f}"`);
    return v;
}

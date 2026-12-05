// Rule formulas such as "-{HPMAX}", "-{HPMAX} * 2", "floor({HPMAX} / 2)" or a plain "-2".
// Safe arithmetic only: numbers, {VARIABLES}, + - * /, comparisons (< <= > >= == != give 1 or 0), brackets,
// floor ceil round abs min max sqrt pow log10 and if(test, then, else). No eval.

const FN = {
    floor: Math.floor, ceil: Math.ceil, round: Math.round, abs: Math.abs, min: Math.min, max: Math.max,
    sqrt: (x) => Math.sqrt(Math.max(0, x)), pow: (a, b) => Math.pow(a, b), log10: (x) => (x > 0 ? Math.log10(x) : 0),
    if: (c, a, b = 0) => (c ? a : b),
};

/** Attribute keys as formula variables: "ST" → "ST", "Will" → "WILL" (letters, digits and _ only). */
const varKey = (k) => String(k).toUpperCase().replace(/[^A-Z0-9_]/g, '_');

/**
 * Variables a rule formula can use for a combatant: {HPMAX} {HP} {FPMAX} {FP} {FPUSED} (FPMAX - FP: what was used, for resources that count up) {MOVE} {DR} {AC} (the sheet's armor class), and each sheet
 * attribute as {A_<key>} ({A_ST}, {A_HT}…). Formulas about two combatants also get the other one's under T_
 * ({T_HP}, {T_ST}…) from pairVars.
 */
export const formulaVars = (c) => {
    const v = { HPMAX: Number(c?.maxHp) || 0, HP: Number(c?.hp) || 0, FPMAX: Number(c?.maxFp) || 0, FP: Number(c?.fp) || 0, FPUSED: (Number(c?.maxFp) || 0) - (Number(c?.fp) || 0), MOVE: Number(c?.move) || 0, DR: Number(c?.dr) || 0, AC: Number(c?.ac) || 0 };
    for (const [k, n] of Object.entries(c?.attrs || {})) if (Number.isFinite(Number(n))) v[`A_${varKey(k)}`] = Number(n);
    // more variables from the engine (engine/vars.js: worn / held tags, effects, conditions, hit locations, terrain, allies)
    if (c) for (const fn of SOURCES) Object.assign(v, fn(c) || {});
    return v;
};

/** Functions (c) => { NAME: n } adding formula variables to formulaVars (registered by the engine). */
const SOURCES = [];
export const addVarSource = (fn) => { if (!SOURCES.includes(fn)) SOURCES.push(fn); };

/**
 * Counting variables: {WORN_<tag>}, {HELD_<tag>}, {FX_<effect>}, {COND_<condition>}, {LOCS_<location or group>},
 * {TERRAIN_<terrain>}, {SKILL_<skill>}, {LATCH_<effect>}, {HOLDING_<condition>}, {LOST_<condition>} (and the other one's under T_). One that names nothing there is 0, not an error.
 */
const COUNT_RX = /^(T_)?(WORN|HELD|FX|COND|LOCS|TERRAIN|SKILL|HOLDING|LOST|LATCH)_/;
export { varKey };

/** Variables of `a` with those of `t` added as T_… ({T_HP}, {T_ST} for the attribute ST). */
export function pairVars(a, t, extra = {}) {
    const out = { ...formulaVars(a) };
    if (t) for (const [k, n] of Object.entries(formulaVars(t))) out[`T_${k.replace(/^A_/, '')}`] = n;
    return { ...out, ...extra };
}

/**
 * Attribute variables ({A_x}, {T_x}) depend on the sheet, roll variables ({S_x} symbols, {L_x} result levels) on the
 * game system pack: accepted when a formula is checked.
 */
const lenient = (vars) => new Proxy(vars, { has: (o, k) => k in o || /^(A|T|S|L)_/.test(String(k)) || COUNT_RX.test(String(k)) || ['ALLIES', 'ENEMIES', 'WORN', 'LOCS'].includes(String(k)), get: (o, k) => (k in o ? o[k] : 1) });

/** Problem with a formula ('' when it is fine). An empty formula is fine (it means "off"). */
export function formulaError(src, extra = []) {
    if (String(src ?? '').trim() === '') return '';
    try { run(src, lenient({ HPMAX: 10, HP: 10, FPMAX: 10, FP: 10, FPUSED: 0, MOVE: 5, DR: 1, ...Object.fromEntries(extra.map(k => [String(k).toUpperCase(), 1])) })); return ''; } catch (e) { return e.message; }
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
    const rx = /\s*(?:(\d+(?:\.\d+)?)|\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}|([A-Za-z_][A-Za-z0-9_]*)|(<=|>=|==|!=|[<>]|[-+*/(),]))/y;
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
            if (!(k in vars) && !COUNT_RX.test(k)) throw new Error(`unknown variable {${m[2]}}`);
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
    const sumx = () => {
        let v = term();
        while (peek() === '+' || peek() === '-') { const op = toks[i++].op; const r = term(); v = op === '+' ? v + r : v - r; }
        return v;
    };
    const CMP = { '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b, '==': (a, b) => a === b, '!=': (a, b) => a !== b };
    const expr = () => {
        let v = sumx();
        while (CMP[peek()]) { const op = toks[i++].op; const r = sumx(); v = CMP[op](v, r) ? 1 : 0; }
        return v;
    };
    const v = expr();
    if (i < toks.length) throw new Error(`unexpected "${toks[i].op ?? toks[i].n ?? toks[i].f}"`);
    return v;
}

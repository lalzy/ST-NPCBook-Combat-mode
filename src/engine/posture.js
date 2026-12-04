/**
 * Postures (rules.postures): standing, crouching, lying down… whatever the rules name. What each posture does (its
 * modifiers) and what it costs to change from one to another come from the rules; the engine only reads them.
 *
 * On a combatant: c.posture = { name, mods, against, text } (a copy of the rules' entry), or null when the rules have
 * no postures. Its modifiers count like a condition's (condMod), read live with the combatant's values ({HP}, {MOVE}…);
 * `against` entries only count for attacks whose keywords match their `only` list (the attacker's weapon or ability).
 */
import { evalFormula, formulaVars } from '../core/formula.js';
import { onlyMatches } from './homebrew.js';
import { signed } from '../core/text.js';
import { costWords } from './economy.js';

/** Do the rules have postures at all? */
export const posturesOn = (rules) => !!rules?.postures?.list?.length;

/** A posture of the rules by its name or one of its words (case ignored), or null. */
export function findPosture(rules, name) {
    const n = String(name ?? '').trim().toLowerCase();
    if (!n || !posturesOn(rules)) return null;
    const L = rules.postures.list;
    return L.find(x => x.name.toLowerCase() === n) || L.find(x => x.words.includes(n)) || null;
}

/** The posture fighters start in (rules.postures.default, else the first one). */
export const defaultPosture = (rules) => findPosture(rules, rules?.postures?.default) || rules?.postures?.list?.[0] || null;

/** The combatant's copy of a rules posture. */
export const postureEntry = (p) => (p ? { name: p.name, mods: { ...p.mods }, against: structuredClone(p.against || []), text: p.text || '' } : null);

/** The posture a fighter starts in: the one asked for (setup, the character sheet) when the rules know it, else the default. */
export function startPosture(rules, ...asked) {
    if (!posturesOn(rules)) return null;
    for (const a of asked) { const p = findPosture(rules, a); if (p) return postureEntry(p); }
    return postureEntry(defaultPosture(rules));
}

/**
 * What changing from posture `from` to `to` costs: 'free' · a number of actions · 'turn' · 'never'.
 * The most exact rules.postures.moves entry wins (from + to, then any → to, then from → any, then any → any).
 * With no moves at all, every change costs rules.economy.costs.posture (else one action). Costs are economy costs
 * ("free", "turn", "never", a number of actions, "move", "2 main"…).
 */
export function postureCost(rules, from, to) {
    const moves = rules?.postures?.moves || [];
    if (!moves.length) return rules?.economy?.kinds?.length ? (rules.economy.costs?.posture ?? 1) : 1;
    const f = String(from || ''), t = String(to || '');
    const hit = moves.find(m => m.from === f && m.to === t) || moves.find(m => m.from === '*' && m.to === t)
        || moves.find(m => m.from === f && m.to === '*') || moves.find(m => m.from === '*' && m.to === '*');
    return hit ? hit.cost : 'never';
}

/** A cost as words: "free", "1 action", "1 move", "the whole turn", "not allowed". */
export const costText = (cost, rules = null) => (rules ? costWords(rules, cost) : cost === 'free' ? 'free' : cost === 'turn' ? 'the whole turn' : cost === 'never' ? 'not allowed' : `${cost} action${cost === 1 ? '' : 's'}`);

/** Modifier for `stat` from c's posture (against attack `w`, for the `against` entries). */
export function postureMod(c, stat, w = null) {
    const p = c?.posture;
    if (!p) return 0;
    const v = formulaVars(c);
    const read = (mods) => {
        let m = 0;
        for (const [k, f] of Object.entries(mods || {})) {
            const hit = k === stat || (k === 'all' && ['attack', 'defense', 'skill', 'resist', 'reaction'].includes(stat));
            if (hit) m += Math.round(evalFormula(f, v) ?? 0);
        }
        return m;
    };
    let m = read(p.mods);
    for (const a of p.against || []) if (w && onlyMatches(a.only, w)) m += read(a.mods);
    return m;
}

/** "prone (-4 attack, -3 defense)" for logs, cards and the LLM. */
export function postureText(c) {
    const p = c?.posture;
    if (!p) return '';
    const v = formulaVars(c);
    const bits = Object.entries(p.mods || {}).map(([k, f]) => [k, Math.round(evalFormula(f, v) ?? 0)]).filter(([, n]) => n).map(([k, n]) => `${signed(n)} ${k}`);
    for (const a of p.against || []) {
        const b = Object.entries(a.mods).map(([k, f]) => [k, Math.round(evalFormula(f, v) ?? 0)]).filter(([, n]) => n).map(([k, n]) => `${signed(n)} ${k}`);
        if (b.length) bits.push(`${b.join(', ')} vs ${a.only.join('/') || 'any'}`);
    }
    return `${p.name}${bits.length ? ` (${bits.join(', ')})` : ''}`;
}

/** Changes `c` can make from its posture now: [{ name, cost }] (not the ones the rules don't allow). */
export function postureChoices(rules, c) {
    if (!posturesOn(rules)) return [];
    const from = c?.posture?.name || '';
    return rules.postures.list.filter(p => p.name !== from).map(p => ({ name: p.name, cost: postureCost(rules, from, p.name) })).filter(x => x.cost !== 'never');
}

/** Put `c` in posture `name` (no cost: knocked down, set by hand). Returns the posture, or null when the rules don't know it. */
export function putInPosture(rules, c, name) {
    const p = findPosture(rules, name);
    if (!p) return null;
    c.posture = postureEntry(p);
    return c.posture;
}

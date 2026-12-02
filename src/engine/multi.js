/**
 * Abilities with charges (the sheet's [+] Charges on an ability: "targets", a number or a formula on {LEVEL} = its
 * level and {N} = the extra power it is used with): one cast, paid once, gives that many charges, and each charge goes
 * at its own target (a step's `targets`). Three darts at three foes, or all three at one.
 */
import { evalFormula, formulaVars } from '../core/formula.js';
import { levelOf } from './homebrew.js';

/** How many charges one use of `w` by `a` gives: 1 for an ordinary attack or ability. */
export function chargesOf(a, w) {
    if (!w?.ability || !w.multi) return 1;
    const v = evalFormula(w.multi, { ...formulaVars(a), LEVEL: levelOf(a, w), N: Number(w.power) || 0 });
    return v === null || !Number.isFinite(v) ? 1 : Math.max(1, Math.floor(v));
}

/** The target id of each of `n` charges: the step's `targets` in order, a missing one takes the first (else `fallback`). */
export function chargeTargets(step, n, fallback) {
    const list = (Array.isArray(step?.targets) ? step.targets : []).filter(Boolean);
    const first = list[0] || step?.target || fallback || null;
    return Array.from({ length: n }, (_, i) => list[i] || first);
}

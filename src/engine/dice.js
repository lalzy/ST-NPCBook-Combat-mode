let forced = [];

/** Tests only: queue exact die faces to be returned by the next rolls. */
export function forceDice(...faces) { forced.push(...faces.flat()); }
export function clearForcedDice() { forced = []; }

function uint32() {
    return crypto.getRandomValues(new Uint32Array(1))[0];
}

/** Unbiased integer in [1, sides]. */
export function rollDie(sides = 6) {
    if (forced.length) return forced.shift();
    if (sides <= 1) return 1;
    const limit = Math.floor(0x100000000 / sides) * sides;
    let x;
    do { x = uint32(); } while (x >= limit);
    return (x % sides) + 1;
}

export function rollDice(n, sides = 6) {
    return Array.from({ length: Math.max(0, Math.floor(n) || 0) }, () => rollDie(sides));
}

export const sum = (a) => a.reduce((x, y) => x + y, 0);

/**
 * 3d6 roll-under check. Criticals only apply when the rules pack defines them.
 * @returns {{dice:number[], total:number, target:number, success:boolean, crit:null|'success'|'failure', margin:number}}
 */
export function successRoll(target, rules) {
    const dice = rollDice(3);
    const total = sum(dice);
    let crit = null;
    if (rules.critSuccessMax !== null && total <= rules.critSuccessMax) crit = 'success';
    else if (rules.critFailureMin !== null && total >= rules.critFailureMin) crit = 'failure';
    const success = crit ? crit === 'success' : total <= target;
    return { dice, total, target, success, crit, margin: target - total };
}

export function describeRoll(r) {
    const verdict = r.crit
        ? `critical ${r.crit}`
        : r.success ? `success by ${r.margin}` : `failure by ${-r.margin}`;
    return `${r.dice.join(' + ')} = ${r.total} vs ${r.target} · ${verdict}`;
}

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

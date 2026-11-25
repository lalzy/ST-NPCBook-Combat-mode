/** Optional observers (debug only). The engine works the same with them unset. */
export const hooks = {
    roll: null, // (rollResult) => void, after every success roll
    line: null, // (st, line) => void, after every engine log line
};

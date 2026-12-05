// Dice: Roll Dice rolls them (window.RollDice.rollDie: it owns rolling).

// A step that pauses for a player's choice is run again from its start with the same dice (choices.js): while a
// tape runs, every face is recorded, and a replay hands back the recorded faces first.
let tape = null;
export function startTape(replay = []) { tape = { replay: [...replay], got: [] }; }
export function stopTape() { const t = tape; tape = null; return t ? t.got : []; }

export function rollDie(sides = 6) {
    const f = rollFace(sides);
    if (tape) tape.got.push(f);
    return f;
}

function rollFace(sides) {
    if (tape?.replay.length) return tape.replay.shift();
    return window.RollDice.rollDie(sides);
}

export function rollDice(n, sides = 6) {
    return Array.from({ length: Math.max(0, Math.floor(n) || 0) }, () => rollDie(sides));
}

export const sum = (a) => a.reduce((x, y) => x + y, 0);

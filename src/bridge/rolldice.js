/** Everything this extension needs from Roll Dice goes through here. */

export function waitForRollDice(timeoutMs = 20000) {
    return new Promise((resolve) => {
        if (window.RollDice) return resolve(window.RollDice);
        const onReady = (e) => { clearTimeout(timer); resolve(e.detail || window.RollDice); };
        const timer = setTimeout(() => { document.removeEventListener('rolldice:ready', onReady); resolve(null); }, timeoutMs);
        document.addEventListener('rolldice:ready', onReady, { once: true });
    });
}

/** Characters from Roll Dice's registered sheet sources (e.g. NPC Book). Throws with a readable reason. */
export function getCharacters() {
    const rd = window.RollDice;
    if (!rd) throw new Error('Roll Dice is not installed or not enabled. Combat Mode needs it.');
    if (typeof rd.getCharacters !== 'function') throw new Error('Roll Dice is too old. Update it to version 3 or later.');
    return rd.getCharacters() || [];
}

export function insertIntoInput(text) {
    if (window.RollDice?.insertIntoInput) return window.RollDice.insertIntoInput(text);
    const ta = document.getElementById('send_textarea');
    if (ta) { ta.value = ta.value ? `${ta.value}\n${text}` : text; ta.dispatchEvent(new Event('input', { bubbles: true })); }
}

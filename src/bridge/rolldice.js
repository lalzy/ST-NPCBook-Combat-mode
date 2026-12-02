/** Everything this extension needs from Roll Dice goes through here. */

/**
 * Tell Roll Dice that Combat Mode is running: its popup then offers checks only, because attacks,
 * defenses and damage are rolled here.
 */
export function announceCombat(rd = window.RollDice) {
    try { rd?.setCombatActive(true); } catch (e) { console.warn('[Combat Mode] Roll Dice handshake failed', e); }
}

let announcing = false;

export function waitForRollDice(timeoutMs = 20000) {
    // Roll Dice may load (or reload) after this extension: say it again whenever it announces itself
    if (!announcing) { announcing = true; document.addEventListener('rolldice:ready', (e) => announceCombat(e.detail || window.RollDice)); }
    return new Promise((resolve) => {
        if (window.RollDice) { announceCombat(window.RollDice); return resolve(window.RollDice); }
        const onReady = (e) => { clearTimeout(timer); resolve(e.detail || window.RollDice); };
        const timer = setTimeout(() => { document.removeEventListener('rolldice:ready', onReady); resolve(null); }, timeoutMs);
        document.addEventListener('rolldice:ready', onReady, { once: true });
    });
}

/** Characters from Roll Dice's registered sheet sources (e.g. NPC Book). Throws with a readable reason. */
export function getCharacters() {
    const rd = window.RollDice;
    if (!rd) throw new Error('Roll Dice is not installed or not enabled. Combat Mode needs it.');
    return rd.getCharacters() || [];
}


/**
 * Send text to the main chat as the user's message and ask for the reply, as if typed and sent.
 * Whatever is in the message box stays there. Needs SillyTavern's sendMessageAsUser and generate.
 */
export async function sendAsUser(text) {
    const c = SillyTavern.getContext();
    if (typeof c.sendMessageAsUser !== 'function' || typeof c.generate !== 'function') throw new Error('Combat Mode needs a SillyTavern version with sendMessageAsUser and generate in its context.');
    // generate() would also send what is in the message box: keep it aside until the reply is done
    const ta = document.getElementById('send_textarea');
    const typed = ta?.value || '';
    if (ta && typed) ta.value = '';
    try {
        await c.sendMessageAsUser(text);
        await c.generate('normal');
    } finally {
        if (ta && typed && !ta.value) { ta.value = typed; ta.dispatchEvent(new Event('input', { bubbles: true })); }
    }
}

/** Everything this extension needs from Roll Dice goes through here. */

/**
 * Tell Roll Dice that Combat Mode is running (Roll Dice API 5+): its popup then offers checks only, because attacks,
 * defenses and damage are rolled here. Older Roll Dice has no setCombatActive and is left alone.
 */
export function announceCombat(rd = window.RollDice) {
    try { if (typeof rd?.setCombatActive === 'function') rd.setCombatActive(true); } catch (e) { console.warn('[Combat Mode] Roll Dice handshake failed', e); }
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
    if (typeof rd.getCharacters !== 'function') throw new Error('Roll Dice is too old. Update it to version 3 or later.');
    return rd.getCharacters() || [];
}

export function insertIntoInput(text) {
    if (window.RollDice?.insertIntoInput) return window.RollDice.insertIntoInput(text);
    const ta = document.getElementById('send_textarea');
    if (ta) { ta.value = ta.value ? `${ta.value}\n${text}` : text; ta.dispatchEvent(new Event('input', { bubbles: true })); }
}

/**
 * Send text to the main chat as the user's message and ask for the reply, as if typed and sent.
 * Whatever is in the message box stays there. Returns false when this SillyTavern can't send for us.
 */
export async function sendAsUser(text) {
    const c = SillyTavern.getContext();
    if (typeof c.sendMessageAsUser === 'function' && typeof c.generate === 'function') {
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
        return true;
    }
    // older SillyTavern: through the message box and its Send button (what you had typed is put back)
    const ta = document.getElementById('send_textarea');
    const btn = document.getElementById('send_but');
    if (!ta || !btn) return false;
    const typed = ta.value;
    ta.value = text;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    btn.click();
    if (typed) setTimeout(() => { if (!ta.value) { ta.value = typed; ta.dispatchEvent(new Event('input', { bubbles: true })); } }, 500);
    return true;
}

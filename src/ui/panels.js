/**
 * Panels other extensions add to the combat screen (window.CombatMode.api.addPanel): a map, a token list… Each is
 * drawn after every redraw of the screen, in its own box: the phone design under the roster, the desktop design above
 * the transcript. Clicks and changes inside a panel stay in it (the screen's own handlers never see them).
 */
import { esc } from '../core/text.js';

const panels = [];

/** panel = { id, title, render(el, st) }. Returns a function that removes it. */
export function addPanel(panel) {
    removePanel(panel.id);
    panels.push(panel);
    return () => removePanel(panel.id);
}

function removePanel(id) {
    const i = panels.findIndex(p => p.id === id);
    if (i >= 0) panels.splice(i, 1);
}

/** Draw every panel into `host` (a fresh element after each redraw). */
export function drawPanels(host, st, { prepend = false } = {}) {
    if (!host || !panels.length) return;
    const wrap = document.createElement('div');
    wrap.className = 'gc-ext-panels';
    for (const p of panels) {
        const box = document.createElement('section');
        box.className = 'gc-ext-panel';
        box.dataset.extPanel = p.id;
        box.innerHTML = `${p.title ? `<h4 class="gc-ext-title">${esc(p.title)}</h4>` : ''}<div class="gc-ext-body"></div>`;
        for (const ev of ['click', 'change', 'input']) box.addEventListener(ev, (e) => e.stopPropagation());
        wrap.appendChild(box);
        try { p.render(box.querySelector('.gc-ext-body'), st); } catch (e) { console.warn(`[Combat Mode] panel "${p.id}" failed to draw`, e); }
    }
    if (prepend) host.prepend(wrap); else host.appendChild(wrap);
}

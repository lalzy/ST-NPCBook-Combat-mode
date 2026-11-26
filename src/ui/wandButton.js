import { MODULE } from '../core/constants.js';
import { ctx, chatMeta } from '../core/context.js';
import { openSetup } from './setup.js';
import { openArena, isOpen } from './arena.js';

const ID = 'combat_mode_wand';

/** Resume the chat's saved fight, or set up a new one. */
export function startOrResume() {
    if (isOpen()) return;
    const saved = chatMeta()?.[MODULE];
    if (saved && saved.combatants) return openArena(saved);
    openSetup().catch(e => console.error('[Combat Mode]', e));
}

function addWandButton() {
    if (document.getElementById(ID)) return;
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return;
    const item = document.createElement('div');
    item.id = ID;
    item.className = 'list-group-item flex-container flexGap5';
    item.title = 'Start (or resume) combat mode';
    item.innerHTML = '<div class="fa-solid fa-shield-halved extensionsMenuExtensionButton"></div><span>Combat mode</span>';
    item.addEventListener('click', () => {
        const btn = document.getElementById('extensionsMenuButton');
        if (document.getElementById('extensionsMenu')?.style.display !== 'none') btn?.click();
        startOrResume();
    });
    menu.appendChild(item);
}

export function mountWandButton() {
    addWandButton();
    if (document.getElementById(ID)) return;
    const t = setInterval(() => { addWandButton(); if (document.getElementById(ID)) clearInterval(t); }, 500);
    setTimeout(() => clearInterval(t), 30000);
}

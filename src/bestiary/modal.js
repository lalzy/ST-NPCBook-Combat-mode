// Bestiary window: a list of enemy cards on the left, the selected card on the right.
// It looks like NPC Book's own window (same classes) and opens on top of it. The card has the same tabs other
// extensions add to NPC cards (e.g. the character sheet from NPC Book Character Sheet), through NPC Book's getCardTabs().
import { ctx } from '../core/context.js';
import { esc } from '../core/text.js';
import { bestiary, getCard, putCard, removeCard, idTaken, uniqueId, validId, isBuiltInCard } from './store.js';

const state = { selected: null, isNew: false, draftExt: {}, tab: 'card' };
const api = () => window.NPCBook || null;
const clone = (x) => JSON.parse(JSON.stringify(x ?? null));
const HEX_RE = /^#[0-9a-f]{6}$/i;
const TITLE = 'Bestiary';

function initials(name) {
    return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
}

function avatar(t, cls) {
    const a = api();
    if (a?.ui?.avatarHtml) return a.ui.avatarHtml(t, t?.name || '?', cls);
    return t?.portrait ? `<img class="npcb-ava ${cls}" src="${esc(t.portrait)}" alt="">` : `<div class="npcb-ava npcb-ava-fallback ${cls}">${esc(initials(t?.name))}</div>`;
}

const traitKeys = (t) => {
    const keys = api()?.getSettings()?.traitKeys;
    return [...new Set([...(Array.isArray(keys) && keys.length ? keys : ['race', 'age', 'gender', 'role']), ...Object.keys(t?.traits || {})])];
};

const presentIds = () => new Set((api()?.getScene()?.roster || []).map(r => r.id));
const hasChat = () => !!ctx().getCurrentChatId?.();

function ensureModal() {
    if ($('#gc_bestiary').length) return $('#gc_bestiary');
    const modal = $(`
    <div id="gc_bestiary" class="npcb-modal gc-bestiary" style="display:none">
      <div class="npcb-modal-panel">
        <div class="npcb-modal-head">
          <b><i class="fa-solid fa-dragon"></i> Bestiary</b>
          <small class="npcb-dim">enemies &amp; monsters</small>
          <span class="npcb-spacer"></span>
          <div class="menu_button gc-bst-from-npc" title="Move a card from NPC Book's NPC Library into the Bestiary"><i class="fa-solid fa-arrow-right-to-bracket"></i> From NPC Book</div>
          <div class="menu_button gc-bst-import" title="Import JSON"><i class="fa-solid fa-file-import"></i></div>
          <div class="menu_button gc-bst-export-all" title="Export the whole Bestiary as JSON"><i class="fa-solid fa-file-export"></i></div>
          <div class="menu_button gc-bst-close" title="Back to NPC Book"><i class="fa-solid fa-xmark"></i></div>
          <input type="file" class="gc-bst-import-file" accept=".json,application/json" hidden>
        </div>
        <div class="npcb-modal-body">
          <div class="npcb-lib-side">
            <div class="npcb-row">
              <input type="search" class="text_pole npcb-lib-search gc-bst-search" placeholder="Search enemies…">
              <div class="menu_button gc-bst-new" title="New enemy"><i class="fa-solid fa-plus"></i></div>
            </div>
            <div class="npcb-lib-list gc-bst-list"></div>
          </div>
          <div class="npcb-lib-editor gc-bst-editor"></div>
        </div>
      </div>
    </div>`);
    $('body').append(modal);
    modal.on('click', (e) => { if (e.target === modal[0]) closeBestiary(); });
    modal.on('click', '.gc-bst-close', closeBestiary);
    modal.on('input', '.gc-bst-search', renderList);
    modal.on('click', '.gc-bst-item', (e) => select(String($(e.currentTarget).data('id'))));
    modal.on('click', '.gc-bst-new', () => select(null, true));
    modal.on('click', '.gc-bst-export-all', () => download(Object.values(bestiary()), 'bestiary.json'));
    modal.on('click', '.gc-bst-import', () => modal.find('.gc-bst-import-file').trigger('click'));
    modal.on('change', '.gc-bst-import-file', importFile);
    modal.on('click', '.gc-bst-from-npc', (e) => openFromNpcPicker(e.currentTarget));
    return modal;
}

export function openBestiary(id = null) {
    const modal = ensureModal();
    modal.css('display', 'flex');
    renderList();
    const first = id ?? (state.selected && getCard(state.selected) ? state.selected : null) ?? Object.values(bestiary()).sort(byName)[0]?.id ?? null;
    select(first, !first);
}

export function closeBestiary() {
    $('#gc_bestiary').hide();
    $('.gc-bst-pop').remove();
}

/** Redraw the list (and the open card when it changed outside), e.g. after the tracker added an enemy. */
export function refreshBestiary() {
    if (!$('#gc_bestiary').is(':visible')) return;
    renderList();
}

const byName = (a, b) => String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id));
const norm = (s) => String(s ?? '').toLowerCase();

function renderList() {
    const modal = $('#gc_bestiary');
    if (!modal.length) return;
    const q = norm(modal.find('.gc-bst-search').val()).trim();
    const present = presentIds();
    const all = Object.values(bestiary()).filter(t => t?.id).sort(byName);
    const hits = q ? all.filter(t => norm(`${t.name} ${t.id} ${t.description} ${Object.values(t.traits || {}).join(' ')}`).includes(q)) : all;
    const list = modal.find('.gc-bst-list');
    if (!hits.length) { list.html(`<div class="npcb-empty">${q ? 'No matching enemies.' : 'No enemies yet. The LLM adds them when it marks a new character as an enemy, or press + to make one.'}</div>`); return; }
    list.html(hits.map(t => `
        <div class="npcb-lib-item gc-bst-item ${t.id === state.selected && !state.isNew ? 'active' : ''}" data-id="${esc(t.id)}">
          ${avatar(t, 'npcb-ava-sm')}
          <div class="npcb-lib-item-text"><div>${esc(t.name)} ${present.has(t.id) ? '<i class="fa-solid fa-circle npcb-present-dot" title="In this scene"></i>' : ''}${t.auto ? ' <small class="npcb-badge">auto</small>' : ''}${isBuiltInCard(t) ? ' <small class="npcb-badge" title="The rules template brings it">built-in</small>' : ''}</div>
          <small class="npcb-dim">${esc(t.id)}</small></div>
        </div>`).join(''));
}

function cardTabs() {
    try { return api()?.getCardTabs() || []; } catch (e) { console.warn('[Combat Mode] getCardTabs failed', e); return []; }
}

function select(id, isNew = false, tab = null) {
    state.selected = isNew ? null : id;
    state.isNew = isNew;
    if (tab) state.tab = tab;
    renderList();
    const ed = $('#gc_bestiary .gc-bst-editor');
    const t = isNew ? { id: '', name: '', portrait: '', description: '', details: '', traits: {}, color: '', ext: {} } : getCard(id);
    if (!t) { ed.html('<div class="npcb-empty">Select or create an enemy.</div>'); return; }
    const tabs = cardTabs();
    if (state.tab !== 'card' && !tabs.some(x => `ext:${x.id}` === state.tab)) state.tab = 'card';
    state.draftExt = clone(t.ext || {});
    const present = !isNew && presentIds().has(t.id);
    const tabBtn = (key, label) => `<div class="npcb-tab ${state.tab === key ? 'active' : ''}" data-tab="${esc(key)}">${esc(label)}</div>`;
    const pane = (key, html) => `<div class="npcb-tabpane" data-pane="${esc(key)}" ${state.tab === key ? '' : 'style="display:none"'}>${html}</div>`;
    ed.html(`
      <div class="npcb-tabs">${tabBtn('card', 'Card')}${tabs.map(x => tabBtn(`ext:${x.id}`, x.label)).join('')}</div>
      ${pane('card', `
      <div class="npcb-ed-top">
        <div class="gc-bst-portrait">${avatar(t, 'npcb-ava-lg')}</div>
        <div class="npcb-ed-ident">
          <label>ID ${isNew ? '<small class="npcb-dim">(unique across the Bestiary and NPC Book, cannot be changed later)</small>' : '<small class="npcb-dim">(locked)</small>'}
            <input class="text_pole gc-bst-id" value="${esc(t.id)}" ${isNew ? '' : 'disabled'} placeholder="auto from name"></label>
          <label>Name<input class="text_pole gc-bst-name" value="${esc(t.name)}" placeholder="e.g. Goblin Archer"></label>
          <label>Portrait URL<input class="text_pole gc-bst-portrait-url" value="${esc(t.portrait || '')}" placeholder="https://… or empty"></label>
          <label>Dialogue color
            <div class="npcb-row npcb-color-row">
              <input type="color" class="gc-bst-color" value="${HEX_RE.test(t.color || '') ? t.color : '#ffffff'}">
              <input class="text_pole gc-bst-colorhex" value="${esc(t.color || '')}" placeholder="#RRGGBB (empty = none)">
            </div></label>
        </div>
      </div>
      <label>Description <small class="npcb-dim">(only you see this)</small>
        <textarea class="text_pole gc-bst-desc" rows="3">${esc(t.description || '')}</textarea></label>
      <label>Details <small class="npcb-dim">(sent to the LLM while this enemy is in the scene: looks, behaviour, tactics)</small>
        <textarea class="text_pole gc-bst-details" rows="10">${esc(t.details || '')}</textarea></label>
      <div class="npcb-ed-traits">
        <div><b>Identity</b> <small class="npcb-dim">(used to tell same-name characters apart)</small></div>
        ${traitKeys(t).map(k => `<label>${esc(k)}<input class="text_pole gc-bst-trait" data-key="${esc(k)}" value="${esc(t.traits?.[k] ?? '')}"></label>`).join('')}
      </div>`)}
      ${tabs.map(x => pane(`ext:${x.id}`, `<div class="gc-bst-ext-host" data-ext="${esc(x.id)}"></div>`)).join('')}
      <div class="npcb-row npcb-ed-actions">
        <div class="menu_button gc-bst-save"><i class="fa-solid fa-floppy-disk"></i> Save</div>
        ${isNew ? '' : `<div class="menu_button gc-bst-scene">${present ? '<i class="fa-solid fa-user-minus"></i> Remove from scene' : '<i class="fa-solid fa-user-plus"></i> Add to scene'}</div>`}
        ${isNew ? '' : '<div class="menu_button gc-bst-dup"><i class="fa-solid fa-clone"></i> Duplicate</div>'}
        ${isNew ? '' : '<div class="menu_button gc-bst-export" title="Export this enemy as JSON"><i class="fa-solid fa-file-export"></i> Export</div>'}
        ${isNew || isBuiltInCard(t) ? '' : '<div class="menu_button gc-bst-to-npc" title="Move this card to NPC Book\'s NPC Library (it is not an enemy)"><i class="fa-solid fa-users-viewfinder"></i> Move to NPC Book</div>'}
        <span class="npcb-spacer"></span>
        ${isNew ? '' : isBuiltInCard(t) ? '<small class="npcb-dim" title="The rules template brings it: it can be changed, not deleted">Rules template creature</small>' : '<div class="menu_button redWarningBG gc-bst-del"><i class="fa-solid fa-trash"></i> Delete</div>'}
      </div>`);

    // Other extensions' card tabs (e.g. the character sheet), editing a draft that is stored on Save.
    for (const x of tabs) {
        const host = ed.find(`.gc-bst-ext-host[data-ext="${x.id}"]`);
        if (state.draftExt[x.id] === undefined || state.draftExt[x.id] === null) state.draftExt[x.id] = x.defaultData();
        try { x.render(host, { data: state.draftExt[x.id], template: t, isNew, kind: 'char', id: t.id, scope: 'template' }); } catch (e) { console.error(`[Combat Mode] ${x.id} tab failed`, e); host.text(`Error: ${e.message}`); }
    }
    bindEditor(ed, t, isNew);
}

function bindEditor(ed, t, isNew) {
    ed.off('.gcbst');
    ed.on('click.gcbst', '.npcb-tab', (e) => {
        const key = String($(e.currentTarget).data('tab'));
        state.tab = key;
        ed.find('.npcb-tab').removeClass('active');
        $(e.currentTarget).addClass('active');
        ed.children('.npcb-tabpane').hide();
        ed.children(`.npcb-tabpane[data-pane="${key}"]`).show();
    });
    ed.on('input.gcbst', '.gc-bst-color', (e) => ed.find('.gc-bst-colorhex').val(e.target.value));
    ed.on('input.gcbst', '.gc-bst-portrait-url, .gc-bst-name', () => {
        ed.find('.gc-bst-portrait').html(avatar({ portrait: String(ed.find('.gc-bst-portrait-url').val() || '').trim(), name: ed.find('.gc-bst-name').val() }, 'npcb-ava-lg'));
    });
    ed.on('click.gcbst', '.gc-bst-save', () => save(ed, t, isNew));
    ed.on('click.gcbst', '.gc-bst-scene', () => {
        const a = api();
        if (!hasChat()) { toastr.warning('Open a chat first.', TITLE); return; }
        if (presentIds().has(t.id)) a?.removeFromScene?.(t.id); else a?.addToScene?.(t.id);
        select(t.id);
    });
    ed.on('click.gcbst', '.gc-bst-dup', () => {
        const id2 = uniqueId(t.id);
        putCard({ ...clone(t), id: id2, auto: false, builtIn: false, created: Date.now() });
        select(id2);
    });
    ed.on('click.gcbst', '.gc-bst-export', () => download([getCard(t.id)].filter(Boolean), `${t.id}.bestiary.json`));
    ed.on('click.gcbst', '.gc-bst-to-npc', async () => {
        const a = api();
        if (!a?.getLibrary) return;
        const c = ctx();
        const ok = await c.callGenericPopup(`Move <b>${esc(t.name)}</b> (${esc(t.id)}) from the Bestiary to NPC Book's NPC Library?`, c.POPUP_TYPE.CONFIRM);
        if (!ok) return;
        const card = clone(getCard(t.id));
        if (!card) return;
        delete card.kind; delete card.enemy;
        removeCard(t.id);
        a.getLibrary()[card.id] = card;
        a.saveSettings?.();
        toastr.success(`${card.name} is now in NPC Book.`, TITLE);
        state.selected = null;
        openBestiary();
    });
    ed.on('click.gcbst', '.gc-bst-del', async () => {
        const c = ctx();
        const ok = await c.callGenericPopup(`Delete enemy <b>${esc(t.name)}</b> (${esc(t.id)})? Chats that already met it keep their own copy.`, c.POPUP_TYPE.CONFIRM);
        if (!ok) return;
        removeCard(t.id);
        state.selected = null;
        openBestiary();
        api()?.refreshScene();
    });
}

function save(ed, t, isNew) {
    const name = String(ed.find('.gc-bst-name').val() ?? '').trim();
    if (!name) { toastr.warning('Name is required.', TITLE); return; }
    let id = t.id;
    if (isNew) {
        const raw = String(ed.find('.gc-bst-id').val() ?? '').trim().toLowerCase();
        id = raw || uniqueId(name);
        if (!validId(id)) { toastr.warning('ID may only contain a–z, 0–9, _ and -, and must start with a letter or digit.', TITLE); return; }
        if (idTaken(id)) { toastr.warning(`ID "${id}" is already taken (in the Bestiary or NPC Book).`, TITLE); return; }
    }
    let color = String(ed.find('.gc-bst-colorhex').val() ?? '').trim();
    if (/^[0-9a-f]{6}$/i.test(color)) color = `#${color}`;
    if (color && !HEX_RE.test(color)) { toastr.warning('Dialogue color must look like #RRGGBB (or be empty).', TITLE); return; }
    const traits = {};
    ed.find('.gc-bst-trait').each((_, el) => { traits[$(el).data('key')] = String($(el).val() ?? '').trim(); });
    const card = putCard({
        outfit: [],
        ...(isNew ? {} : t),
        id, name,
        portrait: String(ed.find('.gc-bst-portrait-url').val() ?? '').trim(),
        description: String(ed.find('.gc-bst-desc').val() ?? ''),
        details: String(ed.find('.gc-bst-details').val() ?? ''),
        traits,
        color: color.toLowerCase(),
        ext: clone(state.draftExt || {}),
        enemy: true,
        auto: isNew ? false : !!t.auto,
        kept: true, // saved by you: never dropped with the chat history that made it
        created: t.created || Date.now(),
        updated: Date.now(),
    });
    for (const x of cardTabs()) {
        if (typeof x.onSave === 'function' && card.ext?.[x.id] !== undefined) {
            try { x.onSave({ id, scope: 'template', data: card.ext[x.id] }); } catch (e) { console.warn(`[Combat Mode] ${x.id} onSave failed`, e); }
        }
    }
    toastr.success(`Saved ${name}.`, TITLE);
    select(id, false);
}

function download(list, filename) {
    const blob = new Blob([JSON.stringify({ bestiary: list }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
        const data = JSON.parse(await file.text());
        // Bestiary exports ({ bestiary: [...] }) and NPC Book exports ({ npcs: [...] } or a plain array) both work.
        const list = Array.isArray(data) ? data : (data.bestiary || data.npcs || []);
        let added = 0, renamed = 0;
        for (const raw of list) {
            if (!raw?.name) continue;
            let id = String(raw.id || '').toLowerCase();
            if (!validId(id)) id = uniqueId(raw.name);
            else if (idTaken(id)) { id = uniqueId(id); renamed++; }
            const card = { portrait: '', description: '', details: '', traits: {}, outfit: [], ...raw, id, created: Date.now() };
            delete card.folder;
            putCard(card);
            added++;
        }
        renderList();
        toastr.success(`Imported ${added} enem${added === 1 ? 'y' : 'ies'}${renamed ? `, ${renamed} got a new ID because theirs was taken` : ''}.`, TITLE);
    } catch (err) {
        console.error('[Combat Mode] Bestiary import failed', err);
        toastr.error('Could not read that file as JSON.', TITLE);
    }
}

/** Pick an NPC Book card to move into the Bestiary (for enemies made as NPCs before the Bestiary existed). */
function openFromNpcPicker(anchor) {
    $('.gc-bst-pop').remove();
    const a = api();
    const libr = a?.getLibrary?.() || {};
    const pop = $(`<div class="npcb-popover npcb-picker gc-bst-pop">
        <input type="search" class="text_pole npcb-picker-search" placeholder="Search NPC Book…">
        <div class="npcb-picker-list"></div>
        <small class="npcb-dim">Moves the card (same id) into the Bestiary. Chats that met it keep their own copy.</small>
    </div>`);
    const draw = () => {
        const q = norm(pop.find('input').val()).trim();
        const all = Object.values(libr).filter(t => t?.id && (!q || norm(`${t.name} ${t.id} ${t.description}`).includes(q))).sort(byName);
        pop.find('.npcb-picker-list').html(all.length ? all.map(t => `
            <div class="npcb-picker-item" data-id="${esc(t.id)}">${avatar(t, 'npcb-ava-sm')}
              <div><div>${esc(t.name)} <small class="npcb-dim">${esc(t.id)}</small></div><small class="npcb-dim">${esc(t.description || '')}</small></div>
            </div>`).join('') : '<div class="npcb-empty">No NPCs.</div>');
    };
    draw();
    pop.on('input', 'input', draw);
    pop.on('click', (e) => e.stopPropagation());
    pop.on('click', '.npcb-picker-item', async (e) => {
        const id = String($(e.currentTarget).data('id'));
        const t = libr[id];
        if (!t) return;
        pop.remove();
        const c = ctx();
        const ok = await c.callGenericPopup(`Move <b>${esc(t.name)}</b> (${esc(id)}) from NPC Book to the Bestiary?`, c.POPUP_TYPE.CONFIRM);
        if (!ok) return;
        const card = clone(t);
        delete card.folder;
        delete libr[id];
        a.saveSettings?.();
        putCard({ ...card, enemy: true });
        toastr.success(`${card.name} is now in the Bestiary.`, TITLE);
        openBestiary(id);
    });
    $('#gc_bestiary .npcb-modal-panel').append(pop);
    const r = anchor.getBoundingClientRect();
    const panel = $('#gc_bestiary .npcb-modal-panel')[0].getBoundingClientRect();
    pop.css({ position: 'absolute', top: r.bottom - panel.top + 4, right: Math.max(8, panel.right - r.right), zIndex: 5 });
    setTimeout(() => $(document).one('click', () => pop.remove()), 0);
    pop.find('input').trigger('focus');
}

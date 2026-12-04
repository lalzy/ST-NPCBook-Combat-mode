// Library window: the shared look and use of the TTRPG extensions' libraries (Combat Mode's effects library, the
// character sheet's items, abilities, traits and skills libraries). The SAME file is copied into each so they look and
// work alike. Change it in one, copy it to the others, and bump LW_VERSION.
//
//   mountLibraryLauncher(host, o)  the settings row: heading, a line about it, a button that opens it, the count
//   openLibraryWindow(o)           the window: search, New, Import, Export, Restore defaults, and a row per entry
//                                  (Edit, Export, Delete)
//   confirmDelayed(title, html)    a warning whose Yes only works after a few seconds
//
// The extension keeps its own data; it hands in what the window needs (o):
//   title       'Effects library'          one, many   'effect', 'effects'
//   intro       HTML under the heading     icon        Font Awesome icon of the launcher button
//   list()      [{ name, meta, aliases, text, color?, section? }] the entries, sorted (color: an outline, #rrggbb;
//               section: entries with one are shown in collapsible sections, closed until opened or searched, in the
//               order they first come in the list)
//   edit(name)  opens the extension's editor for one entry (null: a new one); resolves when it closes
//   remove(name), exportAll() → { obj, file }, exportOne(name) → { obj, file }
//   import(json, mode)  mode 'merge' | 'keep' | 'replace' → { added, replaced, kept, bad: [] }
//   hasDefaults()  the template in use brings default entries;  restore()  the library becomes those defaults
//   templateName() the rules template in use (for the warning)
//   canCreate() optional: false hides New (nothing new can be made now); left out, New is always shown
//   event       document event fired when the library changes (live redraw, count)
//   shield(dlg) optional: keep a pop-up's clicks to itself;  toast  the toastr title

export const LW_VERSION = 3;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const ctx = () => SillyTavern.getContext();

const CSS = `
.lbw-launch{display:flex;flex-direction:column;gap:4px}
.lbw-launch .lbw-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.lbw-muted{opacity:.7}
.lbw-sec{border:1px solid var(--SmartThemeBorderColor,#555);border-radius:6px;padding:2px 6px;margin-bottom:4px}
.lbw-sec>summary{cursor:pointer;padding:4px 0}
.lbw-small{font-size:.85em}
.lbw-lib{text-align:left}
.lbw-lib .lbw-bar{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:8px 0}
.lbw-lib .lbw-search{flex:1 1 200px;margin:0}
.lbw-lib .lbw-bar .menu_button{margin:0;white-space:nowrap}
.lbw-lib .lbw-list{display:flex;flex-direction:column;gap:4px;margin-top:8px;text-align:left}
.lbw-item{display:flex;gap:6px;align-items:center;padding:4px 6px;border:1px solid var(--SmartThemeBorderColor,#444);border-radius:6px}
.lbw-item .lbw-main{flex:1;min-width:0}
.lbw-item .menu_button{margin:0}
.lbw-warn{text-align:left}
.lbw-warn .lbw-danger{padding:6px 10px;border-radius:6px;border:1px solid rgba(255,110,90,.6);background:rgba(255,110,90,.1)}
.popup-button-ok.lbw-wait{opacity:.4;cursor:not-allowed}
`;

function injectCss() {
    if (typeof document === 'undefined') return;
    const old = document.getElementById('lbw-style');
    if (old && Number(old.dataset.v) >= LW_VERSION) return;
    const el = old || document.createElement('style');
    el.id = 'lbw-style';
    el.dataset.v = String(LW_VERSION);
    el.textContent = CSS;
    if (!old) document.head.appendChild(el);
}

function download(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function confirm(o, title, html) {
    const c = ctx();
    const popup = new c.Popup(html, c.POPUP_TYPE.CONFIRM, '', { okButton: 'Yes', cancelButton: 'No' });
    o.shield?.(popup.dlg);
    return (await popup.show()) === c.POPUP_RESULT.AFFIRMATIVE;
}

/**
 * A warning whose Yes is held back for `delay` seconds (it counts down), so it can't be clicked through.
 * Resolves true only for Yes after the wait.
 */
export async function confirmDelayed(title, html, { delay = 3, yes = 'Yes', shield } = {}) {
    injectCss();
    const c = ctx();
    const until = Date.now() + delay * 1000;
    const popup = new c.Popup(`<div class="lbw-warn"><h3>${esc(title)}</h3>${html}</div>`, c.POPUP_TYPE.CONFIRM, '', {
        okButton: yes, cancelButton: 'Cancel',
        // Yes (or Enter) before the wait is over does nothing
        onClosing: (p) => p.result !== c.POPUP_RESULT.AFFIRMATIVE || Date.now() >= until,
    });
    shield?.(popup.dlg);
    const showing = popup.show();
    const ok = popup.dlg.querySelector('.popup-button-ok');
    if (ok) {
        const tick = () => {
            const left = Math.ceil((until - Date.now()) / 1000);
            ok.classList.toggle('lbw-wait', left > 0);
            ok.textContent = left > 0 ? `${yes} (${left})` : yes;
            if (left > 0) setTimeout(tick, 200);
        };
        tick();
    }
    return (await showing) === c.POPUP_RESULT.AFFIRMATIVE;
}

/** The settings row of a library: heading, a line about it, the button that opens it and how many entries it has. */
export function mountLibraryLauncher(host, o) {
    injectCss();
    const el = document.createElement('div');
    el.className = 'lbw-launch';
    el.innerHTML = `
      <b>${esc(o.title)}</b>
      ${o.about ? `<small>${o.about}</small>` : ''}
      <div class="lbw-row"><div class="menu_button lbw-open" role="button" tabindex="0"><i class="fa-solid ${esc(o.icon || 'fa-book')}"></i> ${esc(o.title)}</div> <small class="lbw-count lbw-muted"></small></div>`;
    host.appendChild(el);
    const count = () => { const n = o.list().length; el.querySelector('.lbw-count').textContent = `${n} ${n === 1 ? o.one : o.many}`; };
    const open = () => openLibraryWindow(o).then(count);
    el.querySelector('.lbw-open').addEventListener('click', open);
    el.querySelector('.lbw-open').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    if (o.event) document.addEventListener(o.event, count);
    count();
    return { el, count };
}

const rowHtml = (s) => `
      <div class="lbw-item" data-name="${esc(s.name)}"${/^#[0-9a-f]{6}$/i.test(String(s.color || '')) ? ` style="border-color:${s.color};box-shadow:0 0 4px ${s.color}"` : ''}>
        <div class="lbw-main">
          <b>${esc(s.name)}</b>${s.meta ? ` <span class="lbw-muted">${esc(s.meta)}</span>` : ''}
          ${s.aliases?.length ? `<span class="lbw-muted lbw-small"> · also ${esc(s.aliases.join(', '))}</span>` : ''}
          <div class="lbw-muted lbw-small">${esc(s.text) || '<i>no description</i>'}</div>
        </div>
        <div class="menu_button lbw-edit" title="Edit"><i class="fa-solid fa-pen"></i></div>
        <div class="menu_button lbw-export" title="Export this ${esc(s.one)}"><i class="fa-solid fa-file-export"></i></div>
        <div class="menu_button redWarningBG lbw-del" title="Delete"><i class="fa-solid fa-trash"></i></div>
      </div>`;

/** Open a library window. Resolves when it closes. */
export async function openLibraryWindow(o) {
    injectCss();
    const c = ctx();
    const T = o.title;
    const html = `
      <div class="lbw-lib">
        <h3>${esc(T)}</h3>
        <small>${o.intro || ''}</small>
        <div class="lbw-bar">
          <input class="text_pole lbw-search" placeholder="Search ${esc(o.many)}…">
          <div class="menu_button lbw-new"><i class="fa-solid fa-plus"></i> New</div>
          <div class="menu_button lbw-import" title="Import ${esc(o.many)} (.json)"><i class="fa-solid fa-file-import"></i> Import</div>
          <div class="menu_button lbw-exportall" title="Export the whole library (.json)"><i class="fa-solid fa-file-export"></i> Export</div>
          <div class="menu_button lbw-restore" title="Replace the whole library with the rules template's defaults"><i class="fa-solid fa-rotate-left"></i> Restore defaults</div>
          <input type="file" class="lbw-file" accept=".json,application/json" hidden>
        </div>
        <label class="lbw-small">On import, ${esc(o.one === 'item' ? 'an' : 'a')} ${esc(o.one)} with a name you already have: <select class="text_pole lbw-mode">
          <option value="merge">is replaced</option><option value="keep">is kept</option><option value="replace">(replace the whole library)</option></select></label>
        <div class="lbw-list"></div>
      </div>`;
    const popup = new c.Popup(html, c.POPUP_TYPE.TEXT, '', { okButton: 'Close', wide: true, large: true, allowVerticalScrolling: true });
    o.shield?.(popup.dlg);
    const showing = popup.show();
    const dlg = popup.dlg;
    const q = () => String(dlg.querySelector('.lbw-search').value || '').trim().toLowerCase();
    // sections (entries with a section): closed until opened, open while searching; a redraw keeps them as they were
    const openSecs = new Set();
    dlg.addEventListener('toggle', (e) => {
        if (!e.target?.classList?.contains('lbw-sec')) return;
        if (e.target.open) openSecs.add(e.target.dataset.sec); else openSecs.delete(e.target.dataset.sec);
    }, true);
    const rowsHtml = (list, searching) => {
        const row = (s) => rowHtml({ ...s, one: o.one });
        if (!list.some(s => s.section)) return list.map(row).join('');
        const names = [...new Set(list.map(s => s.section || 'Other'))];
        return names.map(n => { const rows = list.filter(s => (s.section || 'Other') === n); return `
          <details class="lbw-sec" data-sec="${esc(n)}"${searching || openSecs.has(n) ? ' open' : ''}><summary><b>${esc(n)}</b> <span class="lbw-muted">${rows.length}</span></summary>${rows.map(row).join('')}</details>`; }).join('');
    };
    const render = () => {
        const words = q().split(/\s+/).filter(Boolean);
        const all = o.list();
        const list = all.filter(s => { const hay = `${s.name} ${(s.aliases || []).join(' ')} ${s.meta || ''} ${s.text || ''}`.toLowerCase(); return words.every(w => hay.includes(w)); });
        dlg.querySelector('.lbw-list').innerHTML = rowsHtml(list, words.length > 0)
            || `<div class="lbw-muted">${all.length ? `No ${esc(o.one)} matches.` : o.canCreate?.() === false ? 'The library is empty. Import a file.' : 'The library is empty. Click New, or import a file.'}</div>`;
        dlg.querySelector('.lbw-restore').style.display = o.hasDefaults() ? '' : 'none';
        dlg.querySelector('.lbw-new').style.display = o.canCreate?.() === false ? 'none' : '';
    };
    const nameOf = (el) => el.closest('.lbw-item')?.dataset.name || '';
    const has = (name) => o.list().some(s => s.name === name);
    dlg.querySelector('.lbw-search').addEventListener('input', render);
    dlg.addEventListener('click', async (e) => {
        const t = e.target.closest('.menu_button');
        if (!t || !dlg.contains(t)) return;
        if (t.classList.contains('lbw-new')) { if (o.canCreate?.() !== false) { await o.edit(null); render(); } }
        else if (t.classList.contains('lbw-edit')) { const n = nameOf(t); if (has(n)) { await o.edit(n); render(); } }
        else if (t.classList.contains('lbw-del')) {
            const n = nameOf(t);
            if (has(n) && await confirm(o, T, `Delete the ${esc(o.one)} "${esc(n)}"?${o.deleteNote ? ` ${o.deleteNote}` : ''}`)) { o.remove(n); render(); }
        } else if (t.classList.contains('lbw-export')) { const n = nameOf(t); if (has(n)) { const x = o.exportOne(n); download(x.obj, x.file); } }
        else if (t.classList.contains('lbw-exportall')) { const x = o.exportAll(); download(x.obj, x.file); }
        else if (t.classList.contains('lbw-import')) dlg.querySelector('.lbw-file').click();
        else if (t.classList.contains('lbw-restore')) {
            const tpl = o.templateName?.() || 'in use';
            const yes = await confirmDelayed(`${T}: restore defaults`, `
              <p class="lbw-danger"><b>Warning:</b> this replaces the whole ${esc(T.toLowerCase())} with the defaults of the rules template "${esc(tpl)}".
              <b>Every ${esc(o.one)} you made, and every change you made to a default, will be deleted.</b> This can't be undone.</p>
              <p>Export the library first if you want to keep a copy.</p>`, { yes: 'Yes, restore defaults', shield: o.shield });
            if (!yes) return;
            const n = o.restore();
            render();
            toastr.success(`${T}: restored to the template's ${n} default ${n === 1 ? o.one : o.many}.`, o.toast);
        }
    });
    dlg.querySelector('.lbw-file').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
            const mode = dlg.querySelector('.lbw-mode').value;
            if (mode === 'replace' && !(await confirm(o, T, 'Replace the whole library with this file?'))) return;
            const r = o.import(JSON.parse(await file.text()), mode);
            render();
            const bad = r.bad || [];
            const what = [`${r.added} added`, r.replaced ? `${r.replaced} replaced` : '', r.kept ? `${r.kept} kept as they were` : ''].filter(Boolean).join(', ');
            toastr[bad.length ? 'warning' : 'success'](`${T}: ${what}.${bad.length ? ` Problems: ${bad.slice(0, 5).join(' · ')}` : ''}`, o.toast, { timeOut: bad.length ? 12000 : 4000 });
        } catch (err) {
            console.error(`[${o.toast}] ${T} import failed`, err);
            toastr.error(`Import failed: ${err.message}`, o.toast);
        }
    });
    const onChange = () => render();
    if (o.event) document.addEventListener(o.event, onChange);
    render();
    await showing;
    if (o.event) document.removeEventListener(o.event, onChange);
}

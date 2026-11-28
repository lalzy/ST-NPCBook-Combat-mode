// The effects library window: search, add, edit (JSON), delete, import and export effects (an effects template, effects.json).
import { ctx } from '../core/context.js';
import { esc } from '../core/text.js';
import { normalizeMacroDef } from '../engine/homebrew.js';
import { effectList, effectSummary, effectProblems, putEffect, removeEffect, exportEffects, importEffects, seedCoreEffects, EFFECTS_EVENT } from '../effects/library.js';

const TITLE = 'Combat Mode';

/** What a new effect starts as: every field you are likely to need, empty. RULES.md (Effects library) lists them all. */
const NEW_EFFECT = {
    name: 'new-effect',
    text: 'What it does, in a few words (the picker and the AI see this)',
    aliases: [],
    params: [],
    defaults: {},
    mods: {},
};

function download(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const rowHtml = (d) => {
    const s = effectSummary(d);
    return `
      <div class="gc-fx-row" data-name="${esc(s.name)}">
        <div class="gc-fx-main">
          <b>${esc(s.name)}</b>${s.params.length ? ` <span class="gc-muted">${esc(s.params.join(' '))}</span>` : ''}
          ${s.aliases.length ? `<span class="gc-muted gc-small"> · also ${esc(s.aliases.join(', '))}</span>` : ''}
          <div class="gc-muted gc-small">${esc(s.text) || '<i>no description</i>'}</div>
        </div>
        <div class="menu_button gc-fx-edit" title="Edit"><i class="fa-solid fa-pen"></i></div>
        <div class="menu_button gc-fx-export" title="Export this effect"><i class="fa-solid fa-file-export"></i></div>
        <div class="menu_button redWarningBG gc-fx-del" title="Delete"><i class="fa-solid fa-trash"></i></div>
      </div>`;
};

/** Edit one effect as JSON. Resolves when the dialog closes. */
async function editEffect(def, isNew) {
    const c = ctx();
    const was = isNew ? '' : def.name;
    const html = `
      <div class="gc-fx-editor">
        <h3>${isNew ? 'New effect' : `Effect: ${esc(def.name)}`}</h3>
        <small>One effect as JSON. <code>name</code>: lower-case words joined by "-" (what sheets pick). <code>text</code>: what it does in a few words.
        <code>params</code>: values written after the name on a sheet (e.g. <code>["N"]</code> for "explosive 3", used as {N}).
        What it does: <code>mods</code>, <code>actions</code>, <code>immune</code>, <code>damageTaken</code>, attack fields (<code>area</code>, <code>push</code>…), <code>on</code> triggers. See RULES.md, Effects library.</small>
        <textarea class="text_pole gc-fx-json" rows="16" spellcheck="false">${esc(JSON.stringify(def, null, 2))}</textarea>
        <div class="gc-fx-msg gc-small"></div>
      </div>`;
    const popup = new c.Popup(html, c.POPUP_TYPE.CONFIRM, '', {
        okButton: 'Save', cancelButton: 'Cancel', wide: true,
        onClosing: (p) => {
            if (p.result !== c.POPUP_RESULT.AFFIRMATIVE) return true;
            const box = p.dlg.querySelector('.gc-fx-json');
            const msg = p.dlg.querySelector('.gc-fx-msg');
            let obj;
            try { obj = JSON.parse(box.value); } catch (e) { msg.textContent = `Not valid JSON: ${e.message}`; return false; }
            const taken = effectList().some(d => d.name === String(obj?.name || '').trim().toLowerCase() && d.name !== was);
            if (taken) { msg.textContent = `There is already an effect called "${obj.name}".`; return false; }
            const bad = effectProblems(obj);
            if (!normalizeMacroDef(obj)) { msg.textContent = bad.join(' · ') || 'This effect does not read.'; return false; }
            putEffect(obj, was);
            if (bad.length) toastr.warning(`Saved, but: ${bad.join(' · ')}`, TITLE, { timeOut: 10000 });
            return true;
        },
    });
    await popup.show();
}

/** Open the effects library. */
export async function openEffectsLibrary() {
    const c = ctx();
    const html = `
      <div class="gc-fx-lib">
        <h3>Effects library</h3>
        <small>Every effect your fights know. Abilities and items on character sheets pick from this list; nothing else defines an effect.
        Share it as an effects template (effects.json).</small>
        <div class="gc-fx-bar">
          <input class="text_pole gc-fx-search" placeholder="Search effects…">
          <div class="menu_button gc-fx-new"><i class="fa-solid fa-plus"></i> New</div>
          <div class="menu_button gc-fx-import" title="Import an effects template (effects.json)"><i class="fa-solid fa-file-import"></i> Import</div>
          <div class="menu_button gc-fx-exportall" title="Export the whole library as effects.json"><i class="fa-solid fa-file-export"></i> Export</div>
          <div class="menu_button gc-fx-core" title="Put the core effects (block, parry, dodge, counter-spell…) back as they shipped"><i class="fa-solid fa-rotate-left"></i> Core effects</div>
          <input type="file" class="gc-fx-file" accept=".json,application/json" hidden>
        </div>
        <label class="gc-small">On import, an effect with a name you already have: <select class="text_pole gc-fx-mode">
          <option value="merge">is replaced</option><option value="keep">is kept</option><option value="replace">(replace the whole library)</option></select></label>
        <div class="gc-fx-list"></div>
      </div>`;
    const popup = new c.Popup(html, c.POPUP_TYPE.TEXT, '', { okButton: 'Close', wide: true, large: true, allowVerticalScrolling: true });
    const showing = popup.show();
    const dlg = popup.dlg;
    const q = () => String(dlg.querySelector('.gc-fx-search').value || '').trim().toLowerCase();
    const render = () => {
        const words = q().split(/\s+/).filter(Boolean);
        const all = effectList();
        const list = all.filter(d => { const s = effectSummary(d); const hay = `${s.name} ${s.aliases.join(' ')} ${s.text}`.toLowerCase(); return words.every(w => hay.includes(w)); });
        dlg.querySelector('.gc-fx-list').innerHTML = list.map(rowHtml).join('')
            || `<div class="gc-muted">${all.length ? 'No effect matches.' : 'The library is empty. Click New, or import an effects template.'}</div>`;
    };
    const byName = (el) => effectList().find(d => d.name === el.closest('.gc-fx-row')?.dataset.name);
    dlg.querySelector('.gc-fx-search').addEventListener('input', render);
    dlg.addEventListener('click', async (e) => {
        const t = e.target.closest('.menu_button');
        if (!t) return;
        if (t.classList.contains('gc-fx-new')) { await editEffect(structuredClone(NEW_EFFECT), true); render(); }
        else if (t.classList.contains('gc-fx-edit')) { const d = byName(t); if (d) { await editEffect(d, false); render(); } }
        else if (t.classList.contains('gc-fx-del')) {
            const d = byName(t);
            if (d && await c.Popup.show.confirm('Effects library', `Delete the effect "${esc(d.name)}"? Sheets that pick it keep the name, but it does nothing until an effect of that name is back.`)) { removeEffect(d.name); render(); }
        } else if (t.classList.contains('gc-fx-export')) { const d = byName(t); if (d) download(exportEffects([d.name]), `${d.name}.effects.json`); }
        else if (t.classList.contains('gc-fx-exportall')) download(exportEffects(), 'effects.json');
        else if (t.classList.contains('gc-fx-import')) dlg.querySelector('.gc-fx-file').click();
        else if (t.classList.contains('gc-fx-core')) {
            if (await c.Popup.show.confirm('Effects library', 'Put the core effects back as they shipped? Your own effects stay; a core effect you changed is replaced.')) { seedCoreEffects(true); render(); }
        }
    });
    dlg.querySelector('.gc-fx-file').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
            const mode = dlg.querySelector('.gc-fx-mode').value;
            if (mode === 'replace' && !(await c.Popup.show.confirm('Effects library', 'Replace the whole library with this file?'))) return;
            const r = importEffects(JSON.parse(await file.text()), mode);
            render();
            const what = [`${r.added} added`, r.replaced ? `${r.replaced} replaced` : '', r.kept ? `${r.kept} kept as they were` : ''].filter(Boolean).join(', ');
            toastr[r.bad.length ? 'warning' : 'success'](`Effects: ${what}.${r.bad.length ? ` Problems: ${r.bad.slice(0, 5).join(' · ')}` : ''}`, TITLE, { timeOut: r.bad.length ? 12000 : 4000 });
        } catch (err) {
            console.error('[Combat Mode] Effects import failed', err);
            toastr.error(`Import failed: ${err.message}`, TITLE);
        }
    });
    const onChange = () => render();
    document.addEventListener(EFFECTS_EVENT, onChange);
    render();
    await showing;
    document.removeEventListener(EFFECTS_EVENT, onChange);
}

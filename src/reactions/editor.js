// The reaction table editor: one row per reaction (on, when, value, do, detail), + Add, Generate (the LLM writes the
// table) and, for a chat character, Push to card. Edits the table object it is given, in place (a draft its owner saves).
import { esc } from '../core/text.js';
import { TRIGGER_IDS } from '../core/constants.js';
import { options, icon } from '../ui/html.js';
import { normalizeTable, triggerLabel, rowText } from './table.js';

let seq = 0;

/** A new row: the first defense when attacked (else the first action). */
function newRow(choices) {
    const d = choices.find(c => c.defense && c.value !== 'none') || choices[0];
    return { trigger: 'if_attacked', value: null, action: d?.value || '', arg: '', off: false };
}

function rowHtml(r, i, choices, listId) {
    const acts = choices.some(c => c.value === r.action) || !r.action ? choices : [...choices, { value: r.action, label: `⚠ ${r.action} (not in the rules)` }];
    return `
      <div class="gc-rt-row${r.off ? ' gc-rt-off' : ''}" data-i="${i}">
        <input type="checkbox" data-rt="on"${r.off ? '' : ' checked'} title="On (untick to keep it, but not use it)" aria-label="On">
        <select class="text_pole" data-rt="trigger" aria-label="When">${options(TRIGGER_IDS.map(t => ({ value: t, label: triggerLabel(t) })), r.trigger)}</select>
        ${r.trigger === 'if_hp_below' ? `<input class="text_pole gc-rt-val" type="number" step="1" data-rt="value" value="${esc(r.value ?? '')}" placeholder="HP" aria-label="HP below">` : '<span class="gc-rt-val"></span>'}
        <select class="text_pole" data-rt="action" aria-label="Do">${options(acts, r.action)}</select>
        <input class="text_pole" data-rt="arg" value="${esc(r.arg)}" list="${listId}" placeholder="detail (weapon, shield…)" aria-label="Detail">
        <button type="button" class="menu_button gc-rt-del" data-rt-act="del" title="Remove">${icon('xmark')}</button>
        <div class="gc-rt-say">${esc(rowText(r))}</div>
      </div>`;
}

/**
 * Draw the editor into `el` (a DOM element or jQuery). table: { list } (edited in place).
 * opts: { choices (actionChoices), names: [detail suggestions], onChange?(table), generate?(): Promise<table | null>,
 *         push?(table): boolean, pushLabel? }
 */
export function mountTableEditor(el, table, opts) {
    const root = el?.jquery ? el[0] : el;
    if (!root) return;
    table.list = normalizeTable(table).list;
    const listId = `gc_rt_names_${++seq}`;
    let busy = false;
    const changed = () => opts.onChange?.(table);
    const draw = (status = '') => {
        root.innerHTML = `
          <div class="gc-rt">
            <div class="gc-rt-rows">${table.list.map((r, i) => rowHtml(r, i, opts.choices, listId)).join('')
                || `<div class="gc-rt-empty">${icon('triangle-exclamation')} No reactions yet. In a fight this character only uses its best defense when attacked.</div>`}</div>
            <datalist id="${listId}">${(opts.names || []).map(n => `<option value="${esc(n)}">`).join('')}</datalist>
            <div class="gc-rt-tools">
              <button type="button" class="menu_button" data-rt-act="add">${icon('plus')} Add reaction</button>
              ${opts.generate ? `<button type="button" class="menu_button gc-rt-gen" data-rt-act="gen"${busy ? ' disabled' : ''}>${busy ? `${icon('spinner fa-spin')} Generating…` : `${icon('wand-magic-sparkles')} Generate`}</button>` : ''}
              ${opts.push ? `<button type="button" class="menu_button" data-rt-act="push" title="Copy this table to the character's card, so new chats start with it">${icon('arrow-up-from-bracket')} ${esc(opts.pushLabel || 'Push to card')}</button>` : ''}
            </div>
            ${status ? `<div class="gc-rt-status">${status}</div>` : ''}
          </div>`;
    };
    const rowOf = (t) => table.list[Number(t.closest('[data-i]')?.dataset.i)];
    root.onchange = (e) => {
        const t = e.target;
        const k = t.dataset?.rt;
        const r = k ? rowOf(t) : null;
        if (!r) return;
        if (k === 'on') r.off = !t.checked;
        else if (k === 'value') r.value = t.value === '' ? null : Number(t.value);
        else if (k === 'arg') r.arg = String(t.value || '').trim();
        else {
            r[k] = t.value;
            if (k === 'trigger' && t.value !== 'if_hp_below') r.value = null;
        }
        changed();
        draw();
    };
    root.onclick = async (e) => {
        const b = e.target.closest?.('[data-rt-act]');
        if (!b || !root.contains(b) || b.disabled) return;
        e.preventDefault();
        const act = b.dataset.rtAct;
        if (act === 'add') { table.list.push(newRow(opts.choices)); changed(); return draw(); }
        if (act === 'del') { table.list.splice(Number(b.closest('[data-i]').dataset.i), 1); changed(); return draw(); }
        if (act === 'push') {
            const ok = opts.push(table);
            return draw(ok ? `${icon('check')} Pushed to the card.` : `${icon('triangle-exclamation')} Could not push: this character has no card.`);
        }
        if (act === 'gen') {
            busy = true;
            draw();
            let status = '';
            try {
                const got = await opts.generate();
                if (got) { table.list = normalizeTable(got).list; changed(); status = got.list.length ? '' : `${icon('circle-info')} The LLM gave no usable reactions.`; }
                else status = `${icon('triangle-exclamation')} The LLM's reply had no table for this character.`;
            } catch (err) {
                status = `${icon('triangle-exclamation')} ${esc(err?.message || String(err))}`;
            }
            busy = false;
            return draw(status);
        }
    };
    draw();
}

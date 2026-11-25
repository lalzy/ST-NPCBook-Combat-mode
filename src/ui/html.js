import { esc } from '../core/text.js';

/** <option> list. items: [{ value, label }] or strings. */
export function options(items, selected) {
    return items.map(it => {
        const { value, label } = typeof it === 'string' ? { value: it, label: it } : it;
        return `<option value="${esc(value)}"${String(value) === String(selected ?? '') ? ' selected' : ''}>${esc(label)}</option>`;
    }).join('');
}

export const icon = (name) => `<i class="fa-solid fa-${name}" aria-hidden="true"></i>`;

export function button(act, label, { cls = '', attrs = '', disabled = false, title = '' } = {}) {
    return `<button type="button" class="menu_button gc-btn ${cls}" data-act="${act}" ${attrs}${disabled ? ' disabled' : ''}${title ? ` title="${esc(title)}"` : ''}>${label}</button>`;
}

export function flags(list, kind, uid) {
    return (list || []).map(f => `
      <div class="gc-flag gc-flag-${f.level}">${icon(f.level === 'error' ? 'triangle-exclamation' : 'circle-info')} ${esc(f.msg)}
        ${f.fix ? button('fix', esc(f.fix.label), { cls: 'gc-btn-small', attrs: `data-kind="${kind}" data-uid="${esc(uid)}" data-field="${esc(f.fix.field)}" data-value="${esc(f.fix.value)}"` }) : ''}
      </div>`).join('');
}

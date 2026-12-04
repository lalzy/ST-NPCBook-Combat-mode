// The pop-up for a player's choice in the middle of a step (engine/choices.js): react or not, what a roll's
// left-over symbols buy, or agree to an ability used on its character (consent). The step waits until it is answered.
import { esc } from '../../core/text.js';
import { button } from '../html.js';
import { choosing } from '../../engine/choices.js';

/** The pop-up's markup, or '' when nothing is asked. ui.spend: { option: times } picked so far. */
export function choiceModal(st, ui) {
    if (!choosing(st)) return '';
    const p = st.pending;
    const head = `<div class="gc-sub">${esc(p.owner)}: ${esc(p.what)}</div>`;
    let body;
    if (p.type === 'consent') {
        body = p.llm
            ? `<h3>Asking ${esc(p.owner)}</h3>${head}<p class="gc-muted gc-small">The LLM answers for ${esc(p.owner)}…</p>`
            : `<h3>Agree?</h3>${head}${p.does ? `<p class="gc-small">${esc(p.does)}</p>` : ''}
          <div class="gc-defs">
            ${button('consent', '<b>Agree</b>', { cls: 'gc-def', attrs: 'data-v="yes"' })}
            ${button('consent', '<b>Refuse</b>', { cls: 'gc-def', attrs: 'data-v="no"' })}
          </div>`;
    } else if (p.type === 'react') {
        body = `
          <h3>React?</h3>${head}
          <div class="gc-defs">
            ${p.options.map((o, i) => button('choose', `<b>${esc(o.name)}</b><span>${esc([o.cost && `(${o.cost})`, o.does].filter(Boolean).join(' '))}</span>`, { cls: 'gc-def', attrs: `data-i="${i}"` })).join('')}
            ${button('choose', '<b>Don\'t react</b><span>let it happen</span>', { cls: 'gc-def', attrs: 'data-i="-1"' })}
          </div>`;
    } else {
        const pick = ui.spend || {};
        const left = { ...p.left };
        for (const o of p.options) left[o.symbol] -= (Number(pick[o.name]) || 0) * o.cost;
        body = `
          <h3>Spend the roll's symbols</h3>${head}
          <p class="gc-small">Left: ${Object.entries(left).filter(([k]) => p.options.some(o => o.symbol === k)).map(([k, n]) => `${esc(n)} ${esc(k)}`).join(', ') || 'none'}</p>
          <div class="gc-spend">
            ${p.options.map(o => {
                const n = Number(pick[o.name]) || 0;
                return `<div class="gc-row-end"><span class="gc-grow"><b>${esc(o.name)}</b> · ${esc(o.cost)} ${esc(o.symbol)}${o.text ? ` · ${esc(o.text)}` : ''}</span>
                  ${button('spend-less', '−', { cls: 'gc-btn-small', attrs: `data-name="${esc(o.name)}"`, disabled: n <= 0 })}
                  <b class="gc-spend-n">${n}</b>
                  ${button('spend-more', '+', { cls: 'gc-btn-small', attrs: `data-name="${esc(o.name)}"`, disabled: n >= o.max || (left[o.symbol] || 0) < o.cost })}</div>`;
            }).join('')}
          </div>
          <div class="gc-row-end">${button('spend-done', '<b>Done</b>')}</div>`;
    }
    return `<div class="gc-choice-back"><div class="gc-choice" role="alertdialog" aria-label="Your choice">${body}</div></div>`;
}

/** Click handling for the pop-up: { value } when it is answered, { redraw } when the picks changed, or null. */
export function choiceClick(st, ui, d) {
    switch (d.act) {
        case 'choose': return { value: Number(d.i) };
        case 'consent': return { value: d.v === 'yes' };
        case 'spend-more':
        case 'spend-less': {
            const o = st.pending.options.find(x => x.name === d.name);
            if (!o) return null;
            const n = (Number(ui.spend?.[o.name]) || 0) + (d.act === 'spend-more' ? 1 : -1);
            ui.spend = { ...(ui.spend || {}), [o.name]: Math.max(0, Math.min(o.max, n)) };
            return { redraw: true };
        }
        case 'spend-done': { const v = { ...(ui.spend || {}) }; ui.spend = {}; return { value: v }; }
        default: return null;
    }
}

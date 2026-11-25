import { esc } from '../../core/text.js';
import { button, icon } from '../html.js';

const LABEL = { narrator: 'Narrator', engine: 'Engine', plan: 'Plan', note: 'Note' };

export function transcriptView(st, ui) {
    const items = st.transcript.map((t, i) => {
        if (ui.editTr === i) {
            return `
              <div class="gc-tr gc-tr-${t.who}">
                <span class="gc-tr-who">${LABEL[t.who] || t.who}</span>
                <textarea class="text_pole gc-tr-edit" data-tr="${i}" rows="4">${esc(t.text)}</textarea>
                <div class="gc-row-end">${button('tr-cancel', 'Cancel', { cls: 'gc-btn-small' })}${button('tr-save', 'Save', { cls: 'gc-btn-small gc-primary', attrs: `data-i="${i}"` })}</div>
              </div>`;
        }
        return `
          <div class="gc-tr gc-tr-${t.who}">
            <div class="gc-tr-head">
              <span class="gc-tr-who">${LABEL[t.who] || t.who}</span>
              <span class="gc-grow"></span>
              <button type="button" class="gc-icon-btn" data-act="tr-edit" data-i="${i}" aria-label="Edit entry">${icon('pen')}</button>
              <button type="button" class="gc-icon-btn" data-act="tr-del" data-i="${i}" aria-label="Delete entry">${icon('trash')}</button>
            </div>
            <div class="gc-tr-text">${esc(t.text)}</div>
          </div>`;
    }).join('');
    return `
      <section class="gc-panel gc-transcript" aria-label="Combat transcript">
        <h3>Combat transcript <span class="gc-muted">· separate from chat, sent to the LLM</span></h3>
        ${items || '<div class="gc-muted">Nothing yet.</div>'}
      </section>`;
}

import { esc } from '../../core/text.js';
import { button, icon } from '../html.js';
import { playerView } from './player.js';
import { reviewView } from './review.js';
import { defendView } from './defend.js';
import { debugView } from './debug.js';

function resultsBlock(st) {
    if (!st.turnLog.length) return '';
    return `
      <div class="gc-results">
        <div class="gc-muted gc-small">Engine results this turn · wrong? Fix HP, position or status in the roster, or Undo</div>
        ${st.turnLog.map(l => `<div class="gc-result">${esc(l)}</div>`).join('')}
      </div>`;
}

function nextBar(text) {
    return `
      <div class="gc-next">
        <span class="gc-grow">${esc(text)}</span>
        ${button('next', `Next turn ${icon('chevron-right')}`, { cls: 'gc-primary gc-big' })}
      </div>`;
}

export function turnPanelView(st, ui) {
    let body;
    if (st.pending) body = defendView(st, ui) + resultsBlock(st);
    else switch (st.phase) {
        case 'thinking':
            body = `
              <h3>${icon('spinner fa-spin')} Asking the LLM…</h3>
              <p class="gc-muted">A separate request with only the combat transcript and sheets. The main chat isn't touched.</p>
              ${button('manual', `${icon('paste')} Paste a reply instead`)}`;
            break;
        case 'review':
            body = reviewView(st, ui);
            break;
        case 'player':
            body = playerView(st, ui.form) + resultsBlock(st)
                + nextBar('When you\'re happy with the results, Next turn sends them to the LLM, which narrates and plans the enemy turn.');
            break;
        case 'running':
            body = resultsBlock(st);
            break;
        case 'enemyDone':
            body = '<h3>Enemy turn done</h3>' + resultsBlock(st)
                + nextBar('Next turn: the LLM narrates this and pre-plans reactions for your turn.');
            break;
        case 'over':
            body = `<h3>Combat over</h3>${resultsBlock(st)}
              <div class="gc-next"><span class="gc-grow">Undo if this was a mistake, or end combat and go back to the story.</span>${button('end', `${icon('door-open')} End combat`, { cls: 'gc-primary gc-big' })}</div>`;
            break;
        default:
            body = '';
    }
    return `<section class="gc-panel gc-turn" aria-label="Turn">${body}${debugView(st, ui)}</section>`;
}

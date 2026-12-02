import { esc } from '../../core/text.js';
import { button, icon } from '../html.js';
import { playerView, situationsBox } from './player.js';
import { reviewView } from './review.js';
import { defendView } from './defend.js';
import { choosing } from '../../engine/choices.js';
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

/** The LLM's closing narration and recap of the fight (editable; used in the end-of-combat summary). */
function finaleBlock(st) {
    const f = st.finale;
    if (!f || f.status === 'pending') {
        return `<div class="gc-finale"><p>${icon('spinner fa-spin')} The LLM is narrating how the fight ended…</p></div>`;
    }
    if (f.status === 'error') {
        return `<div class="gc-finale"><div class="gc-flag gc-flag-error">${icon('triangle-exclamation')} No closing narration: ${esc(f.error)}. The summary will list the final turn's results instead.</div>
          <div class="gc-row-end">${button('fin-again', `${icon('rotate-right')} Narrate the ending again`, { cls: 'gc-btn-small' })}</div></div>`;
    }
    return `
      <div class="gc-finale">
        <label class="gc-block">How it ended <small class="gc-muted">(edit freely; goes into the summary)</small>
          <textarea class="text_pole" rows="4" data-fin="narration">${esc(f.narration)}</textarea>
        </label>
        <label class="gc-block">Recap of the whole fight
          <textarea class="text_pole" rows="3" data-fin="recap">${esc(f.recap)}</textarea>
        </label>
        <div class="gc-row-end">${button('fin-again', `${icon('rotate-right')} Narrate the ending again`, { cls: 'gc-btn-small' })}</div>
      </div>`;
}

/** Foes left down, bound or surrendered: leave them, or finish them off before going back to the story. */
function helplessBlock(st) {
    const list = st.combatants.filter(c => c.side === 'enemy' && ['down', 'bound', 'surrendered'].includes(c.status));
    if (!list.length) return '';
    return `
      <div class="gc-helpless">
        <div class="gc-sub">Foes still alive <span class="gc-muted gc-small">· they stay in the story as they are, unless you finish them off</span></div>
        ${list.map(c => `<div class="gc-row-end"><span class="gc-grow">${esc(c.name)} (${esc(c.id)}) · ${esc(c.status)} · HP ${esc(c.hp)}/${esc(c.maxHp)}</span>${button('finish', `${icon('skull')} Finish off`, { cls: 'gc-btn-small', attrs: `data-id="${esc(c.id)}"` })}</div>`).join('')}
      </div>`;
}

/** split: the review's narration is drawn apart as its own card (phone design, reviewView). */
export function turnPanelView(st, ui, split = false) {
    let body;
    if (choosing(st)) body = `<h3 class="gc-warn-text">${esc(st.pending.owner)}: your choice</h3><p class="gc-muted gc-small">The step waits for it.</p>` + resultsBlock(st);
    else if (st.pending) body = defendView(st, ui) + resultsBlock(st);
    else switch (st.phase) {
        case 'thinking':
            body = `
              <h3>${icon('spinner fa-spin')} Asking the LLM…</h3>
              <p class="gc-muted">A separate request with only the combat transcript and sheets. The main chat isn't touched.</p>
              ${button('manual', `${icon('paste')} Paste a reply instead`)}`;
            break;
        case 'review':
            body = reviewView(st, ui, split);
            break;
        case 'player':
            body = playerView(st, ui.form, ui) + resultsBlock(st)
                + nextBar('When you\'re happy with the results, Next turn sends them to the LLM, which narrates and plans the enemy turn.');
            break;
        case 'running':
            body = resultsBlock(st);
            break;
        case 'enemyDone':
            body = '<h3>Enemy turn done</h3>' + resultsBlock(st)
                + (st.rerun ? `<div class="gc-row-end gc-rerun"><span class="gc-grow gc-muted gc-small">Not what you wanted? Run the same plan again with new rolls, or have the LLM plan the turn again.</span>${button('rerun', `${icon('rotate-right')} Run the turn again`, { cls: 'gc-btn-small' })}${button('replan', `${icon('comments')} Plan it again`, { cls: 'gc-btn-small' })}</div>` : '')
                + situationsBox(st)
                + nextBar('Next turn: the LLM narrates this, then your turn starts.');
            break;
        case 'over':
            body = `<h3>Combat over</h3>${finaleBlock(st)}${helplessBlock(st)}${resultsBlock(st)}
              <div class="gc-next"><span class="gc-grow">Undo if this was a mistake, or end combat and go back to the story.</span>${button('end', `${icon('door-open')} End combat`, { cls: 'gc-primary gc-big' })}</div>`;
            break;
        default:
            body = '';
    }
    return `<section class="gc-panel gc-turn" aria-label="Turn">${body}${debugView(st, ui)}</section>`;
}

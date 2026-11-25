import { esc } from '../../core/text.js';
import { button, icon } from '../html.js';

const STAGES = [
    ['player', 'Your turn'],
    ['thinking', 'LLM narrates & plans'],
    ['review', 'Check the reply'],
    ['running', 'Engine runs plan'],
    ['enemyDone', 'Enemy turn done'],
];

export function headerView(st) {
    const cur = st.phase === 'over' ? null : st.phase;
    return `
      <header class="gc-header">
        <span class="gc-badge">COMBAT MODE</span>
        <h2 class="gc-title">${esc(st.title)}</h2>
        <span class="gc-muted">Round ${st.round}</span>
        <span class="gc-pill">${icon('lock')} Main chat locked</span>
        <span class="gc-grow"></span>
        ${button('undo', `${icon('rotate-left')} Undo`, { disabled: !st.history?.length, title: 'Undo the last change' })}
        ${button('end', `${icon('door-open')} End combat`)}
      </header>
      <nav class="gc-stages" aria-label="Turn loop">
        ${STAGES.map(([id, label]) => `<span class="gc-stage${id === cur ? ' gc-stage-on' : ''}">${esc(label)}</span>`).join('<span class="gc-muted">›</span>')}
        ${st.phase === 'over' ? '<span class="gc-stage gc-stage-on">Combat over</span>' : ''}
      </nav>`;
}

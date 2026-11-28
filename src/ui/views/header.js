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
        ${button('join', `${icon('user-plus')} Add combatant`, { disabled: st.phase === 'over', title: 'Someone joins the fight (a summon, reinforcements)' })}
        ${button('undo', `${icon('rotate-left')} Undo`, { disabled: !st.history?.length, title: 'Undo the last change' })}
        ${button('end', `${icon('door-open')} End combat`)}
      </header>
      <nav class="gc-stages" aria-label="Turn loop">
        ${STAGES.map(([id, label]) => `<span class="gc-stage${id === cur ? ' gc-stage-on' : ''}">${esc(label)}</span>`).join('<span class="gc-muted">›</span>')}
        ${st.phase === 'over' ? '<span class="gc-stage gc-stage-on">Combat over</span>' : ''}
      </nav>
      ${countdownsHtml(st)}`;
}

/** Countdowns on screen: "the hostage is shot · 3" (red: ends the fight). */
export function countdownsHtml(st) {
    if (!st.countdowns?.length) return '';
    return `<div class="gc-countdowns" aria-label="Countdowns">${st.countdowns.map(c => `<span class="gc-countdown${c.effect?.endFight ? ' gc-countdown-end' : ''}" title="${esc(`${c.text} in ${c.left} round${c.left === 1 ? '' : 's'}${c.effect?.endFight ? ': the fight ends then' : ''}`)}">${icon('hourglass-half')} ${esc(c.text)} · ${c.left}</span>`).join('')}</div>`;
}

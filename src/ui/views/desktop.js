/**
 * Desktop design of the combat screen (window wider than tall). The phone design (header.js, roster.js, the
 * .gc-shell layout) is unchanged and still used when the window is taller than wide.
 *
 * A floating card, not the whole screen: header with the turn steps, Undo and the window buttons
 * (minimize, maximize, close = end combat); the three sides as card groups side by side, each as wide as its cards
 * need; below, the transcript on the left and the turn panel (turnPanel.js, every feature kept) on the right.
 */
import { poolText, fpText, shownValue, countsUp } from '../../engine/lookup.js';
import { esc } from '../../core/text.js';
import { options, button, icon } from '../html.js';
import { dist, nearestOpponent } from '../../engine/geometry.js';
import { conditions, conditionText, effDr, effMove, STATS } from '../../engine/effects.js';
import { transcriptView } from './transcript.js';
import { turnPanelView } from './turnPanel.js';
import { postureText } from '../../engine/posture.js';
import { countdownsHtml } from './header.js';

const STATUSES = ['ok', 'down', 'dead', 'fled', 'surrendered', 'bound'];
const STAGES = [
    ['player', 'Your turn'],
    ['thinking', 'LLM narrates & plans'],
    ['review', 'Check the reply'],
    ['running', 'Engine runs plan'],
    ['enemyDone', 'Enemy turn done'],
];

/** Desktop design when the window is wider than tall (and wider than a phone). */
export function wantsDesktop() {
    if (window.matchMedia?.('(max-width: 600px)').matches === true) return false;
    return (window.innerWidth || 0) > (window.innerHeight || 0);
}

/** party = your characters, ally = fights on your side, enemy = the other side. */
const groupOf = (c) => (c.side === 'enemy' ? 'enemy' : (c.role === 'ally' || (c.role !== 'party' && c.controller === 'llm')) ? 'ally' : 'party');

function header(st, win) {
    const cur = st.phase === 'over' ? null : st.phase;
    const winBtn = (act, ic, label) => `<button type="button" class="gc-dk-win" data-act="${act}" title="${label}" aria-label="${label}">${icon(ic)}</button>`;
    return `
      <header class="gc-dk-head">
        <span class="gc-badge">COMBAT MODE</span>
        <h2 class="gc-dk-title" title="${esc(st.title)}">${esc(st.title)}</h2>
        <span class="gc-dk-round">Round ${st.round}</span>
        <nav class="gc-dk-stages" aria-label="Turn loop">
          ${STAGES.map(([id, label]) => `<span class="gc-stage${id === cur ? ' gc-stage-on' : ''}">${esc(label)}</span>`).join('')}
          ${st.phase === 'over' ? '<span class="gc-stage gc-stage-on">Combat over</span>' : ''}
        </nav>
        ${countdownsHtml(st)}
        <span class="gc-grow"></span>
        ${button('join', `${icon('user-plus')} Add combatant`, { disabled: st.phase === 'over', title: 'Someone joins the fight (a summon, reinforcements)' })}
        ${button('undo', `${icon('rotate-left')} Undo`, { disabled: !st.history?.length, title: 'Undo the last change' })}
        <span class="gc-dk-winbtns">
          ${win === 'min' ? winBtn('win-normal', 'window-restore', 'Restore') : winBtn('win-min', 'window-minimize', 'Minimize')}
          ${win === 'max' ? winBtn('win-normal', 'window-restore', 'Restore size') : winBtn('win-max', 'window-maximize', 'Maximize')}
          ${winBtn('end', 'xmark', 'Close: end combat')}
        </span>
      </header>`;
}

const hpRollText = (c) => Object.entries(c.hpRollState || {}).filter(([, s]) => s.s || s.f || s.stable)
    .map(([n, s]) => `${esc(n)} ${s.stable ? 'stable' : `${s.s}✓ ${s.f}✗`}`);

function card(st, c) {
    const id = esc(c.id);
    const near = c.status === 'ok' ? nearestOpponent(st, c) : null;
    const pct = Math.max(0, Math.min(100, Math.round((c.hp / (c.maxHp || 1)) * 100)));
    const who = c.controller === 'user' ? (c.side === 'player' && c.role === 'ally' ? 'ally · you' : 'you') : (c.side === 'player' ? 'ally · LLM' : 'LLM');
    const info = [
        Number.isFinite(c.initiative) ? `Initiative ${c.initiative}` : '',
        ...hpRollText(c),
        near ? `${dist(c, near)} yd to ${esc(near.id)}` : '',
        `Move ${effMove(c)}`, `DR ${effDr(c)}`,
        ...(c.pools || []).filter(p => p.max > 0).map(p => esc(poolText(st.rules, p.name, p.cur, p.max, c))),
        (c.disarmed || []).length ? `dropped: ${esc(c.disarmed.map(x => x.weapon.name).join(', '))}` : '',
        (c.held || []).length ? `in hand: ${esc(c.held.join(', '))}` : '',
        c.charging ? `casting ${esc(c.charging.weapon)} (${c.charging.done})` : '',
        Object.values(c.defUsed || {}).some(n => n > 0) ? `defended: ${esc(Object.entries(c.defUsed).filter(([, n]) => n > 0).map(([k, n]) => `${k}${n > 1 ? ` ×${n}` : ''}`).join(', '))}` : '',
    ].filter(Boolean).join(' · ');
    const chips = conditions(c).map((x, i) => `<span class="gc-cond gc-cond-${x.kind}">${esc(conditionText(x))}<button type="button" class="gc-icon-btn" data-act="rm-cond" data-id="${id}" data-i="${i}" aria-label="Remove ${esc(x.name)}">${icon('xmark')}</button></span>`).join('');
    return `
      <article class="gc-dk-unit gc-dk-${groupOf(c)}${c.status !== 'ok' ? ' gc-dk-out' : ''}" aria-label="${id}">
        <div class="gc-dk-name" title="${id} · ${esc(c.name)}"><b>${id}</b> <span class="gc-muted">${esc(c.name)} · ${who}</span></div>
        <div class="gc-dk-unit-top">
          <div class="gc-dk-fields">
            <label>HP<input class="text_pole" type="number" step="1" data-roster="${id}" data-f="hp" value="${c.hp}" title="max ${c.maxHp}"></label>
            ${c.maxFp > 0 ? `<label>${esc(c.fpName || 'FP')}<input class="text_pole" type="number" step="1" data-roster="${id}" data-f="fp" value="${shownValue(st.rules, c.fpName || 'FP', c.fp, c.maxFp, c)}" title="max ${c.maxFp}"></label>` : ''}
            <label>Pos<input class="text_pole" type="number" step="1" data-roster="${id}" data-f="pos" value="${c.pos}"></label>
            <select class="text_pole" data-roster="${id}" data-f="status" aria-label="Status of ${id}">${options(STATUSES, c.status)}</select>${c.posture ? `<select class="text_pole" data-roster="${id}" data-f="posture" aria-label="Posture of ${id}" title="${esc(postureText(c))}">${options((st.rules.postures?.list || []).map(x => x.name), c.posture.name)}</select>` : ''}
          </div>
        </div>
        <div class="gc-dk-hp"><div class="gc-hpbar"><div style="width:${pct}%"></div></div><span>${c.hp}/${c.maxHp}${c.maxFp > 0 ? ` · ${esc(fpText(st.rules, c))}` : ''}</span></div>
        <div class="gc-dk-info">${info}${chips ? ` <span class="gc-conds">${chips}</span>` : ''}</div>
        <details class="gc-addcond gc-dk-addcond"><summary class="gc-cond-btn" role="button">${icon('plus')} Condition</summary>
          <div class="gc-unit-fields">
            <input class="text_pole gc-cond-name" data-cond="${id}" data-k="name" placeholder="name, e.g. Blinded" aria-label="Condition name">
            <select class="text_pole" data-cond="${id}" data-k="kind" aria-label="Kind">${options([{ value: 'debuff', label: 'penalty' }, { value: 'buff', label: 'bonus' }, { value: 'stun', label: 'stunned' }], 'debuff')}</select>
            <select class="text_pole" data-cond="${id}" data-k="stat" aria-label="Applies to">${options(STATS, 'all')}</select>
            <label>Mod <input class="text_pole" type="number" step="1" data-cond="${id}" data-k="mod" value="-2"></label>
            <label>Turns <input class="text_pole" type="number" min="1" step="1" data-cond="${id}" data-k="turns" value="1"></label>
            <button type="button" class="menu_button gc-btn gc-btn-small" data-act="add-cond" data-id="${id}">Add</button>
          </div>
        </details>
      </article>`;
}

function sides(st) {
    const groups = [['party', 'Your party'], ['ally', 'Allies'], ['enemy', 'Enemies']]
        .map(([g, title]) => ({ g, title, list: st.combatants.filter(c => groupOf(c) === g) }));
    const cols = groups.map(x => (x.list.length ? `minmax(300px, ${x.list.length}fr)` : 'minmax(150px, .5fr)')).join(' ');
    return `
      <div class="gc-dk-sides" style="grid-template-columns:${cols}">
        ${groups.map(x => `
          <section class="gc-dk-side gc-dk-side-${x.g}" aria-label="${x.title}">
            <h4>${x.title} <span class="gc-muted">${x.list.filter(c => c.status === 'ok').length} standing</span></h4>
            ${x.list.map(c => card(st, c)).join('') || '<div class="gc-muted gc-small">None</div>'}
          </section>`).join('')}
      </div>`;
}

/** The whole desktop card. win: 'normal' | 'max' | 'min'. */
export function desktopView(st, ui, win) {
    return `
      <div class="gc-dk-shell">
        ${header(st, win)}
        ${win === 'min' ? '' : `
        ${sides(st)}
        <div class="gc-dk-main">
          ${transcriptView(st, ui)}
          ${turnPanelView(st, ui)}
        </div>`}
      </div>`;
}

/** Scroll boxes whose position survives a redraw. */
export const DESK_SCROLLERS = '.gc-dk-side, .gc-dk-main .gc-transcript, .gc-dk-main .gc-turn';

/**
 * Stage 1 on desktop: the plan and the reactions side by side. Moves the review panel's own nodes into two
 * columns after drawing (review.js is shared with the phone design and stays as it is).
 */
export function arrangeReview(root) {
    const turn = root.querySelector('.gc-dk-main .gc-turn');
    const subs = turn ? [...turn.children].filter(el => el.classList.contains('gc-sub')) : [];
    if (subs.length < 2) return; // no plan (reactions only): one column
    const [planSub, reactSub] = subs;
    const cols = document.createElement('div');
    cols.className = 'gc-dk-rvcols';
    const plan = document.createElement('div');
    const react = document.createElement('div');
    plan.className = react.className = 'gc-dk-rvcol';
    turn.insertBefore(cols, planSub);
    cols.append(plan, react);
    for (let el = cols.nextElementSibling; el && el !== reactSub;) { const next = el.nextElementSibling; plan.appendChild(el); el = next; }
    for (let el = cols.nextElementSibling; el && !el.matches('.gc-flag, .gc-details, .gc-row-end');) { const next = el.nextElementSibling; react.appendChild(el); el = next; }
}

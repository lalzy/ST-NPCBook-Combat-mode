/**
 * Desktop / browser design of the combat screen (PCs, laptops, tablets). Separate from the phone design
 * (views/header.js + views/roster.js), which is left as it is.
 *
 * A horizontal battle board that always fits the window, with no page scrolling:
 *   [ Your side: party + allies ] [ Turn panel ] [ Transcript ] [ Enemies ]
 * Each column scrolls on its own, so any number of PCs, allies and enemies fit without pushing the turn
 * controls off screen. Narrower windows (laptops, tablets) put the transcript under the turn panel.
 */
import { poolText, fpText, shownValue, countsUp } from '../../engine/lookup.js';
import { esc } from '../../core/text.js';
import { options, button, icon } from '../html.js';
import { dist, nearestOpponent } from '../../engine/geometry.js';
import { conditions, conditionText, effDr, effMove, STATS } from '../../engine/effects.js';
import { inTurn } from '../../engine/turns.js';
import { normalizeForm } from '../views/player.js';
import { transcriptView } from '../views/transcript.js';
import { turnPanelView } from '../views/turnPanel.js';
import { postureText } from '../../engine/posture.js';
import { countdownsHtml } from '../views/header.js';

const STATUSES = ['ok', 'down', 'dead', 'fled', 'surrendered', 'bound'];
const STAGES = [
    ['player', 'Your turn'],
    ['thinking', 'LLM narrates & plans'],
    ['review', 'Check the reply'],
    ['running', 'Engine runs plan'],
    ['enemyDone', 'Enemy turn done'],
];

/** party = your own characters, ally = fights on your side, enemy = the other side. */
export function groupOf(c) {
    if (c.side === 'enemy') return 'enemy';
    if (c.role === 'ally' || (c.role !== 'party' && c.controller === 'llm')) return 'ally';
    return 'party';
}

function headerDesk(st) {
    const cur = st.phase === 'over' ? null : st.phase;
    return `
      <header class="gc-dk-header">
        <span class="gc-badge">COMBAT MODE</span>
        <h2 class="gc-dk-title" title="${esc(st.title)}">${esc(st.title)}</h2>
        <span class="gc-dk-round">Round ${st.round}</span>
        <nav class="gc-dk-stages" aria-label="Turn loop">
          ${STAGES.map(([id, label]) => `<span class="gc-stage${id === cur ? ' gc-stage-on' : ''}">${esc(label)}</span>`).join('<span class="gc-muted">›</span>')}
          ${st.phase === 'over' ? '<span class="gc-stage gc-stage-on">Combat over</span>' : ''}
        </nav>
        ${countdownsHtml(st)}
        <span class="gc-grow"></span>
        <span class="gc-pill" title="The main chat is locked while combat is open">${icon('lock')} Chat locked</span>
        ${button('join', `${icon('user-plus')} Add combatant`, { disabled: st.phase === 'over', title: 'Someone joins the fight (a summon, reinforcements)' })}
        ${button('undo', `${icon('rotate-left')} Undo`, { disabled: !st.history?.length, title: 'Undo the last change' })}
        ${button('end', `${icon('door-open')} End combat`)}
      </header>`;
}

/** Who may be picked as actor / target right now (your turn, nothing paused for a defense). */
function picking(st, ui) {
    if (st.phase !== 'player' || st.pending) return null;
    const f = normalizeForm(st, ui.form || {});
    const actors = new Set(st.combatants.filter(c => c.controller === 'user' && c.status === 'ok' && inTurn(st, c)).map(c => c.id));
    return { actor: f.actor, target: f.target, actors };
}

const hpRollText = (c) => Object.entries(c.hpRollState || {}).filter(([, s]) => s.s || s.f || s.stable)
    .map(([n, s]) => `${esc(n)} ${s.stable ? 'stable' : `${s.s}✓ ${s.f}✗`}`);

function unitCard(st, c, pick) {
    const id = esc(c.id);
    const near = c.status === 'ok' ? nearestOpponent(st, c) : null;
    const pct = Math.max(0, Math.min(100, Math.round((c.hp / (c.maxHp || 1)) * 100)));
    const who = c.controller === 'user' ? 'you' : 'LLM';
    const isActor = pick && pick.actor === c.id;
    const isTarget = pick && pick.target === c.id && !isActor;
    let pickBtn = '';
    if (pick && pick.actors.has(c.id) && !isActor) pickBtn = `<button type="button" class="menu_button gc-dk-pick" data-act="pick-actor" data-id="${id}" title="Act with ${id}">${icon('hand-fist')} Act</button>`;
    else if (pick && !isActor && !isTarget && pick.actor && !['dead', 'fled'].includes(c.status)) pickBtn = `<button type="button" class="menu_button gc-dk-pick" data-act="pick-target" data-id="${id}" title="Target ${id}">${icon('crosshairs')} Target</button>`;
    const info = [
        Number.isFinite(c.initiative) ? `Init ${c.initiative}` : '',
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
      <article class="gc-dk-unit gc-dk-${groupOf(c)}${c.status !== 'ok' ? ' gc-dk-out' : ''}${isActor ? ' gc-dk-actor' : ''}${isTarget ? ' gc-dk-target' : ''}" aria-label="${id}">
        <div class="gc-dk-unit-top">
          <div class="gc-dk-names"><b title="${esc(c.name)}">${id}</b><span class="gc-muted">${esc(c.name)} · ${who}</span></div>
          ${isActor ? `<span class="gc-dk-tag gc-dk-tag-actor">${icon('hand-fist')} acting</span>` : ''}
          ${isTarget ? `<span class="gc-dk-tag gc-dk-tag-target">${icon('crosshairs')} target</span>` : ''}
          ${pickBtn}
        </div>
        <div class="gc-dk-hpline"><div class="gc-hpbar"><div style="width:${pct}%"></div></div><span class="gc-dk-hpnum">${c.hp}/${c.maxHp}</span></div>
        <div class="gc-dk-fields">
          <label>HP<input class="text_pole" type="number" step="1" data-roster="${id}" data-f="hp" value="${c.hp}"></label>
          ${c.maxFp > 0 ? `<label title="max ${c.maxFp}${countsUp(st.rules, c.fpName || 'FP', c) ? ' (counts up)' : ''}">${esc(c.fpName || 'FP')}<input class="text_pole" type="number" step="1" data-roster="${id}" data-f="fp" value="${shownValue(st.rules, c.fpName || 'FP', c.fp, c.maxFp, c)}"></label>` : ''}
          <label>Pos<input class="text_pole" type="number" step="1" data-roster="${id}" data-f="pos" value="${c.pos}"></label>
          <select class="text_pole" data-roster="${id}" data-f="status" aria-label="Status of ${id}">${options(STATUSES, c.status)}</select>${c.posture ? `<select class="text_pole" data-roster="${id}" data-f="posture" aria-label="Posture of ${id}" title="${esc(postureText(c))}">${options((st.rules.postures?.list || []).map(x => x.name), c.posture.name)}</select>` : ''}
        </div>
        <div class="gc-dk-info">${info}</div>
        ${chips ? `<div class="gc-conds">${chips}</div>` : ''}
        <details class="gc-addcond gc-dk-addcond"><summary class="gc-cond-btn" role="button">${icon('plus')} Condition</summary>
          <div class="gc-dk-condform">
            <input class="text_pole" data-cond="${id}" data-k="name" placeholder="name, e.g. Blinded" aria-label="Condition name">
            <select class="text_pole" data-cond="${id}" data-k="kind" aria-label="Kind">${options([{ value: 'debuff', label: 'penalty' }, { value: 'buff', label: 'bonus' }, { value: 'stun', label: 'stunned' }], 'debuff')}</select>
            <select class="text_pole" data-cond="${id}" data-k="stat" aria-label="Applies to">${options(STATS, 'all')}</select>
            <label>Mod<input class="text_pole" type="number" step="1" data-cond="${id}" data-k="mod" value="-2"></label>
            <label>Turns<input class="text_pole" type="number" min="1" step="1" data-cond="${id}" data-k="turns" value="1"></label>
            <button type="button" class="menu_button gc-btn gc-btn-small" data-act="add-cond" data-id="${id}">Add</button>
          </div>
        </details>
      </article>`;
}

function group(st, list, title, cls, pick) {
    if (!list.length) return '';
    const up = list.filter(c => c.status === 'ok').length;
    return `
      <div class="gc-dk-group gc-dk-group-${cls}">
        <div class="gc-dk-group-head"><b>${title}</b><span class="gc-muted gc-small">${up}/${list.length} standing</span></div>
        <div class="gc-dk-cards">${list.map(c => unitCard(st, c, pick)).join('')}</div>
      </div>`;
}

function lanes(st, ui) {
    const pick = picking(st, ui);
    const by = (g) => st.combatants.filter(c => groupOf(c) === g);
    const allyCtl = by('ally').some(c => c.controller === 'user') ? 'you act for them' : 'the LLM plans for them';
    return {
        ours: `
          <section class="gc-dk-lane gc-dk-lane-ours" aria-label="Your side">
            ${group(st, by('party'), 'Your party', 'party', pick)}
            ${group(st, by('ally'), `Allies <span class="gc-muted gc-small">· ${allyCtl}</span>`, 'ally', pick)}
          </section>`,
        theirs: `
          <section class="gc-dk-lane gc-dk-lane-theirs" aria-label="Enemies">
            ${group(st, by('enemy'), 'Enemies', 'enemy', pick) || '<div class="gc-muted">No enemies.</div>'}
          </section>`,
    };
}

/** The whole desktop screen. */
export function boardView(st, ui) {
    const { ours, theirs } = lanes(st, ui);
    return `
      <div class="gc-dk-shell">
        ${headerDesk(st)}
        <div class="gc-dk-board">
          ${ours}
          <div class="gc-dk-center">${turnPanelView(st, ui)}</div>
          <div class="gc-dk-log">${transcriptView(st, ui)}</div>
          ${theirs}
        </div>
      </div>`;
}

/** Scroll boxes whose position survives a redraw (desktop). */
export const DESK_SCROLLERS = '.gc-dk-lane-ours, .gc-dk-lane-theirs, .gc-dk-center .gc-turn, .gc-dk-log .gc-transcript';

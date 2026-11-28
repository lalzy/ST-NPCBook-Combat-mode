import { esc } from '../../core/text.js';
import { poolText, fpText, shownValue, countsUp } from '../../engine/lookup.js';
import { options, icon } from '../html.js';
import { dist, nearestOpponent } from '../../engine/geometry.js';
import { conditions, conditionText, effDr, effMove, STATS } from '../../engine/effects.js';
import { postureText } from '../../engine/posture.js';

const STATUSES = ['ok', 'down', 'dead', 'fled', 'surrendered', 'bound'];

export function rosterView(st) {
    const rows = st.combatants.map(c => {
        const near = c.status === 'ok' ? nearestOpponent(st, c) : null;
        const pct = Math.max(0, Math.min(100, Math.round((c.hp / (c.maxHp || 1)) * 100)));
        return `
          <div class="gc-unit gc-side-${c.side}${c.status !== 'ok' ? ' gc-unit-out' : ''}">
            <div class="gc-unit-head">
              <b>${esc(c.id)}</b>
              <span class="gc-muted">${esc(c.name)} · ${c.controller === 'user' ? (c.side === 'player' && c.role === 'ally' ? 'ally · you' : 'you') : (c.side === 'player' ? 'ally · LLM' : 'LLM')}</span>
            </div>
            <div class="gc-hpbar"><div style="width:${pct}%"></div></div>
            <div class="gc-unit-fields">
              <label>HP <input class="text_pole" type="number" step="1" data-roster="${esc(c.id)}" data-f="hp" value="${c.hp}"></label>
              <span class="gc-muted">/ ${c.maxHp}</span>
              ${c.maxFp > 0 ? `<label>${esc(c.fpName || 'FP')} <input class="text_pole" type="number" step="1" data-roster="${esc(c.id)}" data-f="fp" value="${shownValue(st.rules, c.fpName || 'FP', c.fp, c.maxFp, c)}"></label><span class="gc-muted">/ ${c.maxFp}</span>` : ''}
              ${(c.pools || []).filter(p => p.max > 0).map(p => `<span class="gc-muted">${esc(poolText(st.rules, p.name, p.cur, p.max, c))}</span>`).join('')}
              <label>Pos <input class="text_pole" type="number" step="1" data-roster="${esc(c.id)}" data-f="pos" value="${c.pos}"></label>
              <select class="text_pole" data-roster="${esc(c.id)}" data-f="status" aria-label="Status of ${esc(c.id)}">${options(STATUSES, c.status)}</select>${c.posture ? `<select class="text_pole" data-roster="${esc(c.id)}" data-f="posture" aria-label="Posture of ${esc(c.id)}" title="${esc(postureText(c))}">${options((st.rules.postures?.list || []).map(x => x.name), c.posture.name)}</select>` : ''}
            </div>
            <div class="gc-muted gc-small">${Number.isFinite(c.initiative) ? `Initiative ${c.initiative} · ` : ''}${hpRollText(c)}${near ? `${dist(c, near)} yd to ${esc(near.id)} · ` : ''}Move ${effMove(c)} · DR ${effDr(c)}${(c.disarmed || []).length ? ` · dropped: ${esc(c.disarmed.map(x => x.weapon.name).join(', '))}` : ''}${(c.held || []).length ? ` · in hand: ${esc(c.held.join(', '))}` : ''}${c.charging ? ` · casting ${esc(c.charging.weapon)} (${c.charging.done})` : ''}${Object.values(c.defUsed || {}).some(n => n > 0) ? ` · defended: ${esc(Object.entries(c.defUsed).filter(([, n]) => n > 0).map(([k, n]) => `${k}${n > 1 ? ` ×${n}` : ''}`).join(', '))}` : ''}</div>
            ${conditionsBox(c)}
          </div>`;
    }).join('');
    return `<section class="gc-roster" aria-label="Combatants">${rows}</section>`;
}

/** Progress on low-HP rolls (death saves…): "Death save 2✓ 1✗ · " */
const hpRollText = (c) => Object.entries(c.hpRollState || {}).filter(([, s]) => s.s || s.f || s.stable)
    .map(([n, s]) => `${esc(n)} ${s.stable ? 'stable' : `${s.s}✓ ${s.f}✗`} · `).join('');

/** Conditions (stun, buffs, debuffs) with a remove button, and a small form to add one by hand. */
function conditionsBox(c) {
    const id = esc(c.id);
    const chips = conditions(c).map((x, i) => `
              <span class="gc-cond gc-cond-${x.kind}">${esc(conditionText(x))}
                <button type="button" class="gc-icon-btn" data-act="rm-cond" data-id="${id}" data-i="${i}" aria-label="Remove ${esc(x.name)}">${icon('xmark')}</button></span>`).join('');
    return `
            ${chips ? `<div class="gc-conds">${chips}</div>` : ''}
            <details class="gc-addcond"><summary class="gc-cond-btn" role="button">${icon('plus')} Condition</summary>
              <div class="gc-unit-fields">
                <input class="text_pole gc-cond-name" data-cond="${id}" data-k="name" placeholder="name, e.g. Blinded" aria-label="Condition name">
                <select class="text_pole" data-cond="${id}" data-k="kind" aria-label="Kind">${options([{ value: 'debuff', label: 'penalty' }, { value: 'buff', label: 'bonus' }, { value: 'stun', label: 'stunned' }], 'debuff')}</select>
                <select class="text_pole" data-cond="${id}" data-k="stat" aria-label="Applies to">${options(STATS, 'all')}</select>
                <label>Mod <input class="text_pole" type="number" step="1" data-cond="${id}" data-k="mod" value="-2"></label>
                <label>Turns <input class="text_pole" type="number" min="1" step="1" data-cond="${id}" data-k="turns" value="1"></label>
                <button type="button" class="menu_button gc-btn gc-btn-small" data-act="add-cond" data-id="${id}">Add</button>
              </div>
            </details>`;
}

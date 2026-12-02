import { esc, norm } from '../../core/text.js';
import { poolText, shownValue } from '../../engine/lookup.js';
import { options, icon, posInput } from '../html.js';
import { dist, nearestOpponent } from '../../engine/geometry.js';
import { conditions, conditionText, effDr, effMove, STATS } from '../../engine/effects.js';
import { postureText } from '../../engine/posture.js';
import { ammoLeft, loadedText } from '../../engine/ammo.js';
import { groupOf } from './desktop.js';

const STATUSES = ['ok', 'down', 'dead', 'fled', 'surrendered', 'bound'];

const TYPE = { party: 'user', ally: 'ally', enemy: 'enemy' };

/** Ammo items any of c's weapons can load: their pools are ammo, not resources. */
const ammoItems = (c) => new Set((c.weapons || []).flatMap(w => (w.ammo?.choices || []).map(x => norm(x.item))));

/** "Arrows 18/20" for the loaded ammo of each ammo weapon in hand ("no arrow" when unloaded). */
function loadedAmmo(c) {
    const held = new Set((c.held || []).map(norm));
    return (c.weapons || []).filter(w => w.ammo && held.has(norm(w.name))).map(w => {
        const p = w.ammo.item && (c.pools || []).find(x => norm(x.name) === norm(w.ammo.item));
        return p ? `${esc(p.name)} ${ammoLeft(c, p.name)}/${p.max}` : esc(loadedText(w));
    }).join(', ');
}

/**
 * One combatant as two lines: type, name, controller and loaded ammo; then resources (as many as fit on the line)
 * and position. The chevron opens the rest: every resource, status, posture, details and conditions.
 */
function unit(st, c, open) {
    const id = esc(c.id);
    const near = c.status === 'ok' ? nearestOpponent(st, c) : null;
    const pct = Math.max(0, Math.min(100, Math.round((c.hp / (c.maxHp || 1)) * 100)));
    const g = groupOf(c);
    const ammo = loadedAmmo(c);
    const skip = ammoItems(c);
    const pools = (c.pools || []).filter(p => p.max > 0 && !skip.has(norm(p.name)));
    const resources = [
        `<label>HP<input class="text_pole" type="number" step="1" data-roster="${id}" data-f="hp" value="${c.hp}"><span class="gc-muted">/${c.maxHp}</span></label>`,
        c.maxFp > 0 ? `<label>${esc(c.fpName || 'FP')}<input class="text_pole" type="number" step="1" data-roster="${id}" data-f="fp" value="${shownValue(st.rules, c.fpName || 'FP', c.fp, c.maxFp, c)}"><span class="gc-muted">/${c.maxFp}</span></label>` : '',
        ...pools.map(p => `<span>${esc(poolText(st.rules, p.name, p.cur, p.max, c))}</span>`),
    ].filter(Boolean).join('');
    return `
          <div class="gc-unit gc-unit-${g}${c.status !== 'ok' ? ' gc-unit-out' : ''}${open ? ' gc-unit-open' : ''}" style="--hp:${pct}%">
            <div class="gc-unit-l1">
              <span class="gc-unit-type">${TYPE[g]}</span>
              <b class="gc-unit-name" title="${esc(c.name)}">${id}</b>
              <span class="gc-muted gc-unit-ctl">${c.controller === 'user' ? 'you' : 'LLM'}</span>
              ${ammo ? `<span class="gc-unit-ammo">${ammo}</span>` : ''}
              <button type="button" class="gc-icon-btn gc-unit-toggle" data-act="unit-more" data-id="${id}" aria-expanded="${open}" aria-label="${open ? 'Less' : 'More'} about ${id}">${icon(open ? 'chevron-up' : 'chevron-down')}</button>
            </div>
            <div class="gc-unit-l2">
              <div class="gc-unit-res">${resources}</div>
              <label class="gc-unit-pos">Pos${posInput(c)}</label>
            </div>
            ${open ? `
            <div class="gc-unit-more">
              <div class="gc-unit-fields">
                <select class="text_pole" data-roster="${id}" data-f="status" aria-label="Status of ${id}">${options(STATUSES, c.status)}</select>${c.posture ? `<select class="text_pole" data-roster="${id}" data-f="posture" aria-label="Posture of ${id}" title="${esc(postureText(c))}">${options((st.rules.postures?.list || []).map(x => x.name), c.posture.name)}</select>` : ''}
              </div>
              <div class="gc-muted gc-small">${esc(c.name)} · ${Number.isFinite(c.initiative) ? `Initiative ${c.initiative} · ` : ''}${hpRollText(c)}${near ? `${dist(c, near)} yd to ${esc(near.id)} · ` : ''}Move ${effMove(c)} · DR ${effDr(c)}${(c.disarmed || []).length ? ` · dropped: ${esc(c.disarmed.map(x => x.weapon.name).join(', '))}` : ''}${(c.held || []).length ? ` · in hand: ${esc(c.held.join(', '))}` : ''}${c.charging ? ` · casting ${esc(c.charging.weapon)} (${c.charging.done})` : ''}${Object.values(c.defUsed || {}).some(n => n > 0) ? ` · defended: ${esc(Object.entries(c.defUsed).filter(([, n]) => n > 0).map(([k, n]) => `${k}${n > 1 ? ` ×${n}` : ''}`).join(', '))}` : ''}</div>
              ${conditionsBox(c)}
            </div>` : ''}
          </div>`;
}

/** open: ids of combatants shown expanded. */
export function rosterView(st, open = {}) {
    return `<section class="gc-roster" aria-label="Combatants">${st.combatants.map(c => unit(st, c, !!open[c.id])).join('')}</section>`;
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

import { esc } from '../../core/text.js';
import { allActionIds, effectOf, actionLabel, abilitiesFor, usableItemsFor } from '../../engine/lookup.js';
import { offeredWeapons } from './player.js';
import { options, button, icon, flags } from '../html.js';

/** The review panel. split: the narration and its buttons are drawn apart (narrationCard, phone design). */
export function reviewView(st, ui, split = false) {
    const rv = st.review;
    const llm = st.combatants.filter(c => c.controller === 'llm');
    const all = st.combatants.map(c => c.id);
    const allActs = allActionIds(st.rules);
    const enemyNext = rv.next === 'enemy';

    const stepRow = (s, i) => {
        const a = st.combatants.find(c => c.id === s.actor);
        const eff = effectOf(st.rules, s.action);
        // Filter actions per actor (same parity as user actions: hide cast/ability/item/play/ready/reload if actor has none)
        const actList = allActs.filter(id => {
            if (id === s.action) return true;
            if (!a) return true;
            const e = effectOf(st.rules, id);
            if (e?.effect === 'revert') return !!a.shape;
            if (e?.effect === 'ability') return abilitiesFor(a, e).length > 0;
            if (e?.effect === 'item') return usableItemsFor(a).length > 0;
            if (e?.effect === 'ready') return offeredWeapons(st, a, 'ready', e).length > 0;
            if (e?.effect === 'reload') return offeredWeapons(st, a, 'reload', e).length > 0;
            return true;
        });
        const actOpts = (actList.includes(s.action) ? actList : [...actList, s.action]).map(id => ({ value: id, label: actionLabel(st.rules, id) }));
        // Filter weapon/ability list to match the selected action (spells for cast, music for play, weapons for attack, etc.)
        const offered = a ? offeredWeapons(st, a, eff?.effect, eff) : [];
        const wNames = offered.map(w => w.name);
        const weapons = [{ value: '', label: '(auto)' }, ...wNames, ...(s.weapon && !wNames.includes(s.weapon) ? [{ value: s.weapon, label: `⚠ ${s.weapon}` }] : [])];
        const err = s.flags?.some(f => f.level === 'error') && !s.off;
        return `
          <div class="gc-step${s.off ? ' gc-off' : ''}${err ? ' gc-err' : ''}">
            <div class="gc-step-row">
              <span class="gc-n">${i + 1}</span>
              <select class="text_pole" data-rv="step" data-uid="${s.uid}" data-f="actor" aria-label="Actor">${options([{ value: '', label: '?' }, ...llm.map(c => c.id)], s.actor)}</select>
              <select class="text_pole" data-rv="step" data-uid="${s.uid}" data-f="action" aria-label="Action">${options(actOpts, s.action)}</select>
              <select class="text_pole" data-rv="step" data-uid="${s.uid}" data-f="target" aria-label="Target">${options([{ value: '', label: '(nearest)' }, ...all], s.target)}</select>
              ${eff?.effect === 'posture'
                ? `<select class="text_pole" data-rv="step" data-uid="${s.uid}" data-f="posture" aria-label="Posture">${options([{ value: '', label: '?' }, ...(st.rules.postures?.list || []).map(p => p.name)], s.posture || '')}</select>`
                : `<select class="text_pole" data-rv="step" data-uid="${s.uid}" data-f="weapon" aria-label="Weapon">${options(weapons, s.weapon)}</select>`}
              <input class="text_pole gc-yd" type="number" min="0" step="1" data-rv="step" data-uid="${s.uid}" data-f="yards" value="${s.yards ?? ''}" placeholder="yd" aria-label="Yards">
              <button type="button" class="gc-icon-btn" data-act="up" data-kind="step" data-uid="${s.uid}" aria-label="Move up">${icon('arrow-up')}</button>
              <button type="button" class="gc-icon-btn" data-act="down" data-kind="step" data-uid="${s.uid}" aria-label="Move down">${icon('arrow-down')}</button>
              ${button('toggle', s.off ? 'Restore' : 'Remove', { cls: 'gc-btn-small', attrs: `data-kind="step" data-uid="${s.uid}"` })}
            </div>
            ${s.targets?.length > 1 ? `<div class="gc-raw-line">${icon('bolt')} charges → ${esc(s.targets.join(', '))}</div>` : ''}
            ${s.raw ? `<div class="gc-raw-line">“${esc(s.raw)}”</div>` : ''}
            ${s.off ? '' : flags(s.flags, 'step', s.uid)}
          </div>`;
    };

    return `
      <h3>${enemyNext ? (llm.some(c => c.side === 'player') ? 'LLM plan for enemies and allies' : 'LLM plan for the enemy turn') : 'LLM narration before your turn'} · check it</h3>
      ${ui.error && !split ? `<div class="gc-flag gc-flag-error">${icon('triangle-exclamation')} ${esc(ui.error)}. Paste a reply under Raw reply, or ask again.</div>` : ''}
      ${split ? '' : narrationBlock(st)}
      <details class="gc-details gc-raw">
        <summary>Raw reply (edit or paste, then re-read)</summary>
        <textarea class="text_pole" rows="6" data-rv="raw">${esc(rv.raw || '')}</textarea>
        ${button('reparse', `${icon('rotate')} Re-read reply`, { cls: 'gc-btn-small' })}
      </details>
      ${enemyNext ? `
        <div class="gc-sub">Plan <span class="gc-muted">· runs top to bottom</span></div>
        ${rv.steps.map(stepRow).join('') || '<div class="gc-muted">No steps. The enemy side will do nothing.</div>'}
        ${button('add-step', `${icon('plus')} Add step`, { cls: 'gc-btn-small' })}`
        : (rv.steps.length ? `<div class="gc-flag gc-flag-warn">${icon('circle-info')} The reply had ${rv.steps.length} plan step(s), but it's your turn next, so they're ignored.</div>` : '')}
      ${rv.unparsed?.length ? `<div class="gc-flag gc-flag-warn">${icon('circle-info')} Lines not understood: ${rv.unparsed.map(l => `“${esc(l)}”`).join(', ')}</div>` : ''}`;
}

/** Ask again / Run plan and the editable narration. */
function narrationBlock(st) {
    const rv = st.review;
    const enemyNext = rv.next === 'enemy';
    return `
      <div class="gc-row-end gc-rv-actions">
        <span class="gc-muted gc-small gc-grow">${rv.blocking ? 'Fix or remove the flagged items first.' : 'Every item was checked against the sheets.'}</span>
        ${button('ask', `${icon('rotate-right')} Ask again`)}
        ${button('apply', enemyNext ? `${icon('play')} Run plan` : `${icon('play')} Start your turn`, { cls: 'gc-primary', disabled: rv.blocking })}
      </div>
      <label class="gc-block">Narration
        <textarea class="text_pole" rows="3" data-rv="narr">${esc(rv.narration || '')}</textarea>
      </label>`;
}

/** Phone design: the narration as its own small card above the combatants (the plan goes below them). */
export function narrationCard(st, ui) {
    return `<section class="gc-panel gc-narr" aria-label="Narration">
      ${ui.error ? `<div class="gc-flag gc-flag-error">${icon('triangle-exclamation')} ${esc(ui.error)}. Paste a reply under Raw reply, or ask again.</div>` : ''}
      ${narrationBlock(st)}</section>`;
}

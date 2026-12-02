import { esc } from '../../core/text.js';
import { TRIGGER_IDS } from '../../core/constants.js';
import { defenseActions } from '../../engine/system.js';
import { allActionIds, effectOf } from '../../engine/lookup.js';
import { options, button, icon, flags } from '../html.js';
import { reactionSentence } from '../../engine/turns.js';

export function reviewView(st, ui) {
    const rv = st.review;
    const llm = st.combatants.filter(c => c.controller === 'llm');
    const all = st.combatants.map(c => c.id);
    const actions = allActionIds(st.rules);
    const enemyNext = rv.next === 'enemy';

    const stepRow = (s, i) => {
        const a = st.combatants.find(c => c.id === s.actor);
        const wNames = a ? a.weapons.map(w => w.name) : [];
        const weapons = [{ value: '', label: '(auto)' }, ...wNames, ...(s.weapon && !wNames.includes(s.weapon) ? [{ value: s.weapon, label: `⚠ ${s.weapon}` }] : [])];
        const err = s.flags?.some(f => f.level === 'error') && !s.off;
        return `
          <div class="gc-step${s.off ? ' gc-off' : ''}${err ? ' gc-err' : ''}">
            <div class="gc-step-row">
              <span class="gc-n">${i + 1}</span>
              <select class="text_pole" data-rv="step" data-uid="${s.uid}" data-f="actor" aria-label="Actor">${options([{ value: '', label: '?' }, ...llm.map(c => c.id)], s.actor)}</select>
              <select class="text_pole" data-rv="step" data-uid="${s.uid}" data-f="action" aria-label="Action">${options(actions.includes(s.action) ? actions : [...actions, s.action], s.action)}</select>
              <select class="text_pole" data-rv="step" data-uid="${s.uid}" data-f="target" aria-label="Target">${options([{ value: '', label: '(nearest)' }, ...all], s.target)}</select>
              ${effectOf(st.rules, s.action)?.effect === 'posture'
                ? `<select class="text_pole" data-rv="step" data-uid="${s.uid}" data-f="posture" aria-label="Posture">${options([{ value: '', label: '?' }, ...(st.rules.postures?.list || []).map(p => p.name)], s.posture || '')}</select>`
                : `<select class="text_pole" data-rv="step" data-uid="${s.uid}" data-f="weapon" aria-label="Weapon">${options(weapons, s.weapon)}</select>`}
              <input class="text_pole gc-yd" type="number" min="0" step="1" data-rv="step" data-uid="${s.uid}" data-f="yards" value="${s.yards ?? ''}" placeholder="yd" aria-label="Yards">
              <button type="button" class="gc-icon-btn" data-act="up" data-kind="step" data-uid="${s.uid}" aria-label="Move up">${icon('arrow-up')}</button>
              <button type="button" class="gc-icon-btn" data-act="down" data-kind="step" data-uid="${s.uid}" aria-label="Move down">${icon('arrow-down')}</button>
              ${button('toggle', s.off ? 'Restore' : 'Remove', { cls: 'gc-btn-small', attrs: `data-kind="step" data-uid="${s.uid}"` })}
            </div>
            ${s.raw ? `<div class="gc-raw-line">“${esc(s.raw)}”</div>` : ''}
            ${s.off ? '' : flags(s.flags, 'step', s.uid)}
          </div>`;
    };

    const reactRow = (r) => {
        const err = r.flags?.some(f => f.level === 'error') && !r.off;
        const acts = [...defenseActions(st), ...actions];
        const who = [{ value: '', label: 'Who reacts?' }, ...llm.map(c => c.id), ...(r.actor && !llm.some(c => c.id === r.actor) ? [{ value: r.actor, label: `${r.actor} (yours)` }] : [])];
        return `
          <div class="gc-step${r.off ? ' gc-off' : ''}${err ? ' gc-err' : ''}">
            <div class="gc-react-say">${esc(reactionSentence(r, st))}</div>
            <div class="gc-step-row">
              <select class="text_pole" data-rv="react" data-uid="${r.uid}" data-f="actor" aria-label="Who reacts">${options(who, r.actor)}</select>
              <select class="text_pole" data-rv="react" data-uid="${r.uid}" data-f="trigger" aria-label="Trigger">${options(TRIGGER_IDS.map(t => ({ value: t, label: t.replace('if_', 'if ').replace('_', ' ') })), r.trigger)}</select>
              ${r.trigger === 'if_hp_below' ? `<input class="text_pole gc-yd" type="number" step="1" data-rv="react" data-uid="${r.uid}" data-f="value" value="${r.value ?? ''}" aria-label="HP threshold">` : ''}
              <span class="gc-muted">→</span>
              <select class="text_pole" data-rv="react" data-uid="${r.uid}" data-f="action" aria-label="Response">${options(acts.includes(r.action) ? acts : [...acts, r.action], r.action)}</select>
              <input class="text_pole" type="text" data-rv="react" data-uid="${r.uid}" data-f="arg" value="${esc(r.arg || '')}" placeholder="detail (shield, spear…)" aria-label="Detail">
              ${button('toggle', r.off ? 'Restore' : 'Remove', { cls: 'gc-btn-small', attrs: `data-kind="react" data-uid="${r.uid}"` })}
            </div>
            ${r.raw ? `<div class="gc-raw-line">“${esc(r.raw)}”</div>` : ''}
            ${r.off && !r.ownSide ? '' : flags(r.flags, 'react', r.uid)}
          </div>`;
    };

    return `
      <h3>${enemyNext ? (llm.some(c => c.side === 'player') ? 'LLM plan for enemies and allies' : 'LLM plan for the enemy turn') : 'LLM reactions for your turn'} · check it</h3>
      ${ui.error ? `<div class="gc-flag gc-flag-error">${icon('triangle-exclamation')} ${esc(ui.error)}. Paste a reply below, or ask again.</div>` : ''}
      <label class="gc-block">Narration
        <textarea class="text_pole" rows="3" data-rv="narr">${esc(rv.narration || '')}</textarea>
      </label>
      ${enemyNext ? `
        <div class="gc-sub">Plan <span class="gc-muted">· runs top to bottom</span></div>
        ${rv.steps.map(stepRow).join('') || '<div class="gc-muted">No steps. The enemy side will do nothing.</div>'}
        ${button('add-step', `${icon('plus')} Add step`, { cls: 'gc-btn-small' })}`
        : (rv.steps.length ? `<div class="gc-flag gc-flag-warn">${icon('circle-info')} The reply had ${rv.steps.length} plan step(s), but it's your turn next, so they're ignored.</div>` : '')}
      <div class="gc-sub">Reactions</div>
      <div class="gc-muted gc-small">Standing orders for the LLM's combatants (${esc(llm.map(c => c.id).join(', ') || 'none')}) during ${enemyNext ? 'the turn after this one' : 'your coming turn'}. The engine fires them by itself, without asking the LLM again: for example "when attacked, blocks with shield" or "when an opponent backs away, attacks". Your own characters never get reactions: when they're attacked, you pick the defense.</div>
      ${rv.reactions.map(reactRow).join('') || '<div class="gc-muted">No reactions. The LLM\'s combatants will use their best defense when attacked.</div>'}
      ${button('add-react', `${icon('plus')} Add reaction`, { cls: 'gc-btn-small' })}
      ${rv.unparsed?.length ? `<div class="gc-flag gc-flag-warn">${icon('circle-info')} Lines not understood: ${rv.unparsed.map(l => `“${esc(l)}”`).join(', ')}</div>` : ''}
      <details class="gc-details"${ui.error || ui.manual ? ' open' : ''}>
        <summary>Raw reply (edit or paste, then re-read)</summary>
        <textarea class="text_pole" rows="6" data-rv="raw">${esc(rv.raw || '')}</textarea>
        ${button('reparse', `${icon('rotate')} Re-read reply`, { cls: 'gc-btn-small' })}
      </details>
      <div class="gc-row-end">
        <span class="gc-muted gc-small gc-grow">${rv.blocking ? 'Fix or remove the flagged items first.' : 'Every item was checked against the sheets.'}</span>
        ${button('ask', `${icon('rotate-right')} Ask again`)}
        ${button('apply', enemyNext ? `${icon('play')} Run plan` : `${icon('play')} Start your turn`, { cls: 'gc-primary', disabled: rv.blocking })}
      </div>`;
}

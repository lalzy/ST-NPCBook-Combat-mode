import { esc } from '../../core/text.js';
import { BUILTIN_ACTIONS } from '../../core/constants.js';
import { options, button, icon } from '../html.js';
import { reactionText } from '../../engine/turns.js';
import { opponents, allies, nearestOpponent } from '../../engine/geometry.js';
import { isStunned, conditions, conditionText } from '../../engine/effects.js';

/** Fill in sensible defaults for the action form. */
export function normalizeForm(st, form) {
    const mine = st.combatants.filter(c => c.controller === 'user' && c.status === 'ok');
    const f = { action: 'attack', weapon: '', yards: '', mod: 0, ...form };
    if (!mine.some(c => c.id === f.actor)) f.actor = (mine.find(c => !c.acted) || mine[0])?.id || '';
    const actor = mine.find(c => c.id === f.actor);
    const opp = actor ? opponents(st, actor) : [];
    const mates = actor ? [actor, ...allies(st, actor), ...st.combatants.filter(c => c.side === actor.side && c.status === 'down')] : [];
    if (!opp.some(o => o.id === f.target) && !mates.some(o => o.id === f.target)) f.target = actor ? nearestOpponent(st, actor)?.id || '' : '';
    if (actor && f.weapon && !actor.weapons.some(w => w.name === f.weapon)) f.weapon = '';
    return f;
}

export function playerView(st, form) {
    const mine = st.combatants.filter(c => c.controller === 'user' && c.status === 'ok');
    if (!mine.length) return '<p class="gc-muted">None of your combatants can act. Press Next turn.</p>';
    const f = normalizeForm(st, form);
    const actor = mine.find(c => c.id === f.actor);
    const actions = [...Object.keys(BUILTIN_ACTIONS), ...st.rules.actions.map(a => a.id).filter(id => !BUILTIN_ACTIONS[id])];
    const targets = [
        ...opponents(st, actor).map(o => ({ value: o.id, label: `${o.id} (${Math.abs(o.pos - actor.pos)} yd)` })),
        { value: actor.id, label: `${actor.id} (self)` },
        ...st.combatants.filter(c => c.side === actor.side && c.id !== actor.id && ['ok', 'down'].includes(c.status))
            .map(o => ({ value: o.id, label: `ally: ${o.id}${o.status === 'down' ? ' (down)' : ''} (${Math.abs(o.pos - actor.pos)} yd)` })),
    ];
    const weapons = [{ value: '', label: '(best in reach)' }, ...actor.weapons.map(w => ({
        value: w.name,
        label: w.ability ? `✦ ${w.name} (${w.ability}) · ${w.skill}${w.cost ? ` · ${w.cost} FP` : ''}` : `${w.name} · ${w.skill}`,
    }))];

    return `
      <h3>Your turn ${mine.length > 1 ? '' : `· ${esc(actor.id)}`}</h3>
      <div class="gc-form">
        ${mine.length > 1 ? `<label>Who<select class="text_pole" data-form="actor">${options(mine.map(c => ({ value: c.id, label: `${c.id}${c.acted ? ' (acted)' : ''}` })), f.actor)}</select></label>` : ''}
        <label>Action<select class="text_pole" data-form="action">${options(actions, f.action)}</select></label>
        <label>Target<select class="text_pole" data-form="target">${options(targets, f.target)}</select></label>
        <label>Weapon / ability<select class="text_pole" data-form="weapon">${options(weapons, f.weapon)}</select></label>
        <label>Yards<input class="text_pole" type="number" min="0" step="1" data-form="yards" value="${esc(f.yards)}" placeholder="Move ${actor.move}"></label>
        <label>Mod<input class="text_pole" type="number" step="1" data-form="mod" value="${esc(f.mod)}"></label>
        ${button('do', `${icon('bolt')} Do it`, { cls: 'gc-primary' })}
      </div>
      ${isStunned(actor) ? `<p class="gc-warn-text gc-small">${esc(actor.id)} is stunned and can't act this turn (${esc(conditions(actor).map(conditionText).join(', '))}).</p>` : ''}
      ${actor.acted ? `<p class="gc-muted gc-small">${esc(actor.id)} already acted this turn. The engine won't stop you, so it's your call.</p>` : ''}
      ${reactionsBox(st)}`;
}

function reactionsBox(st) {
    if (!st.reactions.length) return '<p class="gc-muted gc-small">No enemy reactions planned. Attacked foes use their best defense.</p>';
    return `
      <div class="gc-reactions">
        <b>Enemy reactions, pre-planned by the LLM</b>
        ${st.reactions.map((r, i) => `
          <div class="gc-reaction${r.fired ? ' gc-off' : ''}">
            <code>${esc(reactionText(r))}</code>${r.fired ? ' <span class="gc-muted">(used)</span>' : ''}
            <button type="button" class="gc-icon-btn" data-act="rm-reaction" data-i="${i}" aria-label="Remove reaction">${icon('xmark')}</button>
          </div>`).join('')}
      </div>`;
}

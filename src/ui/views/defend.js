import { esc } from '../../core/text.js';
import { button } from '../html.js';
import { condMod } from '../../engine/effects.js';
import { retreatBonus } from '../../engine/resolve.js';
import { chanceOf } from '../../engine/system.js';

export function defendView(st, ui) {
    const p = st.pending;
    const t = st.combatants.find(c => c.id === p.target);
    const a = st.combatants.find(c => c.id === p.attacker);
    const rb = retreatBonus(st);
    const retreat = rb ? `
      <label class="gc-check"><input type="checkbox" data-def="retreat"${ui.def.retreat ? ' checked' : ''}> Retreat (+${rb})</label>` : '';
    return `
      <h3 class="gc-warn-text">${esc(a?.id)} hits ${esc(t?.id)} with ${esc(p.weapon.name)}. Defend!</h3>
      <p class="gc-muted gc-small">The plan is paused here. The steps after this one run whatever the result.</p>
      <div class="gc-defs">
        ${t.defenses.map(d => button('defend', `<b>${esc(d.name)}</b><span>${d.value + condMod(t, 'defense')} · ${Math.round(chanceOf(st, d.value + condMod(t, 'defense')) * 100)}%</span>`, { cls: 'gc-def', attrs: `data-name="${esc(d.name)}"` })).join('')}
        ${button('defend', '<b>No defense</b><span>take it</span>', { cls: 'gc-def', attrs: 'data-name=""' })}
      </div>
      <div class="gc-form">
        <label>Mod<input class="text_pole" type="number" step="1" data-def="mod" value="${esc(ui.def.mod || 0)}"></label>
        ${retreat}
      </div>`;
}

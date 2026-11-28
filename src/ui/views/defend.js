import { esc } from '../../core/text.js';
import { button } from '../html.js';
import { retreatText, defenseMod, phaseDefenses } from '../../engine/resolve.js';
import { byId } from '../../engine/state.js';
import { chanceOf, packOf } from '../../engine/system.js';
import { usableDefenses, againMod } from '../../engine/lookup.js';

export function defendView(st, ui) {
    const p = st.pending;
    const t = st.combatants.find(c => c.id === p.target);
    const a = st.combatants.find(c => c.id === p.attacker);
    const rb = retreatText(st);
    const retreat = rb ? `
      <label class="gc-check"><input type="checkbox" data-def="retreat"${ui.def.retreat ? ' checked' : ''}> Retreat (${esc(rb)})</label>` : '';
    return `
      <h3 class="gc-warn-text">${esc(a?.id)} hits ${esc(t?.id)} with ${esc(p.weapon.name)}. Defend!</h3>
      <p class="gc-muted gc-small">The plan is paused here. The steps after this one run whatever the result.</p>
      <div class="gc-defs">
        ${phaseDefenses(t, byId(st, p.attacker), usableDefenses(st, t, p.weapon)).map(d => { const v = d.value + defenseMod(st, t, d) + (againMod(packOf(st), t, d) || 0); return button('defend', `<b>${esc(d.name)}</b><span>${v} · ${Math.round(chanceOf(st, v, p.roll && packOf(st).test === 'over' ? p.roll.total + (packOf(st).defense.ties === 'attacker' ? 1 : 0) : undefined) * 100)}%</span>`, { cls: 'gc-def', attrs: `data-name="${esc(d.name)}"` }); }).join('')}
        ${button('defend', '<b>No defense</b><span>take it</span>', { cls: 'gc-def', attrs: 'data-name=""' })}
      </div>
      <div class="gc-form">
        <label>Mod<input class="text_pole" type="number" step="1" data-def="mod" value="${esc(ui.def.mod || 0)}"></label>
        ${retreat}
      </div>`;
}

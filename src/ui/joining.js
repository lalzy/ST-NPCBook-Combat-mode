/**
 * Combatants joining a running fight: where summoned characters come from (hooks.summon), and the fight screen's
 * "Add combatant" dialog.
 */
import { ctx } from '../core/context.js';
import { norm, esc } from '../core/text.js';
import { getCharacters } from '../bridge/rolldice.js';
import { bestiary } from '../bestiary/store.js';
import { options } from './html.js';

const bare = (s) => norm(String(s || '').replace(/ \(you\)$/, ''));

/** Every card that can be brought in: the Bestiary and the NPC libraries ({ id, name }). */
function cards() {
    const api = window.NPCBook;
    const all = { ...(api?.getAllTemplates?.() || {}), ...bestiary() };
    return Object.values(all).filter(t => t?.id && String(t.name || '').trim());
}

/**
 * The Roll Dice character for a name: a character already in the scene, else a Bestiary / library card of that name,
 * put into the scene by NPC Book (so the sheet gives Roll Dice its character). null when there is none.
 */
export function characterNamed(name) {
    const n = bare(name);
    if (!n) return null;
    const find = () => { try { return getCharacters().find(ch => bare(ch.name) === n) || null; } catch { return null; } };
    const ch = find();
    if (ch) return ch;
    const card = cards().find(t => bare(t.name) === n || norm(t.id) === n);
    if (!card || typeof window.NPCBook?.addToScene !== 'function') return null;
    window.NPCBook.addToScene(card.id);
    return find();
}

/**
 * "Add combatant": pick a character (the scene, the Bestiary, the NPC library), a side and how many.
 * Returns { ch, side, count, controller } or null (cancelled / nothing picked).
 */
export async function pickJoiner(st) {
    const c = ctx();
    let scene = [];
    try { scene = getCharacters(); } catch { /* Roll Dice missing: only cards */ }
    const names = [...new Set([...scene.map(ch => String(ch.name || '').replace(/ \(you\)$/, '')), ...cards().map(t => String(t.name))].filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (!names.length) { toastr.warning('No characters to add: put one in the scene or the Bestiary first.', 'Combat Mode'); return null; }
    const html = `
      <div class="gc-setup">
        <h3>Add a combatant</h3>
        <label class="gc-block">Who <select id="gc_join_who" class="text_pole">${options(names, names[0])}</select></label>
        <label class="gc-block">Side <select id="gc_join_side" class="text_pole">${options([{ value: 'enemy', label: 'Enemy (the LLM plans for it)' }, { value: 'ally', label: 'Ally (the LLM plans for it)' }, { value: 'party', label: 'Your party (you act for it)' }], 'enemy')}</select></label>
        <label class="gc-block">How many <input id="gc_join_n" class="text_pole" type="number" min="1" max="20" step="1" value="1"></label>
        <p class="gc-muted gc-small">It joins now and acts after the current turn order${st.init ? ' (at the end of the order)' : ''}.</p>
      </div>`;
    const popup = new c.Popup(html, c.POPUP_TYPE.CONFIRM, '', { okButton: 'Add', cancelButton: 'Cancel' });
    let pick = null;
    const showing = popup.show();
    const dlg = popup.dlg;
    const read = () => {
        pick = {
            name: dlg.querySelector('#gc_join_who')?.value || '',
            side: dlg.querySelector('#gc_join_side')?.value || 'enemy',
            count: Math.max(1, Math.min(20, Math.floor(Number(dlg.querySelector('#gc_join_n')?.value)) || 1)),
        };
    };
    dlg.addEventListener('change', read);
    dlg.addEventListener('input', read);
    read();
    const result = await showing;
    if (result !== c.POPUP_RESULT.AFFIRMATIVE || !pick?.name) return null;
    const ch = characterNamed(pick.name);
    if (!ch) { toastr.warning(`${esc(pick.name)}: no character sheet found for it.`, 'Combat Mode'); return null; }
    return {
        ch, count: pick.count,
        side: pick.side === 'enemy' ? 'enemy' : 'player',
        controller: pick.side === 'party' ? 'user' : 'llm',
        role: pick.side,
    };
}

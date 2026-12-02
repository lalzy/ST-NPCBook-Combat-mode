// Setup, step 2: the reaction tables of every combatant the LLM plays, one card each (allies green, enemies red),
// loaded from the chat's copy of each character (NPC Book). Missing tables stand out; each card can add rows or have
// the LLM generate them, and "Generate for all missing" asks for every empty one in one call. Runs once per fight.
import { ctx } from '../core/context.js';
import { esc } from '../core/text.js';
import { icon } from './html.js';
import { REACTIONS_ID, emptyTable, normalizeTable, liveRows, actionChoices, reactionsFor } from '../reactions/table.js';
import { mountTableEditor } from '../reactions/editor.js';
import { generateTables } from '../reactions/generate.js';

const clone = (o) => JSON.parse(JSON.stringify(o));

/** One card per character the LLM plays (copies of one character, e.g. bandit#1 and bandit#2, share it). */
export function reactionGroups(combatants, getTable = () => null, getCard = () => null) {
    const groups = [];
    for (const x of combatants.filter(c => c.controller === 'llm')) {
        const key = x.npcId || x.id;
        let g = groups.find(y => y.key === key);
        if (!g) {
            const card = x.npcId ? getCard(x.npcId) : null;
            const saved = x.npcId ? getTable(x.npcId) : null;
            g = {
                key, npcId: x.npcId || '', name: card?.name || x.name, side: x.side, members: [], card,
                table: normalizeTable(saved ? clone(saved) : emptyTable()), keep: !!card,
                weapons: x.weapons.filter(w => !w.ability).map(w => w.name),
                abilities: x.weapons.filter(w => w.ability).map(w => w.name),
                defenses: (x.defenses || []).map(d => d.name),
            };
            groups.push(g);
        }
        g.members.push(x.id);
    }
    return groups;
}

/** st.reactions for the fight: every LLM combatant's rows from its card. */
export const fightReactions = (groups) => groups.flatMap(g => g.members.flatMap(id => reactionsFor(g.table, id)));

const missing = (g) => !liveRows(g.table).length;

function cardHtml(g, i) {
    const n = liveRows(g.table).length;
    const ally = g.side === 'player';
    return `
      <div class="gc-rs-card${n ? '' : ' gc-rs-missing'}" data-g="${i}">
        <div class="gc-rs-head">
          <div class="gc-rs-ava">${esc((g.name || '?').slice(0, 1).toUpperCase())}</div>
          <div class="gc-grow"><b>${esc(g.name)}</b> <span class="gc-rs-tag">${ally ? 'ally' : 'enemy'}</span>
            <div class="gc-rs-src">${g.card ? `${icon('users-viewfinder')} this chat's ${esc(g.npcId)}` : `${icon('circle-info')} not in NPC Book: this fight only`}${g.members.length > 1 ? ` · ${esc(g.members.join(', '))} share it` : ''}</div></div>
          ${g.busy ? `<span class="gc-rs-busy">${icon('spinner fa-spin')} generating…</span>` : `<span class="gc-rs-count${n ? '' : ' gc-rs-none'}">${n ? `${n} reaction${n === 1 ? '' : 's'}` : 'none'}</span>`}
        </div>
        <div class="gc-rs-table" data-host="${i}"></div>
        ${g.card ? `<label class="gc-rs-keep"><input type="checkbox" data-keep="${i}"${g.keep ? ' checked' : ''}> keep changes for ${esc(g.name)} in this chat</label>` : ''}
      </div>`;
}

/**
 * Show the step. Resolves to { reactions } (Start the fight), 'back' (Back to the setup) or null (closed).
 * combatants: the fight's (built), rules and pack: the fight's.
 */
export async function reactionsStep(combatants, rules, pack) {
    const c = ctx();
    const api = window.NPCBook;
    const groups = reactionGroups(combatants, (id) => api?.getExtData?.(id, REACTIONS_ID) ?? null, (id) => api?.getInstance?.(id) ?? null);
    const choices = actionChoices(rules, pack);
    const voc = { rules, pack, choices };
    let result = null;

    const box = document.createElement('div');
    box.className = 'gc-rs';
    const popup = new c.Popup(box, c.POPUP_TYPE.TEXT, '', { wide: true, large: true, allowVerticalScrolling: true, okButton: false, cancelButton: false });

    const barHtml = () => {
        const miss = groups.filter(missing).length;
        return `
          <button type="button" class="menu_button gc-rs-master" data-rs="gen-missing"${miss && !groups.some(g => g.busy) ? '' : ' disabled'}>${icon('wand-magic-sparkles')} Generate for all missing</button>
          <button type="button" class="menu_button" data-rs="gen-all"${groups.length && !groups.some(g => g.busy) ? '' : ' disabled'} title="Ask the LLM to rewrite every table, also ones that are set">${icon('rotate-right')} Regenerate all</button>
          <span class="gc-grow"></span>
          <span class="gc-pill">${groups.length} character${groups.length === 1 ? '' : 's'}</span>
          <span class="gc-pill">${groups.length - miss} ready</span>
          ${miss ? `<span class="gc-pill gc-rs-warn">${icon('triangle-exclamation')} ${miss} missing</span>` : ''}`;
    };
    const footHtml = () => {
        const miss = groups.filter(missing).length;
        return `
          <span class="gc-muted gc-small gc-grow">${miss ? `${icon('triangle-exclamation')} ${miss} character${miss === 1 ? ' has' : 's have'} no reactions: ${miss === 1 ? 'it' : 'they'} only use${miss === 1 ? 's' : ''} the best defense when attacked. You can start anyway.` : `${icon('check')} Every character has reactions.`}</span>
          <button type="button" class="menu_button" data-rs="back">${icon('arrow-left')} Back</button>
          <button type="button" class="menu_button gc-su-start" data-rs="start">${icon('play')} Start the fight</button>`;
    };
    const refreshBars = () => {
        box.querySelector('.gc-rs-bar').innerHTML = barHtml();
        box.querySelector('.gc-rs-foot').innerHTML = footHtml();
        groups.forEach((g, i) => {
            const el = box.querySelector(`[data-g="${i}"]`);
            if (!el) return;
            const n = liveRows(g.table).length;
            el.classList.toggle('gc-rs-missing', !n);
            const cnt = el.querySelector('.gc-rs-count');
            if (cnt) { cnt.textContent = n ? `${n} reaction${n === 1 ? '' : 's'}` : 'none'; cnt.classList.toggle('gc-rs-none', !n); }
        });
    };
    const charOf = (g) => ({ key: g.key, name: g.name, description: g.card?.description || '', details: g.card?.details || '', weapons: g.weapons, abilities: g.abilities, defenses: g.defenses });
    const mount = () => {
        groups.forEach((g, i) => {
            const host = box.querySelector(`[data-host="${i}"]`);
            if (!host || g.busy) return;
            mountTableEditor(host, g.table, {
                choices,
                names: [...g.weapons, ...g.abilities, ...g.defenses],
                onChange: refreshBars,
                generate: async () => (await generateTables([charOf(g)], voc))[g.key] || null,
                push: g.card ? (table) => !!api?.pushExtToTemplate?.(g.npcId, REACTIONS_ID, table) : null,
            });
        });
    };
    const lane = (side, label, ic) => {
        const list = groups.map((g, i) => [g, i]).filter(([g]) => (side === 'player') === (g.side === 'player'));
        return `
          <div class="gc-rs-lane gc-rs-${side === 'player' ? 'ally' : 'enemy'}">
            <div class="gc-rs-lanehead">${icon(ic)} ${label}</div>
            ${list.map(([g, i]) => cardHtml(g, i)).join('') || '<div class="gc-muted gc-small">None in this fight.</div>'}
          </div>`;
    };
    const draw = () => {
        box.innerHTML = `
          <h3>Reactions · check them before the fight</h3>
          <div class="gc-muted gc-small">Standing orders for every combatant the LLM plays. They come from each character's reaction table and stay the same the whole fight: the engine fires them by itself. Your own characters never get reactions: when they're attacked, you pick the defense.</div>
          <div class="gc-rs-bar"></div>
          <div class="gc-rs-lanes">
            ${lane('player', 'Allies <small class="gc-muted">· played by the LLM</small>', 'shield-heart')}
            ${lane('enemy', 'Enemies', 'skull')}
          </div>
          <div class="gc-rs-foot"></div>`;
        refreshBars();
        mount();
    };
    const generate = async (list) => {
        if (!list.length) return;
        list.forEach(g => { g.busy = true; });
        draw();
        try {
            const got = await generateTables(list.map(charOf), voc);
            const none = [];
            for (const g of list) { if (got[g.key]) g.table = normalizeTable(got[g.key]); else none.push(g.name); }
            if (none.length) toastr.warning(`The LLM's reply had no table for ${none.join(', ')}.`, 'Combat Mode');
        } catch (e) {
            toastr.error(e?.message || String(e), 'Combat Mode');
        }
        list.forEach(g => { g.busy = false; });
        draw();
    };
    box.addEventListener('click', (e) => {
        const b = e.target.closest?.('[data-rs]');
        if (!b || b.disabled) return;
        const act = b.dataset.rs;
        if (act === 'gen-missing') return generate(groups.filter(missing));
        if (act === 'gen-all') return generate(groups);
        if (act === 'back') { result = 'back'; return popup.complete(c.POPUP_RESULT.AFFIRMATIVE); }
        if (act === 'start') {
            if (groups.some(g => g.busy)) return;
            for (const g of groups) if (g.card && g.keep) api?.setExtData?.(g.npcId, REACTIONS_ID, g.table);
            result = { reactions: fightReactions(groups) };
            return popup.complete(c.POPUP_RESULT.AFFIRMATIVE);
        }
    });
    box.addEventListener('change', (e) => {
        const k = e.target?.dataset?.keep;
        if (k !== undefined) groups[Number(k)].keep = e.target.checked;
    });
    draw();
    await popup.show();
    return result;
}

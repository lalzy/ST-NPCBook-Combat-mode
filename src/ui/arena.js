/**
 * Combat mode screen. Owns the open combat, renders it, and turns clicks into engine calls.
 * The main chat is locked while this is open; state is saved to the chat's metadata after every change.
 */
import { MODULE } from '../core/constants.js';
import { ctx } from '../core/context.js';
import { settings } from '../core/settings.js';
import { snapshot, undo } from '../engine/state.js';
import { playerAction, defend, runPlan, startPlayerTurn, endTurn, setReview, editCombatant, addManualCondition, removeManualCondition } from '../engine/turns.js';
import { validateReview } from '../engine/validate.js';
import { parseReply } from '../llm/parse.js';
import { buildPrompt, DEFAULT_SYSTEM_PROMPT } from '../llm/prompt.js';
import { askLlm } from '../llm/call.js';
import { insertIntoInput } from '../bridge/rolldice.js';
import { buildSummary } from './summary.js';
import { normalizeForm } from './views/player.js';
import { headerView } from './views/header.js';
import { transcriptView } from './views/transcript.js';
import { rosterView } from './views/roster.js';
import { turnPanelView } from './views/turnPanel.js';
import { esc } from '../core/text.js';
import { debugOn, newDebugEntry, connectionInfo, clearDebug, debugEntries, lastDebugEntry, entryText } from '../core/debug.js';

let st = null;
let root = null;
let ui = freshUi();

function freshUi() {
    return { editTr: null, manual: false, error: '', form: {}, def: { mod: 0, retreat: false }, dbgOpen: {} };
}

export const isOpen = () => !!root;

export function openArena(state) {
    if (root) closeArena({ save: false });
    st = state;
    ui = freshUi();
    root = document.createElement('div');
    root.id = 'gc_overlay';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Combat mode');
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('toggle', onToggle, true); // debug sections stay open across redraws
    document.addEventListener('gc-debug-changed', render); // Debug switched in settings while the screen is open
    document.body.appendChild(root);
    lockChat(true);
    persist();
    render();
    if (st.phase === 'thinking') ask();
}

/** Close the screen. save=false leaves chat metadata untouched (used when the chat itself changes). */
export function closeArena({ save = true } = {}) {
    if (save) persist();
    root?.remove();
    root = null;
    st = null;
    lockChat(false);
}

function lockChat(on) {
    document.body.classList.toggle('gc-combat-active', on);
    for (const id of ['send_textarea', 'send_but']) {
        const el = document.getElementById(id);
        if (el && 'disabled' in el) el.disabled = on;
    }
}

function persist() {
    if (!st) return;
    const c = ctx();
    if (!c.chatMetadata) return;
    c.chatMetadata[MODULE] = st;
    (c.saveMetadataDebounced || c.saveMetadata)?.call(c);
}

function render() {
    if (!root || !st) return;
    const scrollers = [...root.querySelectorAll('.gc-transcript, .gc-turn')].map(el => el.scrollTop);
    root.innerHTML = `
      <div class="gc-shell">
        ${headerView(st)}
        <div class="gc-main">
          ${transcriptView(st, ui)}
          <div class="gc-right">
            ${rosterView(st)}
            ${turnPanelView(st, ui)}
          </div>
        </div>
      </div>`;
    [...root.querySelectorAll('.gc-transcript, .gc-turn')].forEach((el, i) => { if (scrollers[i] !== undefined) el.scrollTop = scrollers[i]; });
}

/** Apply an engine change with an undo point, then save and redraw. */
function change(fn, { undoable = true } = {}) {
    if (!st) return;
    if (undoable) snapshot(st);
    fn(st);
    persist();
    render();
}

// ── LLM ────────────────────────────────────────────────────────────────

async function ask() {
    const mine = st;
    ui.error = '';
    ui.manual = false;
    mine.phase = 'thinking';
    render();
    let raw = '', error = '', dbg = null;
    try {
        const s = settings();
        const prompt = buildPrompt(mine);
        const systemPrompt = s.systemPrompt?.trim() || DEFAULT_SYSTEM_PROMPT;
        if (debugOn()) {
            let connection = {};
            try { connection = connectionInfo(); } catch (e) { connection = { error: e?.message || String(e) }; }
            dbg = newDebugEntry({
                purpose: mine.next === 'enemy' ? `round ${mine.round}: narration + enemy PLAN + REACTIONS` : `round ${mine.round}: narration + REACTIONS for the player's turn`,
                systemPromptSource: s.systemPrompt?.trim() ? 'custom (settings)' : 'built-in',
                systemPrompt, prompt, connection, pending: true,
            });
            render();
        }
        raw = await askLlm(prompt, systemPrompt, dbg);
    } catch (e) {
        error = e?.message || String(e);
        console.warn('[Combat Mode] LLM call failed', e);
    }
    if (dbg) {
        dbg.pending = false;
        if (debugOn()) console.log('[Combat Mode] debug: LLM call', dbg);
    }
    if (st !== mine || mine.phase !== 'thinking') return; // closed, undone or answered by hand meanwhile
    ui.error = error;
    applyRaw(raw);
}

function applyRaw(raw) {
    const rv = raw ? parseReply(raw, st) : { narration: '', steps: [], reactions: [], unparsed: [], raw: '', next: st.next };
    validateReview(st, rv);
    setReview(st, rv);
    persist();
    render();
}

const emptyReview = () => ({ narration: '', steps: [], reactions: [], unparsed: [], raw: '', next: st.next, blocking: false });

// ── events ─────────────────────────────────────────────────────────────

function findItem(kind, uid) {
    const list = kind === 'step' ? st.review.steps : st.review.reactions;
    return { list, i: list.findIndex(x => x.uid === uid) };
}

function revalidate() {
    validateReview(st, st.review);
    persist();
    render();
}

async function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn || !root.contains(btn) || btn.disabled) return;
    const d = btn.dataset;
    switch (d.act) {
        case 'undo': {
            const prev = undo(st);
            if (prev !== st) { st = prev; persist(); render(); }
            return;
        }
        case 'end': return endCombat();
        case 'next':
            change(s => endTurn(s));
            if (st.phase === 'thinking') ask();
            return;
        case 'manual':
            setReview(st, emptyReview());
            ui.manual = true;
            persist(); render();
            return;
        case 'ask': return ask();
        case 'dbg-copy': return copyDebug();
        case 'dbg-download': return downloadDebug();
        case 'dbg-clear': clearDebug(); return render();
        case 'reparse': {
            const raw = root.querySelector('[data-rv="raw"]')?.value || '';
            ui.error = '';
            applyRaw(raw);
            return;
        }
        case 'apply':
            if (st.review.blocking) return;
            change(s => (s.review.next === 'enemy' ? runPlan(s) : startPlayerTurn(s)));
            ui.form = {};
            return;
        case 'fix': {
            const { list, i } = findItem(d.kind, d.uid);
            if (i >= 0) list[i][d.field] = d.value;
            return revalidate();
        }
        case 'toggle': {
            const { list, i } = findItem(d.kind, d.uid);
            if (i >= 0) list[i].off = !list[i].off;
            return revalidate();
        }
        case 'up': case 'down': {
            const { list, i } = findItem(d.kind, d.uid);
            const j = d.act === 'up' ? i - 1 : i + 1;
            if (i >= 0 && j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
            return revalidate();
        }
        case 'add-step': {
            const actor = st.combatants.find(c => c.controller === 'llm' && c.status === 'ok');
            st.review.steps.push({ uid: `s${Date.now()}`, actor: actor?.id || '', action: 'attack', target: null, weapon: null, yards: null, off: false, raw: '' });
            return revalidate();
        }
        case 'add-react': {
            const actor = st.combatants.find(c => c.controller === 'llm' && c.status === 'ok');
            st.review.reactions.push({ uid: `r${Date.now()}`, actor: actor?.id || '', trigger: 'if_attacked', value: null, action: 'dodge', arg: '', target: null, off: false, raw: '' });
            return revalidate();
        }
        case 'do': {
            const f = normalizeForm(st, ui.form);
            change(s => playerAction(s, { actor: f.actor, action: f.action, target: f.target || null, weapon: f.weapon || null, yards: Number(f.yards) || null, mod: Number(f.mod) || 0 }));
            return;
        }
        case 'defend':
            change(s => defend(s, d.name || null, { mod: ui.def.mod, retreat: ui.def.retreat }));
            ui.def = { mod: 0, retreat: false };
            return render();
        case 'rm-cond':
            change(s => removeManualCondition(s, d.id, d.i));
            return;
        case 'add-cond': {
            const val = (k) => root.querySelector(`[data-cond="${CSS.escape(d.id)}"][data-k="${k}"]`)?.value ?? '';
            const kind = val('kind') || 'debuff';
            const name = val('name').trim() || (kind === 'stun' ? 'stunned' : kind);
            change(s => addManualCondition(s, d.id, { name, kind, stat: val('stat') || 'all', mod: Number(val('mod')) || 0, turns: Number(val('turns')) || 1 }));
            return;
        }
        case 'rm-reaction':
            change(s => s.reactions.splice(Number(d.i), 1));
            return;
        case 'tr-edit': ui.editTr = Number(d.i); return render();
        case 'tr-cancel': ui.editTr = null; return render();
        case 'tr-save': {
            const text = root.querySelector(`[data-tr="${d.i}"]`)?.value ?? '';
            ui.editTr = null;
            change(s => { s.transcript[Number(d.i)].text = text; });
            return;
        }
        case 'tr-del':
            change(s => s.transcript.splice(Number(d.i), 1));
            return;
    }
}

function onToggle(e) {
    const key = e.target?.dataset?.dbg;
    if (key) ui.dbgOpen[key] = e.target.open;
}

async function copyDebug() {
    const text = entryText(lastDebugEntry());
    try {
        await navigator.clipboard.writeText(text);
        toastr.success?.('Debug info copied.', 'Combat Mode');
    } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); toastr.success?.('Debug info copied.', 'Combat Mode'); } catch { toastr.warning('Couldn\'t copy. Use Save instead.', 'Combat Mode'); }
        ta.remove();
    }
}

function downloadDebug() {
    const blob = new Blob([JSON.stringify(debugEntries(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `combat-mode-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function onChange(e) {
    const el = e.target;
    const d = el.dataset;
    const val = el.type === 'checkbox' ? el.checked : el.value;
    if (d.form) { ui.form = { ...normalizeForm(st, ui.form), [d.form]: val }; return render(); }
    if (d.def) { ui.def[d.def] = val; return; }
    if (d.roster) { change(s => editCombatant(s, d.roster, d.f, val)); return; }
    if (d.rv === 'narr') { st.review.narration = val; persist(); return; }
    if (d.rv === 'raw') { st.review.raw = val; persist(); return; }
    if (d.rv === 'step' || d.rv === 'react') {
        const { list, i } = findItem(d.rv, d.uid);
        if (i < 0) return;
        list[i][d.f] = ['yards', 'value'].includes(d.f) ? (val === '' ? null : Number(val)) : (val || null);
        if (d.f === 'actor' && d.rv === 'step') list[i].weapon = null;
        revalidate();
    }
}

// ── ending ─────────────────────────────────────────────────────────────

async function endCombat() {
    const c = ctx();
    const summary = buildSummary(st);
    const html = `
      <div class="gc-end">
        <h3>End combat</h3>
        <p>The main chat unlocks. Want to add a summary of the fight to your message box? You can edit it here first.</p>
        <textarea id="gc_summary" class="text_pole" rows="8">${esc(summary)}</textarea>
      </div>`;
    const popup = new c.Popup(html, c.POPUP_TYPE.CONFIRM, '', {
        okButton: 'End & add summary', cancelButton: 'Keep fighting',
        customButtons: [{ text: 'End without summary', result: 2 }],
    });
    const showing = popup.show();
    const text = () => popup.dlg.querySelector('#gc_summary')?.value || summary;
    let latest = summary;
    popup.dlg.querySelector('#gc_summary')?.addEventListener('input', () => { latest = text(); });
    const result = await showing;
    if (result !== c.POPUP_RESULT.AFFIRMATIVE && result !== 2) return;
    delete c.chatMetadata[MODULE];
    (c.saveMetadataDebounced || c.saveMetadata)?.call(c);
    closeArena({ save: false });
    if (result === c.POPUP_RESULT.AFFIRMATIVE) insertIntoInput(latest);
}

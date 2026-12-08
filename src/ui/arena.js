/**
 * Combat mode screen. Owns the open combat, renders it, and turns clicks into engine calls.
 * The main chat is locked while this is open; state is saved to the chat's metadata after every change.
 */
import { heldBack, chargesBack, spentBack } from './heldBack.js';
import { MODULE } from '../core/constants.js';
import { ctx, chatMeta } from '../core/context.js';
import { settings } from '../core/settings.js';
import { snapshot, undo } from '../engine/state.js';
import { playerAction, defend, choose, runPlan, startPlayerTurn, endTurn, setReview, editCombatant, addManualCondition, removeManualCondition, finishOff, rerunTurn, replanTurn, skipTurns, setSituation } from '../engine/turns.js';
import { activeSituations } from '../engine/abilityRules.js';
import { validateReview } from '../engine/validate.js';
import { parseReply } from '../llm/parse.js';
import { buildPrompt, DEFAULT_SYSTEM_PROMPT, FINALE_SYSTEM_PROMPT, buildFinalePrompt, parseFinale } from '../llm/prompt.js';
import { askLlm } from '../llm/call.js';
import { consentPrompt, parseConsent, CONSENT_SYSTEM_PROMPT } from './consent.js';
import { sendAsUser } from '../bridge/rolldice.js';
import { buildSummary } from './summary.js';
import { normalizeForm, stepFields, actionGate, dirTurn, weaponBlock, chargeList, formSpot, ANYWHERE } from './views/player.js';
import { proposeCheck, narrativeAction, applyJudgement, judgePrompt, parseJudgement, rollOptions, buildImprovised, attackIntent, fallbackIntent, intentOf } from '../engine/narrative.js';
import { attrName, attrRoll } from '../engine/effects.js';
import { packOf } from '../engine/system.js';
import { holdDeaths, dropDeaths } from './deaths.js';
import { headerView } from './views/header.js';
import { transcriptView } from './views/transcript.js';
import { rosterView } from './views/roster.js';
import { turnPanelView } from './views/turnPanel.js';
import { narrationCard } from './views/review.js';
import { choiceModal, choiceClick } from './views/choice.js';
import { desktopView, wantsDesktop, arrangeReview, DESK_SCROLLERS } from './views/desktop.js';
import { esc } from '../core/text.js';
import { hooks, emit } from '../engine/hooks.js';
import { drawPanels } from './panels.js';
import { REACTIONS_ID } from '../reactions/table.js';
import { addCombatant } from '../engine/scenario.js';
import { characterNamed, pickJoiner } from './joining.js';
import { debugOn, newDebugEntry, connectionInfo, clearDebug, debugEntries, lastDebugEntry, entryText, rollLog, rollStats, clearRolls } from '../core/debug.js';

let st = null;
let root = null;
let ui = freshUi();
let desk = false;      // desktop design on screen (window wider than tall); otherwise the phone design
let win = 'normal';    // desktop card: 'normal' | 'max' | 'min'

function freshUi() {
    return { editTr: null, unitOpen: {}, error: '', form: {}, def: { mod: 0, retreat: false }, dbgOpen: {}, check: null, judging: false, judgeError: '' };
}

export const isOpen = () => !!root;
/** Phone-width screen (the layout in style.css switches at the same width). */
const isPhone = () => window.matchMedia?.('(max-width: 600px)').matches === true;

export function openArena(state) {
    if (root) closeArena({ save: false });
    st = state;
    ui = freshUi();
    hooks.summon = characterNamed; // summons and countdowns bring characters in from the scene / Bestiary
    // transformations (a condition with a race): the character sheet gives the character in that race's form
    hooks.form = (c, race, opts = {}) => window.NPCBookSheet?.formCharacter?.(c.npcId, race, opts) ?? null;
    hooks.reactions = (c) => (c.npcId ? window.NPCBook?.getExtData?.(c.npcId, REACTIONS_ID) ?? null : null); // a joiner's own table
    root = document.createElement('div');
    root.id = 'gc_overlay';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Combat mode');
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('toggle', onToggle, true); // debug sections stay open across redraws
    document.addEventListener('gc-debug-changed', render); // Debug switched in settings while the screen is open
    // Phones: touches inside the combat screen are its own (SillyTavern's swipe gestures must not stop the scrolling)
    for (const ev of ['touchstart', 'touchmove', 'touchend']) root.addEventListener(ev, (e) => { if (isPhone() || desk) e.stopPropagation(); }, { passive: true });
    document.body.appendChild(root);
    win = 'normal';
    window.addEventListener('resize', onResize);
    lockChat(true);
    emit('open', st);
    persist();
    render();
    if (st.phase === 'thinking') ask();
}

// ── for other extensions (window.CombatMode.api) ──────────────────────

/** The open fight (null when the combat screen is closed). Live: change it only through act / edit. */
export const current = () => st;

/** True when Combat Mode is running (an open non-finished fight, or a non-finished fight saved in the current chat). */
export function isCombatActive() {
    if (st && st.phase !== 'over') return true;
    const saved = chatMeta?.()?.[MODULE];
    return Boolean(saved && Array.isArray(saved.combatants) && saved.phase !== 'over');
}

/** A player-controlled combatant acts (step: { actor, action, target, weapon, yards, to, mod, … }), as the turn form does. */
export function act(step) { change(s => playerAction(s, step)); }

/** Change a combatant's field by hand, as the roster does (field: hp, fp, pos, posture, …). */
export function edit(id, field, value) { change(s => editCombatant(s, id, field, value)); }

/** Redraw the screen (a panel's own state changed). */
export function refresh() { render(); }

/** Close the screen. save=false leaves chat metadata untouched (used when the chat itself changes). */
export function closeArena({ save = true } = {}) {
    if (save) persist();
    if (st) emit('close', st);
    root?.remove();
    root = null;
    window.removeEventListener('resize', onResize);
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
    if (!chatMeta()) return;
    chatMeta()[MODULE] = st;
    (c.saveMetadataDebounced || c.saveMetadata)?.call(c);
    emit('change', st);
}

/** Switch design when the window changes between wider-than-tall and taller-than-wide. */
function onResize() {
    if (root && st && wantsDesktop() !== desk) render();
}

/** Desktop design: a floating card (views/desktop.js). Each scroll box keeps its position. */
function renderDesktop() {
    const switched = !desk;
    desk = true;
    root.className = `gc-desk gc-win-${win}`;
    const keep = switched ? [] : [...root.querySelectorAll(DESK_SCROLLERS)].map(el => el.scrollTop);
    root.innerHTML = desktopView(st, ui, win) + choiceModal(st, ui);
    if (st.phase === 'review' && !st.pending) arrangeReview(root);
    if (st.pending?.type === 'consent' && st.pending.llm) queueMicrotask(runConsent);
    drawPanels(root.querySelector('.gc-dk-main'), st, { prepend: true });
    [...root.querySelectorAll(DESK_SCROLLERS)].forEach((el, i) => { if (keep[i] !== undefined) el.scrollTop = keep[i]; });
    if (switched) { const tr = root.querySelector('.gc-dk-main .gc-transcript'); if (tr) tr.scrollTop = tr.scrollHeight; }
    if (st.phase === 'over' && !st.finale) queueMicrotask(runFinale);
}

function render() {
    if (!root || !st) return;
    if (wantsDesktop()) return renderDesktop();
    desk = false;
    root.className = '';
    const scrollers = [...root.querySelectorAll('.gc-transcript, .gc-turn')].map(el => el.scrollTop);
    const split = st.phase === 'review' && !st.pending;
    root.innerHTML = `
      <div class="gc-shell">
        ${headerView(st)}
        <div class="gc-main">
          ${transcriptView(st, ui)}
          <div class="gc-right">
            ${split ? narrationCard(st, ui) : ''}
            ${rosterView(st, ui.unitOpen)}
            ${turnPanelView(st, ui, split)}
          </div>
        </div>
      </div>${choiceModal(st, ui)}`;
    drawPanels(root.querySelector('.gc-right'), st);
    if (st.pending?.type === 'consent' && st.pending.llm) queueMicrotask(runConsent);
    [...root.querySelectorAll('.gc-transcript, .gc-turn')].forEach((el, i) => { if (scrollers[i] !== undefined) el.scrollTop = scrollers[i]; });
    if (st.phase === 'over' && !st.finale) queueMicrotask(runFinale);
}

/**
 * The fight just ended: keep the final turn's results (ally actions, the deciding blow) in the transcript,
 * then one closing LLM call narrates that last exchange and recaps the fight for the summary.
 */
async function runFinale() {
    const mine = st;
    if (!mine || mine.phase !== 'over' || mine.finale) return;
    if (!mine.finaleTurn) {
        mine.finaleTurn = mine.turnLog.slice();
        if (mine.finaleTurn.length) mine.transcript.push({ who: 'engine', text: mine.finaleTurn.join('\n') });
    }
    mine.finale = { status: 'pending', narration: '', recap: '', error: '' };
    persist(); render();
    let dbg = null;
    try {
        const prompt = buildFinalePrompt(mine);
        if (debugOn()) {
            let connection = {};
            try { connection = connectionInfo(); } catch (e) { connection = { error: e?.message || String(e) }; }
            dbg = newDebugEntry({ purpose: 'closing narration (fight over)', systemPromptSource: 'built-in', systemPrompt: FINALE_SYSTEM_PROMPT, prompt, connection, pending: true });
        }
        const out = parseFinale(await askLlm(prompt, FINALE_SYSTEM_PROMPT, dbg));
        Object.assign(mine.finale, { status: 'done', ...out });
        if (out.narration) mine.transcript.push({ who: 'narrator', text: out.narration });
    } catch (e) {
        Object.assign(mine.finale, { status: 'error', error: e?.message || String(e) });
    } finally {
        if (dbg) dbg.pending = false;
    }
    if (st === mine) { persist(); render(); }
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

/** A consent question for a character the LLM plays: the LLM answers for it (ui/consent.js); an error is a refusal. */
let consentAsked = null;
async function runConsent() {
    const mine = st;
    const p = mine?.pending;
    if (!p || p.type !== 'consent' || !p.llm || consentAsked === p) return;
    consentAsked = p;
    let yes = false;
    try { yes = parseConsent(await askLlm(consentPrompt(mine, p), CONSENT_SYSTEM_PROMPT)); } catch (e) { console.warn('[Combat Mode] consent question failed: refused', e); }
    if (st !== mine || mine.pending !== p) return;
    change(s => choose(s, yes));
}

async function ask() {
    const mine = st;
    ui.error = '';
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
                purpose: mine.next === 'enemy' ? `round ${mine.round}: narration + enemy PLAN` : `round ${mine.round}: narration before the player's turn`,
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
    const rv = raw ? parseReply(raw, st) : { narration: '', steps: [], unparsed: [], raw: '', next: st.next };
    validateReview(st, rv);
    setReview(st, rv);
    persist();
    render();
}

const emptyReview = () => ({ narration: '', steps: [], unparsed: [], raw: '', next: st.next, blocking: false });

// ── events ─────────────────────────────────────────────────────────────

function findItem(kind, uid) {
    const list = st.review.steps;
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
        case 'join': { // "Add combatant": someone joins the running fight
            const j = await pickJoiner(st);
            if (j && st) change(s => { addCombatant(s, j.ch, { side: j.side, controller: j.controller, role: j.role, count: j.count }); s.lastResults = s.turnLog.slice(); });
            return;
        }
        case 'win-min': case 'win-max': case 'win-normal': // desktop card: minimize / maximize / restore
            win = d.act.slice(4);
            return render();
        case 'finish': {
            const by = st.combatants.find(c => c.controller === 'user' && c.status === 'ok')?.id || null;
            change(s => { finishOff(s, d.id, by); if (s.finaleTurn) s.transcript.push({ who: 'engine', text: s.turnLog.at(-1) }); });
            return;
        }
        case 'fin-again': {
            // drop the old closing narration from the transcript, then ask again
            const old = st.finale?.narration;
            if (old) { const i = st.transcript.map(t => t.text).lastIndexOf(old); if (i >= 0) st.transcript.splice(i, 1); }
            st.finale = null;
            return runFinale();
        }
        case 'next':
            change(s => endTurn(s));
            if (st.phase === 'thinking') ask();
            return;
        case 'rerun': {
            // the user's choice: the same enemy plan again with new rolls (Undo goes back to the first run)
            snapshot(st);
            const again = rerunTurn(st);
            if (again !== st) { st = again; persist(); render(); }
            return;
        }
        case 'replan': {
            snapshot(st);
            const again = replanTurn(st);
            if (again !== st) { st = again; persist(); render(); ask(); }
            return;
        }
        case 'skip': {
            const n = Number(root.querySelector('[data-form="skip"]')?.value) || 1;
            change(s => skipTurns(s, n));
            return;
        }
        case 'situation': {
            const on = !activeSituations(st).some(x => x.name === d.name);
            change(s => setSituation(s, d.name, on));
            return;
        }
        case 'manual':
            setReview(st, emptyReview());
            persist(); render();
            return;
        case 'ask': return ask();
        case 'dbg-copy': return copyDebug();
        case 'dbg-download': return downloadDebug();
        case 'dbg-clear': clearDebug(); return render();
        case 'dbg-clear-rolls': clearRolls(); return render();
        case 'dbg-copy-rolls': return copyText(JSON.stringify({ stats: rollStats(), rolls: rollLog() }, null, 2));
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
        case 'nar-check': {
            const f = normalizeForm(st, ui.form);
            const text = root.querySelector('[data-form="text"]')?.value ?? f.text ?? '';
            ui.form = { ...f, text };
            ui.check = proposeCheck(st, f.actor, f.target || null, text);
            ui.judgeError = '';
            return render();
        }
        case 'nar-cancel': ui.check = null; ui.judgeError = ''; return render();
        case 'nar-judge': return judgeCheck();
        case 'nar-roll': {
            const ck = ui.check;
            if (!ck || ck.blocked) return;
            change(s => narrativeAction(s, ck));
            ui.check = null;
            ui.form = { ...ui.form, text: '' };
            return render();
        }
        case 'do': {
            const f = normalizeForm(st, ui.form);
            const actor = st.combatants.find(c => c.id === f.actor);
            // held to the rules' action resources, unless "override resource" is ticked for this turn
            const g = actor ? actionGate(st, actor, f) : null;
            if (!g || !g.ok || weaponBlock(st, actor, f)) return render();
            ui.form = { ...ui.form, posture: '' };
            // only what this action's form shows goes into the step (rules.actionForms: a move has no weapon unless added)
            const show = stepFields(st, f);
            const has = (x) => show.has(x);
            const charges = has('target') ? chargeList(st, actor, f) : [];
            change(s => playerAction(s, { actor: f.actor, action: f.action, target: has('target') && f.target !== ANYWHERE ? f.target || null : null, ...(charges.length ? { targets: charges } : {}), ...(has('target') && formSpot(st, st.combatants.find(c => c.id === f.actor), f) !== null ? { spot: formSpot(st, st.combatants.find(c => c.id === f.actor), f) } : {}), weapon: has('weapon') ? f.weapon || null : null, ...(has('weapon') && f.ammo ? { ammo: f.ammo } : {}), yards: has('yards') ? Number(f.yards) || null : null, mod: has('mod') ? Number(f.mod) || 0 : 0, location: has('location') ? f.location || null : null, ...(has('power') && Number(f.power) > 0 ? { power: Number(f.power) } : {}), ...(has('posture') && f.posture ? { posture: f.posture } : {}), ...(has('yards') && f.dir === '-' ? { dir: '-' } : {}) }));
            return;
        }
        case 'form-dir': {
            const f = normalizeForm(st, ui.form);
            ui.form = { ...f, dir: f.dir === '-' ? '+' : '-', dirTurn: dirTurn(st, f.actor) };
            return render();
        }
        case 'form-add': {
            const f = normalizeForm(st, ui.form);
            ui.form = { ...f, extra: [...new Set([...(f.extra || []), d.field])] };
            return render();
        }
        case 'form-rm': {
            const f = normalizeForm(st, ui.form);
            ui.form = { ...f, extra: (f.extra || []).filter(x => x !== d.field) };
            return render();
        }
        case 'choose':
        case 'consent':
        case 'spend-more':
        case 'spend-less':
        case 'spend-done': {
            const r = choiceClick(st, ui, d);
            if (r?.redraw) return render();
            if (r && 'value' in r) change(s => choose(s, r.value));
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
        case 'unit-more': ui.unitOpen[d.id] = !ui.unitOpen[d.id]; return render();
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
    }
}

/** Ask the LLM which roll and modifier fit the free-form action. The engine clamps it and still rolls. */
async function judgeCheck() {
    const mine = st;
    const ck = ui.check;
    if (!ck || ui.judging) return;
    ui.judging = true; ui.judgeError = '';
    render();
    let dbg = null;
    try {
        const prompt = judgePrompt(mine, ck);
        const systemPrompt = 'You are a fair, experienced tabletop game master. Use common-sense rulings. Reply only in the requested format.';
        if (debugOn()) {
            let connection = {};
            try { connection = connectionInfo(); } catch (e) { connection = { error: e?.message || String(e) }; }
            dbg = newDebugEntry({ purpose: `judge free-form action: ${ck.text}`, systemPromptSource: 'built-in', systemPrompt, prompt, connection, pending: true });
        }
        const reply = await askLlm(prompt, systemPrompt, dbg);
        if (st !== mine || ui.check !== ck) return;
        ui.check = applyJudgement(mine, ck, parseJudgement(reply));
    } catch (e) {
        ui.judgeError = `The LLM couldn't judge it: ${e?.message || e}. The engine's check still stands.`;
    } finally {
        if (dbg) dbg.pending = false;
        ui.judging = false;
        render();
    }
}

/** Edits to the free-form check card. */
function onCheckChange(el, key, val) {
    const ck = ui.check;
    if (!ck) return;
    const i = Number(el.dataset.i);
    const keep = ck.mods.filter(m => m.free);
    const redo = (intent, mode, weapon) => {
        const roll = ck.roll;
        ui.check = proposeCheck(st, ck.actor, ck.target, ck.text, intent, mode, weapon);
        ui.check.mods.push(...keep);
        if (mode === ck.mode && roll) ui.check.roll = roll; // keep a roll the user picked
    };
    const a = st.combatants.find(c => c.id === ck.actor);
    if (key === 'intent') redo(val, ck.mode);
    else if (key === 'mode') { const N = st.rules.narrative; redo(val === 'attack' ? attackIntent(N) : (intentOf(N, ck.intent).mode === 'attack' ? fallbackIntent(N) : ck.intent), val); }
    else if (['object', 'thrown', 'size', 'dtype', 'dn', 'dadd'].includes(key) && ck.weapon && a) {
        const w = { ...ck.weapon, n: ck.weapon.damage.n, add: ck.weapon.damage.add };
        if (key === 'object') w.object = String(val).trim() || 'object';
        if (key === 'thrown') w.ranged = val === 'yes';
        if (key === 'size') { w.size = val; delete w.n; delete w.add; } // new size: damage from the table again
        if (key === 'dtype') w.type = val;
        if (key === 'dn') w.n = Number(val);
        if (key === 'dadd') w.add = Number(val);
        redo(ck.intent, 'attack', buildImprovised(a, w, st.rules.narrative));
    } else if (key === 'roll') {
        const a = st.combatants.find(c => c.id === ck.actor);
        const opt = a && rollOptions(a, st).find(o => o.name === val);
        if (opt) ck.roll = opt;
    } else if (key === 'resist') {
        const t = st.combatants.find(c => c.id === ck.target);
        ck.resist = val && t ? { name: attrName(t, val, packOf(st)), value: attrRoll(st, t, val), role: val } : null;
    } else if (key === 'effect') ck.effect = val;
    else if (key === 'mod-on' && ck.mods[i]) ck.mods[i].on = !!val;
    else if (key === 'mod-val' && ck.mods[i]) ck.mods[i].value = Math.trunc(Number(val) || 0);
    else if (key === 'free') {
        ck.mods = ck.mods.filter(m => !m.user);
        const n = Math.trunc(Number(val) || 0);
        if (n) ck.mods.push({ label: 'Your own modifier', value: n, on: true, free: true, user: true });
    }
    render();
}

function onToggle(e) {
    const key = e.target?.dataset?.dbg;
    if (key) ui.dbgOpen[key] = e.target.open;
}

async function copyDebug() { return copyText(entryText(lastDebugEntry())); }

async function copyText(text) {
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
    window.NPCBook.util.downloadJson(debugEntries(), `combat-mode-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
}

function onChange(e) {
    const el = e.target;
    const d = el.dataset;
    const val = el.type === 'checkbox' ? el.checked : el.value;
    if (d.chk) return onCheckChange(el, d.chk, val);
    if (d.fin && st.finale) {
        const old = st.finale[d.fin];
        st.finale[d.fin] = val;
        if (d.fin === 'narration' && old) { const i = st.transcript.map(t => t.text).lastIndexOf(old); if (i >= 0) st.transcript[i].text = val; }
        persist();
        return;
    }
    if (d.form === 'text') { ui.form = { ...ui.form, text: val }; return; }
    if (d.override) {
        // "override resource": this turn only (the next turn's start clears it)
        change(s => { const c = s.combatants.find(x => x.id === d.override); if (c) { if (val) c.overrideUse = true; else delete c.overrideUse; } });
        return;
    }
    if (d.charge !== undefined) { // the target of one charge of an ability with charges
        const f = normalizeForm(st, ui.form);
        const list = [...(f.charges || [])];
        list[Number(d.charge)] = val;
        ui.form = { ...f, charges: list };
        return render();
    }
    if (d.form) {
        ui.form = { ...normalizeForm(st, ui.form), [d.form]: val };
        // a new action (or actor) starts with its optional fields off again
        if (['actor', 'action'].includes(d.form)) ui.form.extra = [];
        if (['actor', 'target', 'action'].includes(d.form)) ui.check = null; // the check was for another actor / target
        return render();
    }
    if (d.def) { ui.def[d.def] = val; return; }
    if (d.roster) { change(s => editCombatant(s, d.roster, d.f, val)); return; }
    if (d.rv === 'narr') { st.review.narration = val; persist(); return; }
    if (d.rv === 'raw') { st.review.raw = val; persist(); return; }
    if (d.rv === 'step') {
        const { list, i } = findItem(d.rv, d.uid);
        if (i < 0) return;
        list[i][d.f] = d.f === 'yards' ? (val === '' ? null : Number(val)) : (val || null);
        if (d.f === 'actor') list[i].weapon = null;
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
        <p>The main chat unlocks. Send a summary of the fight to the chat as your message? You can edit it here first.</p>
        <textarea id="gc_summary" class="text_pole" rows="8">${esc(summary)}</textarea>
      </div>`;
    const popup = new c.Popup(html, c.POPUP_TYPE.CONFIRM, '', {
        okButton: 'End & send summary', cancelButton: 'Keep fighting',
        customButtons: [{ text: 'End without summary', result: 2 }],
    });
    const showing = popup.show();
    const text = () => popup.dlg.querySelector('#gc_summary')?.value || summary;
    let latest = summary;
    popup.dlg.querySelector('#gc_summary')?.addEventListener('input', () => { latest = text(); });
    const result = await showing;
    if (result !== c.POPUP_RESULT.AFFIRMATIVE && result !== 2) return;
    emit('end', st, { summary: result === c.POPUP_RESULT.AFFIRMATIVE ? latest : null });
    delete chatMeta()[MODULE];
    (c.saveMetadataDebounced || c.saveMetadata)?.call(c);
    // End & send summary only: what the fight changed goes back to the sheets (End without summary leaves them as they
    // were): what each character holds, charges an item's attack used up, health / resources left, ammo shot
    if (result === c.POPUP_RESULT.AFFIRMATIVE) {
        heldBack(st);
        chargesBack(st);
        spentBack(st);
    }
    // the dead leave NPC Book's scene when this summary is sent (see deaths.js); without a summary nobody does
    if (result === c.POPUP_RESULT.AFFIRMATIVE) holdDeaths(st.combatants); else dropDeaths();
    closeArena({ save: false });
    if (result !== c.POPUP_RESULT.AFFIRMATIVE) return;
    // sent for you: the dead leave the scene on this message (deaths.js), and the LLM answers it
    await sendAsUser(latest);
}

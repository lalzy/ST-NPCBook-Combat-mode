import { ctx } from '../core/context.js';
import { settings, saveSettings } from '../core/settings.js';
import { esc } from '../core/text.js';
import { getCharacters } from '../bridge/rolldice.js';
import { readStats, readSheet, buildCombatant, assignIds, npcId } from '../engine/combatants.js';
import { packFor } from '../engine/system.js';
import { normalizeRules } from '../core/rules.js';
import { createCombat } from '../engine/state.js';
import { getCard } from '../bestiary/store.js';
import { enemyFlag, looksLikeEnemy } from '../bestiary/claim.js';
import { options, icon } from './html.js';
import { openArena } from './arena.js';

/** The four sides in the setup. party + ally fight together (team 'player'); enemy is team 'enemy'; neutral = bystander. */
export const SIDES = [
    { id: 'party', name: 'Your party', short: 'Party', sub: 'You act for them' },
    { id: 'ally', name: 'Allies', short: 'Ally', sub: 'Fight on your side' },
    { id: 'enemy', name: 'Enemies', short: 'Enemy', sub: 'The LLM plans for them' },
    { id: 'neutral', name: 'Bystanders', short: 'Bystander', sub: 'Present, not fighting' },
];
const SHORT = Object.fromEntries(SIDES.map(s => [s.id, s.short]));
/** Phones: no dragging cards between lanes (it fights the scrolling); the side buttons on each card do it. */
const phone = () => window.matchMedia?.('(max-width: 600px)').matches === true;
const DEFAULT_POS = { party: 0, ally: 2, enemy: 20, neutral: 10 };
const REMEMBERED = 'you set this before';

const isPlayerish = (ch) => / \(you\)$/.test(ch.name || '') || (ch.name || '') === ctx().name1;
const memKey = (ch) => ch.key || ch.name || '';

/**
 * Where a character probably belongs, and why. `weak` marks a guess with no flag behind it,
 * so the setup can ask the user to check it.
 */
export function guessSide(ch) {
    const mem = settings().sideMemory?.[memKey(ch)];
    if (SHORT[mem]) return { side: mem, why: REMEMBERED, weak: false };
    if (isPlayerish(ch)) return { side: 'party', why: 'your persona', weak: false };
    const api = window.NPCBook;
    let inst = null;
    const id = npcId(ch);
    try { inst = id ? api?.getInstance?.(id) : null; } catch { /* older NPC Book */ }
    if (getCard(inst?.instanceOf ?? id)) return { side: 'enemy', why: 'Bestiary card', weak: false };
    const flag = enemyFlag(inst);
    if (flag === true) return { side: 'enemy', why: 'the LLM marked it "enemy"', weak: false };
    if (inst && looksLikeEnemy(inst)) {
        const t = inst.traits || {};
        const what = ['race', 'role', 'occupation', 'species', 'kind'].map(k => t[k] || inst[k]).filter(v => v && typeof v !== 'object').join(', ');
        return { side: 'enemy', why: `guessed from ${what || 'its traits'}`, weak: true };
    }
    let nb = false;
    try { nb = !!(id && api?.isEnemy?.(id)); } catch { /* older NPC Book */ }
    if (nb) return { side: 'enemy', why: 'NPC Book lists it as an enemy', weak: false };
    if (flag === false) return { side: 'neutral', why: 'the LLM marked it "enemy": false', weak: false };
    if (inst) return { side: 'neutral', why: 'NPC, not marked as an enemy', weak: false };
    return { side: 'enemy', why: 'no information, assumed enemy', weak: true };
}

/** Problems that block the start (ok: false), and lines to show. */
export function setupChecks(model) {
    const inc = model.rows.filter(r => r.include);
    const by = (s) => inc.filter(r => r.side === s);
    const lines = [];
    let ok = true;
    if (by('party').length) lines.push({ level: 'ok', text: `Your party: ${by('party').map(r => r.ch.name).join(', ')}` });
    else { ok = false; lines.push({ level: 'bad', text: 'Nobody in your party' }); }
    const enemies = by('enemy').reduce((n, r) => n + (Math.floor(r.count) || 1), 0);
    if (enemies) lines.push({ level: 'ok', text: `${enemies} enem${enemies === 1 ? 'y' : 'ies'}` });
    else { ok = false; lines.push({ level: 'bad', text: 'No enemies: there is nothing to fight' }); }
    const allies = by('ally').length;
    if (allies) lines.push({ level: 'ok', text: `${allies} all${allies === 1 ? 'y' : 'ies'}, played by ${model.allyCtl === 'user' ? 'you' : 'the LLM'}` });
    if (by('neutral').length) lines.push({ level: 'ok', text: `Bystanders (the LLM is told they're present): ${by('neutral').map(r => r.ch.name).join(', ')}` });
    for (const r of by('enemy').filter(r => r.side === r.guess && r.weak)) lines.push({ level: 'warn', text: `${r.ch.name} is an enemy only by guess (${r.why}). Check it.` });
    const changed = model.rows.filter(r => r.side !== r.guess).length;
    if (changed) lines.push({ level: 'note', text: `${changed} side(s) changed by you${model.rows.some(r => r.remember && r.side !== r.guess) ? ', some will be remembered' : ''}.` });
    return { ok, lines };
}

function cardHtml(r, i) {
    const changed = r.side !== r.guess;
    const kit = [
        r.sheet.weapons.filter(w => !w.ability).map(w => w.name).join(', ') || 'no weapons found',
        r.sheet.weapons.some(w => w.ability) ? `abilities: ${r.sheet.weapons.filter(w => w.ability).map(w => w.name).join(', ')}` : '',
        r.sheet.defenses.map(d => d.name).join(', ') || 'no defenses found',
    ].filter(Boolean).join(' · ');
    const num = (k, label, attrs = '') => `<label>${label}<input class="text_pole" type="number" step="1" ${attrs} data-i="${i}" data-k="${k}" value="${esc(r[k])}"></label>`;
    return `
      <div class="gc-su-card${r.include ? '' : ' gc-su-out'}" draggable="${phone() ? 'false' : 'true'}" data-card="${i}">
        <div><b>${esc(r.ch.name)}${r.count > 1 ? ` ×${esc(r.count)}` : ''}</b><div class="gc-muted gc-small">${esc(kit)}</div></div>
        <div class="gc-su-seg" role="group" aria-label="Side for ${esc(r.ch.name)}">
          ${SIDES.map(s => `<button type="button" class="gc-su-${s.id}" data-side="${s.id}" data-i="${i}" aria-pressed="${r.side === s.id}">${s.short}</button>`).join('')}
        </div>
        <div class="gc-small gc-su-guess">${changed
            ? `<span class="gc-su-tag gc-su-tag-changed">changed</span> <span class="gc-muted">guess was ${SHORT[r.guess]}</span> <button type="button" class="gc-su-link" data-undo="${i}">use guess</button>`
            : `<span class="gc-su-tag">${r.why === REMEMBERED ? 'remembered' : 'LLM guess'}</span> <span class="gc-muted">${esc(r.why)}</span>`}</div>
        <div class="gc-su-checks">
          <label class="checkbox_label"><input type="checkbox" data-i="${i}" data-k="include"${r.include ? ' checked' : ''} aria-label="Include ${esc(r.ch.name)}"> In this fight</label>
          ${changed ? `<label class="checkbox_label"><input type="checkbox" data-i="${i}" data-k="remember"${r.remember ? ' checked' : ''}> Remember this side</label>` : ''}
        </div>
        <details class="gc-details"${r.open ? ' open' : ''} data-more="${i}">
          <summary>Stats · count ${esc(r.count)} · start ${esc(r.pos)} yd · HP ${esc(r.hp)}</summary>
          <div class="gc-su-stats">
            ${num('count', 'Count', 'min="1" max="20"')}${num('pos', 'Start (yd)')}${num('hp', 'HP')}${num('fp', 'FP')}${num('move', 'Move')}${num('dr', 'DR')}
          </div>
        </details>
      </div>`;
}

function lanesHtml(model) {
    return SIDES.map(s => {
        const list = model.rows.map((r, i) => [r, i]).filter(([r]) => r.side === s.id);
        const inFight = list.filter(([r]) => r.include).reduce((n, [r]) => n + (Math.floor(r.count) || 1), 0);
        const sub = s.id === 'ally' ? `Fight on your side · ${model.allyCtl === 'user' ? 'you act for them' : 'the LLM plans for them'}` : s.sub;
        return `
          <section class="gc-su-lane gc-su-${s.id}" data-lane="${s.id}" aria-label="${s.name}">
            <div><b>${s.name}</b> <span class="gc-muted gc-small">${inFight} ${s.id === 'neutral' ? 'present' : 'in fight'}</span></div>
            <div class="gc-muted gc-small">${sub}</div>
            ${list.map(([r, i]) => cardHtml(r, i)).join('') || '<div class="gc-su-empty gc-muted gc-small">Drop a character here or use its side switch</div>'}
          </section>`;
    }).join('');
}

function checksHtml(model) {
    const ic = { ok: 'check', bad: 'xmark', warn: 'triangle-exclamation', note: 'pen' };
    return setupChecks(model).lines.map(l => `<div class="gc-su-check gc-su-check-${l.level}">${icon(ic[l.level])} ${esc(l.text)}</div>`).join('');
}

/** "Set up the fight" dialog. On confirm, combat mode opens. */
export async function openSetup({ scene = '', include = null } = {}) {
    const c = ctx();
    let chars;
    try { chars = getCharacters(); } catch (e) { toastr.error(e.message, 'Combat Mode'); return; }
    if (!chars.length) {
        toastr.warning('No characters found. Add some in your sheet extension (e.g. NPC Book) first.', 'Combat Mode');
        return;
    }
    const rules = normalizeRules(settings().rules); // a working copy; the saved rules are never rewritten
    let pack;
    try { pack = packFor(rules); } catch (e) { toastr.error(e.message, 'Combat Mode'); return; }
    const rows = chars.map(ch => {
        const g = guessSide(ch);
        const stats = readStats(ch, rules);
        return {
            ch, sheet: readSheet(ch, rules, pack), guess: g.side, why: g.why, weak: g.weak, side: g.side, remember: false, open: false,
            include: g.side === 'party' || g.side === 'enemy' || !!include?.(ch), count: 1, pos: DEFAULT_POS[g.side], // enemies in the scene fight unless you untick them
            hp: stats.hp, fp: stats.fp, move: stats.move, dr: stats.dr,
        };
    });
    const model = { scene, first: 'player', allyCtl: 'llm', rows };

    const html = `
      <div class="gc-setup gc-su">
        <h3>Set up the fight</h3>
        <div class="gc-muted gc-small gc-su-system">Game system: <b>${esc(pack.name)}</b> · change it for this chat in Extensions → Roll Dice → Game system</div>
        <div class="gc-su-top">
          <label class="gc-block">Scene <small class="gc-muted">(the LLM sees this)</small>
            <textarea id="gc_scene" class="text_pole" rows="2" placeholder="e.g. A goblin ambush on the forest road">${esc(scene)}</textarea>
          </label>
          <div class="gc-su-opts">
            <label class="gc-block">Who acts first
              <select id="gc_first" class="text_pole">${options([{ value: 'player', label: 'Your side' }, { value: 'enemy', label: 'Enemies (surprise)' }], 'player')}</select>
            </label>
            <label class="gc-block">Allies are played by
              <select id="gc_allyctl" class="text_pole">${options([{ value: 'llm', label: 'The LLM (it plans for them too)' }, { value: 'user', label: 'Me (I act for them on my turn)' }], 'llm')}</select>
            </label>
          </div>
        </div>
        <div class="gc-su-tools">
          <span class="gc-muted gc-small gc-grow">Pick a side for each character. <b>LLM guess</b> shows where NPC Book, the Bestiary or the story LLM put them. Change anything that's wrong.</span>
          <div class="menu_button" id="gc_su_reset">Back to LLM guesses</div>
        </div>
        <div class="gc-su-lanes" id="gc_lanes"></div>
        <div class="gc-su-foot" id="gc_checks" aria-live="polite"></div>
        <p class="gc-muted gc-small">Your party starts at 0 yd. Foes only exist for this fight. HP, FP, Move and DR come from the sheet where it has them, so check them under Stats. FP is spent by abilities with an FP cost; 0 = not tracked.</p>
      </div>`;

    const popup = new c.Popup(html, c.POPUP_TYPE.CONFIRM, '', { okButton: 'Start combat', cancelButton: 'Cancel', wide: true, large: true });
    const showing = popup.show();
    const dlg = popup.dlg;
    // Phones: a full-screen dialog that scrolls (style.css), and SillyTavern's swipe gestures keep out of it
    dlg.classList.add('gc-su-dialog');
    for (const ev of ['touchstart', 'touchmove', 'touchend']) dlg.addEventListener(ev, (e) => { if (phone()) e.stopPropagation(); }, { passive: true });
    const lanes = dlg.querySelector('#gc_lanes');
    const showChecks = () => { dlg.querySelector('#gc_checks').innerHTML = checksHtml(model); };
    const render = () => { lanes.innerHTML = lanesHtml(model); showChecks(); };
    const setSide = (i, side, { redraw = true } = {}) => {
        const r = model.rows[i];
        if (!r || r.side === side) return;
        if (r.pos === DEFAULT_POS[r.side]) r.pos = DEFAULT_POS[side];
        r.side = side;
        if (side !== 'neutral') r.include = true; // picking a fighting side puts them in the fight
        if (side === r.guess) r.remember = false;
        if (redraw) render();
    };

    dlg.querySelector('#gc_scene')?.addEventListener('input', (e) => { model.scene = e.target.value; });
    dlg.querySelector('#gc_first')?.addEventListener('change', (e) => { model.first = e.target.value; });
    dlg.querySelector('#gc_allyctl')?.addEventListener('change', (e) => { model.allyCtl = e.target.value; render(); });
    dlg.querySelector('#gc_su_reset')?.addEventListener('click', () => {
        model.rows.forEach((r, i) => { setSide(i, r.guess, { redraw: false }); r.remember = false; });
        render();
    });
    lanes.addEventListener('click', (e) => {
        const b = e.target.closest('[data-side]');
        if (b) return setSide(Number(b.dataset.i), b.dataset.side);
        const u = e.target.closest('[data-undo]');
        if (u) { const i = Number(u.dataset.undo); setSide(i, model.rows[i].guess); }
    });
    // capture phase: also catches change events that don't bubble
    const onField = (e) => {
        const el = e.target;
        const k = el?.dataset?.k;
        const r = k ? model.rows[Number(el.dataset.i)] : null;
        if (!r) return;
        if (k === 'include' || k === 'remember') {
            r[k] = el.checked;
            return k === 'include' ? render() : showChecks();
        }
        r[k] = k === 'count' ? Math.max(1, Math.min(20, Math.floor(Number(el.value)) || 1)) : Number(el.value);
        if (e.type === 'change') { r.open = true; render(); }
    };
    lanes.addEventListener('change', onField, true);
    lanes.addEventListener('input', onField, true);
    lanes.addEventListener('toggle', (e) => { const d = e.target?.dataset?.more; if (d !== undefined) model.rows[Number(d)].open = e.target.open; }, true);
    // drag a card onto another lane
    let dragging = null;
    const clearDrop = () => lanes.querySelectorAll('.gc-su-drop').forEach(x => x.classList.remove('gc-su-drop'));
    lanes.addEventListener('dragstart', (e) => { const cd = e.target.closest?.('[data-card]'); if (cd) { dragging = Number(cd.dataset.card); e.dataTransfer?.setData('text/plain', String(dragging)); } });
    lanes.addEventListener('dragover', (e) => {
        const l = e.target.closest?.('[data-lane]');
        if (l && dragging !== null) { e.preventDefault(); clearDrop(); l.classList.add('gc-su-drop'); }
    });
    lanes.addEventListener('drop', (e) => { const l = e.target.closest?.('[data-lane]'); if (l && dragging !== null) { e.preventDefault(); setSide(dragging, l.dataset.lane); } dragging = null; clearDrop(); });
    lanes.addEventListener('dragend', () => { dragging = null; clearDrop(); });
    render();

    const result = await showing;
    if (result !== c.POPUP_RESULT.AFFIRMATIVE) return;

    if (!setupChecks(model).ok) {
        toastr.warning('Put at least one character in your party and one enemy in the fight.', 'Combat Mode');
        return;
    }
    // remember the sides the user fixed
    const fixed = model.rows.filter(r => r.remember && r.side !== r.guess);
    if (fixed.length) {
        const s = settings();
        s.sideMemory ||= {};
        for (const r of fixed) s.sideMemory[memKey(r.ch)] = r.side;
        saveSettings();
    }

    const picked = model.rows.filter(r => r.include);
    const entries = assignIds(picked.filter(r => r.side !== 'neutral').map(r => ({
        name: r.ch.name, ch: r.ch, count: Math.max(1, Math.min(20, Math.floor(r.count) || 1)),
        side: r.side === 'enemy' ? 'enemy' : 'player',
        role: r.side,
        controller: r.side === 'party' || (r.side === 'ally' && model.allyCtl === 'user') ? 'user' : 'llm',
        pos: r.pos || 0, hp: r.hp, fp: r.fp, move: r.move, dr: r.dr,
    })));
    const combatants = entries.map(e => buildCombatant(e.ch, e, rules, pack));
    const bystanders = picked.filter(r => r.side === 'neutral').map(r => ({ name: String(r.ch.name).replace(/ \(you\)$/, '') }));
    const title = (model.scene.trim().split(/[.\n]/)[0] || 'Combat').slice(0, 60);
    openArena(createCombat({ title, scene: model.scene.trim(), combatants, bystanders, rules: structuredClone(rules), pack, first: model.first }));
}

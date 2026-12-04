import { ctx } from '../core/context.js';
import { SHEET_ID } from '../core/constants.js';
import { settings, saveSettings, activeRules } from '../core/settings.js';
import { esc } from '../core/text.js';
import { getCharacters } from '../bridge/rolldice.js';
import { readStats, readSheet, buildCombatant, assignIds, npcId } from '../engine/combatants.js';
import { packFor } from '../engine/system.js';
import { normalizeRules } from '../core/rules.js';
import { createCombat, terrainOf } from '../engine/state.js';
import { startPosture } from '../engine/posture.js';
import { getCard } from '../bestiary/store.js';
import { enemyFlag, looksLikeEnemy } from '../bestiary/claim.js';
import { options, icon } from './html.js';
import { openArena } from './arena.js';
import { reactionsStep } from './reactionsStep.js';
import { startPlayerTurn } from '../engine/turns.js';

/** The four lanes in the setup. party + ally fight together (team 'player'); enemy is team 'enemy'; neutral = not in the fight (left out of combat). */
export const SIDES = [
    { id: 'party', name: 'Your party', short: 'Party', sub: 'You act for them' },
    { id: 'ally', name: 'Allies', short: 'Ally', sub: 'Fight on your side' },
    { id: 'enemy', name: 'Enemies', short: 'Enemy', sub: 'The LLM plans for them' },
    { id: 'neutral', name: 'Not fighting', short: 'Out', sub: 'Left out of the fight' },
];
const SHORT = Object.fromEntries(SIDES.map(s => [s.id, s.short]));
/** Phones: no dragging cards between lanes (it fights the scrolling); the side buttons on each card do it. */
const phone = () => window.matchMedia?.('(max-width: 600px)').matches === true;
/** Desktop design of the setup (window wider than tall): full-window dialog, lanes sized by their cards, wide cards. Otherwise the mobile design. */
const landscape = () => !phone() && (window.innerWidth || 0) > (window.innerHeight || 0);
const AMBUSH = [{ value: '', label: 'No ambush: normal turn order' }, { value: 'player', label: 'Your side ambushes' }, { value: 'enemy', label: 'Enemies ambush' }];
// a hidden ambush (only when the rules have ambushHidden): the ambushers roll to start hidden (Core: Stealth → Hidden)
const HIDDEN_AMBUSH = (rules) => (rules.ambushHidden ? [{ value: 'player-hidden', label: `Your side ambushes from hiding (${rules.ambushHidden.roll.stat} rolls)` }, { value: 'enemy-hidden', label: `Enemies ambush from hiding (${rules.ambushHidden.roll.stat} rolls)` }] : []);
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
    const id = npcId(ch);
    const inst = (id && api?.getInstance(id)) || null;
    if (getCard(inst?.instanceOf ?? id)) return { side: 'enemy', why: 'Bestiary card', weak: false };
    const flag = enemyFlag(inst);
    if (flag === true) return { side: 'enemy', why: 'the LLM marked it "enemy"', weak: false };
    if (inst && looksLikeEnemy(inst)) {
        const t = inst.traits || {};
        const what = ['race', 'role', 'occupation', 'species', 'kind'].map(k => t[k] || inst[k]).filter(v => v && typeof v !== 'object').join(', ');
        return { side: 'enemy', why: `guessed from ${what || 'its traits'}`, weak: true };
    }
    if (id && api?.isEnemy(id)) return { side: 'enemy', why: 'NPC Book lists it as an enemy', weak: false };
    if (flag === false) return { side: 'neutral', why: 'the LLM marked it "enemy": false', weak: false };
    if (inst) return { side: 'neutral', why: 'NPC, not marked as an enemy', weak: false };
    return { side: 'enemy', why: 'no information, assumed enemy', weak: true };
}

/**
 * True when the character's card got a new sheet after it joined this chat: the chat keeps its own copy (NPC Book API 15),
 * so the fight would use the old one until the card is synced.
 */
export function sheetChanged(ch) {
    const id = npcId(ch);
    return !!id && window.NPCBook.templateChanges(id).includes(`ext:${SHEET_ID}`);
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
    const cds = (model.countdowns || []).filter(x => Number(x.turns) > 0);
    if (cds.length) lines.push({ level: 'ok', text: `Countdowns: ${cds.map(x => `${x.text || 'Countdown'} in ${x.turns}${x.end ? ' (ends the fight)' : x.summon?.name ? ` (${x.summon.count || 1} × ${x.summon.name})` : ''}`).join('; ')}` });
    for (const r of by('enemy').filter(r => r.side === r.guess && r.weak)) lines.push({ level: 'warn', text: `${r.ch.name} is an enemy only by guess (${r.why}). Check it.` });
    for (const r of inc.filter(r => r.stale)) lines.push({ level: 'warn', text: `${r.ch.name}'s card has a newer sheet than this chat's copy. Click its Sync button in NPC Book's scene bar first, or the fight uses the old sheet.` });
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
      <div class="gc-su-card${r.include ? '' : ' gc-su-out'}" draggable="false" data-card="${i}">
        <div><b>${esc(r.ch.name)}${r.count > 1 ? ` ×${esc(r.count)}` : ''}</b><div class="gc-muted gc-small">${esc(kit)}</div></div>
        <div class="gc-su-seg" role="group" aria-label="Side for ${esc(r.ch.name)}">
          ${SIDES.map(s => `<button type="button" class="gc-su-${s.id}" data-side="${s.id}" data-i="${i}" aria-pressed="${r.side === s.id}">${s.short}</button>`).join('')}
        </div>
        <div class="gc-small gc-su-guess">${changed
            ? `<span class="gc-su-tag gc-su-tag-changed">changed</span> <span class="gc-muted">guess was ${SHORT[r.guess]}</span> <button type="button" class="gc-su-link" data-undo="${i}">use guess</button>`
            : `<span class="gc-su-tag">${r.why === REMEMBERED ? 'remembered' : 'LLM guess'}</span> <span class="gc-muted">${esc(r.why)}</span>`}</div>
        <div class="gc-su-checks">
          ${r.side === 'neutral' ? '' : `<label class="checkbox_label"><input type="checkbox" data-i="${i}" data-k="include"${r.include ? ' checked' : ''} aria-label="Include ${esc(r.ch.name)}"> In this fight</label>`}
          ${changed ? `<label class="checkbox_label"><input type="checkbox" data-i="${i}" data-k="remember"${r.remember ? ' checked' : ''}> Remember this side</label>` : ''}
        </div>
        <details class="gc-details"${r.open ? ' open' : ''} data-more="${i}">
          <summary>Stats · count ${esc(r.count)} · start ${esc(r.pos)} yd · HP ${esc(r.hp)}${r.posture ? ` · ${esc(r.posture)}` : ''}</summary>
          <div class="gc-su-stats">
            ${num('count', 'Count', 'min="1" max="20"')}${num('pos', 'Start (yd)')}${num('hp', 'HP')}${num('fp', 'FP')}${num('move', 'Move')}${num('dr', 'DR')}
            ${r.postures?.length ? `<label>Posture<select class="text_pole" data-i="${i}" data-k="posture">${options(r.postures, r.posture)}</select></label>` : ''}
            ${r.holdable?.length ? `<label>${esc(r.hands.primary)}<select class="text_pole" data-i="${i}" data-k="primary">${options([{ value: '', label: '(empty)' }, ...r.holdable.map(x => ({ value: x.name, label: `${x.name}${x.hands === 2 ? ' (two-handed)' : ''}` }))], r.held.primary)}</select></label>
            <label>${esc(r.hands.off)}<select class="text_pole" data-i="${i}" data-k="off"${r.twoHanded ? ' disabled' : ''}>${options([{ value: '', label: r.twoHanded ? '(two-handed in use)' : '(empty)' }, ...r.holdable.filter(x => x.hands !== 2 && x.name !== r.held.primary).map(x => ({ value: x.name, label: x.name }))], r.twoHanded ? '' : r.held.off)}</select></label>` : ''}
          </div>
        </details>
      </div>`;
}

/**
 * What a setup row can hold (rules.held on): the sheet's holdable items, else its weapons; what it holds at the start
 * (as the fight would pick it) and what its hands are called.
 */
function heldRow(rules, ch, sheet, pack) {
    if (!(Number(rules.held?.weapons) > 0)) return { holdable: [] };
    const own = Array.isArray(ch.holdable) ? ch.holdable.filter(x => x && String(x.name || '').trim()).map(x => ({ name: String(x.name).trim(), hands: Number(x.hands) === 2 ? 2 : 1 })) : [];
    const list = own.length ? own : [...new Set(sheet.weapons.filter(w => !w.ability).map(w => w.item || w.name))].map(name => ({ name, hands: 1 }));
    const c = buildCombatant(ch, { name: ch.name, side: 'player', controller: 'user' }, rules, pack);
    const held = c.inHand ? { primary: c.inHand.primary || '', off: c.inHand.off || '' } : { primary: c.held?.[0] || '', off: c.held?.[1] || '' };
    const hands = { primary: String(ch.hands?.primary || '').trim() || 'Primary hand', off: String(ch.hands?.off || '').trim() || 'Off-hand' };
    return { holdable: list, held, hands, twoHanded: list.find(x => x.name === held.primary)?.hands === 2 };
}

function lanesHtml(model) {
    return SIDES.map(s => {
        const list = model.rows.map((r, i) => [r, i]).filter(([r]) => r.side === s.id);
        const inFight = list.filter(([r]) => r.include).reduce((n, [r]) => n + (Math.floor(r.count) || 1), 0);
        const sub = s.id === 'ally' ? `Fight on your side · ${model.allyCtl === 'user' ? 'you act for them' : 'the LLM plans for them'}` : s.sub;
        return `
          <section class="gc-su-lane gc-su-${s.id}" data-lane="${s.id}" aria-label="${s.name}">
            <div><b>${s.name}</b> <span class="gc-muted gc-small">${s.id === 'neutral' ? list.length : inFight} ${s.id === 'neutral' ? 'left out' : 'in fight'}</span></div>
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
/**
 * `preset(ch)`: a side set by the story (a "combat" block: src/chat/startBlock.js), { side, count, pos } or null; it
 * wins over the guess. `ambush`: 'enemy' | 'player' | 'enemy-hidden' | 'player-hidden' | ''.
 */
export async function openSetup({ scene = '', include = null, countdowns = [], preset = null, ambush = '', terrain = '' } = {}) {
    const c = ctx();
    let chars;
    try { chars = getCharacters(); } catch (e) { toastr.error(e.message, 'Combat Mode'); return; }
    if (!chars.length) {
        toastr.warning('No characters found. Add some in your sheet extension (e.g. NPC Book) first.', 'Combat Mode');
        return;
    }
    const rules = normalizeRules(activeRules()); // the active template, fetched by its id now (a fight keeps its own copy)
    let pack;
    try { pack = packFor(rules); } catch (e) { toastr.error(e.message, 'Combat Mode'); return; }
    const rows = chars.map(ch => {
        const p = preset?.(ch) ?? null;
        const g = p ? { side: p.side, why: 'the story set it', weak: false } : guessSide(ch);
        const stats = readStats(ch, rules);
        return {
            ch, sheet: readSheet(ch, rules, pack), stale: sheetChanged(ch), guess: g.side, why: g.why, weak: g.weak, side: g.side, remember: false, open: false,
            // enemies in the scene fight unless you untick them; a side the story set is in the fight (or out of it)
            include: p ? p.side !== 'neutral' : g.side === 'party' || g.side === 'enemy' || !!include?.(ch),
            count: p?.count ?? 1, pos: p?.pos ?? DEFAULT_POS[g.side],
            hp: stats.hp, fp: stats.fp, move: stats.move, dr: stats.dr,
            // rules.postures: the character's own (its sheet's posture, e.g. lying down) or the default; changeable here
            posture: startPosture(rules, ch.posture)?.name || '', postures: (rules.postures?.list || []).map(p => p.name),
            // rules.held: what it starts holding (the sheet's Equipment tab, else its best weapons); changeable here
            ...heldRow(rules, ch, readSheet(ch, rules, pack), pack),
        };
    });
    const model = { scene, first: String(ambush).startsWith('enemy') ? 'enemy' : 'player', ambush, terrain: terrainOf(rules, terrain), allyCtl: 'llm', rows, situations: (rules.situations || []).filter(x => x.on).map(x => x.name),
        // the fight's countdowns: the LLM's [countdown …] lines (the rules' own are added at the start too); all changeable here
        countdowns: (Array.isArray(countdowns) ? countdowns : []).map(x => ({ text: x.text || '', turns: Number(x.turns) || 1, end: !!x.end, summon: x.summon ? { name: x.summon.name || '', count: Number(x.summon.count) || 1 } : null })) };
    const ordered = rules.initiative?.mode && rules.initiative.mode !== 'side';

    // the setup, then the reactions step; Back from that one shows the setup again
    for (;;) {
        const html = `
          <div class="gc-setup gc-su">
            <h3>Set up the fight</h3>
            <div class="gc-muted gc-small gc-su-system">Game system: <b>${esc(pack.name)}</b> · change it for this chat in Extensions → Roll Dice → Game system</div>
            <div class="gc-su-top">
              <label class="gc-block">Scene <small class="gc-muted">(the LLM sees this)</small>
                <textarea id="gc_scene" class="text_pole" rows="2" placeholder="e.g. A goblin ambush on the forest road">${esc(model.scene)}</textarea>
              </label>
              <div class="gc-su-opts">
                <label class="gc-block gc-su-dk">Ambush:
                  <select id="gc_ambush_dk" class="text_pole">${options([...AMBUSH, ...HIDDEN_AMBUSH(rules)], model.ambush || (model.first === 'enemy' ? 'enemy' : ''))}</select>
                </label>
                ${ordered ? `<label class="gc-block gc-su-mb">Ambush <small class="gc-muted">(turn order: ${esc(rules.initiative.mode === 'roll' ? `rolled${rules.initiative.stat ? ` + ${rules.initiative.stat}` : ''}` : `by ${rules.initiative.stat || 'order'}`)})</small>
                  <select id="gc_ambush" class="text_pole">${options([{ value: '', label: 'No ambush: turn order from the start' }, { value: 'player', label: 'Your side ambushes (one free turn first)' }, { value: 'enemy', label: 'Enemies ambush (one free turn first)' }, ...HIDDEN_AMBUSH(rules)], model.ambush)}</select>
                </label>` : `<label class="gc-block gc-su-mb">Who acts first
                  <select id="gc_first" class="text_pole">${options([{ value: 'player', label: 'Your side' }, { value: 'enemy', label: 'Enemies (ambush)' }], model.first)}</select>
                </label>`}
                ${(rules.terrains?.list || []).length ? `<label class="gc-block gc-su-terrain">Terrain <small class="gc-muted">(from the rules)</small>
                  <select id="gc_terrain" class="text_pole">${options(rules.terrains.list.map(x => ({ value: x.name, label: x.text ? `${x.name}: ${x.text}` : x.name })), model.terrain)}</select>
                </label>` : ''}
                ${(rules.situations || []).length ? `<fieldset class="gc-block gc-su-situations"><legend>Situations <small class="gc-muted">(from the rules; can be changed during the fight)</small></legend>
                  ${rules.situations.map((x, i) => `<label class="checkbox_label" title="${esc(x.text)}"><input type="checkbox" data-situation="${i}"${model.situations.includes(x.name) ? ' checked' : ''}> ${esc(x.name)}</label>`).join('')}
                </fieldset>` : ''}
                <fieldset class="gc-block gc-su-countdowns"><legend>Countdowns <small class="gc-muted">(something happens after N rounds; enforced by the engine${(rules.countdowns || []).length ? `; the rules add ${rules.countdowns.length} more` : ''})</small></legend>
                  <div id="gc_cds"></div>
                  <div class="menu_button" id="gc_cd_add">Add countdown</div>
                </fieldset>
                <label class="gc-block gc-su-mb">Allies are played by
                  <select id="gc_allyctl" class="text_pole">${options([{ value: 'llm', label: 'The LLM (it plans for them too)' }, { value: 'user', label: 'Me (I act for them on my turn)' }], model.allyCtl)}</select>
                </label>
              </div>
            </div>
            <div class="gc-su-tools">
              <span class="gc-muted gc-small gc-grow">Pick a side for each character. <b>LLM guess</b> shows where NPC Book, the Bestiary or the story LLM put them. Change anything that's wrong.</span>
              <div class="menu_button" id="gc_su_reset">Back to LLM guesses</div>
            </div>
            <div class="gc-su-lanes" id="gc_lanes"></div>
            <div class="gc-su-foot" id="gc_checks" aria-live="polite"></div>
            <div class="gc-su-dkfoot gc-su-dk">
              <div class="gc-su-foot gc-su-dkchecks" data-checks aria-live="polite"></div>
              <label class="gc-su-dkally">Allies played by
                <select id="gc_allyctl_dk" class="text_pole">${options([{ value: 'llm', label: 'The LLM' }, { value: 'user', label: 'Me' }], model.allyCtl)}</select>
              </label>
              <button type="button" class="menu_button" id="gc_su_cancel">Cancel</button>
              <button type="button" class="menu_button gc-su-start" id="gc_su_start">Start combat</button>
            </div>
            <p class="gc-muted gc-small gc-su-note">Your party starts at 0 yd. Foes only exist for this fight. HP, FP, Move and DR come from the sheet where it has them, so check them under Stats. FP is spent by abilities with an FP cost; 0 = not tracked.</p>
          </div>`;

        const popup = new c.Popup(html, c.POPUP_TYPE.CONFIRM, '', { okButton: 'Start combat', cancelButton: 'Cancel', wide: true, large: true });
        const showing = popup.show();
        const dlg = popup.dlg;
        // Phones: a full-screen dialog that scrolls (style.css), and SillyTavern's swipe gestures keep out of it
        dlg.classList.add('gc-su-dialog');
        for (const ev of ['touchstart', 'touchmove', 'touchend']) dlg.addEventListener(ev, (e) => { if (phone() || dlg.classList.contains('gc-su-desk')) e.stopPropagation(); }, { passive: true });
        const lanes = dlg.querySelector('#gc_lanes');
        // window wider than tall: desktop design; taller than wide: mobile design (switches when the window is resized)
        const shape = () => {
            const desk = landscape();
            dlg.classList.toggle('gc-su-desk', desk);
            dlg.classList.toggle('gc-su-portrait', !desk && !phone());
        };
        shape();
        // redraw the cards only when crossing the phone width (not on every resize: a phone keyboard opening resizes the window)
        let wasPhone = phone();
        const onResize = () => { shape(); if (phone() !== wasPhone) { wasPhone = phone(); endTouch(); render(); } };
        window.addEventListener('resize', onResize);
        const showChecks = () => {
            const html = checksHtml(model);
            dlg.querySelector('#gc_checks').innerHTML = html;
            // desktop footer: one line; the "enemy only by guess" warnings are counted (each card shows its own guess)
            const ic = { ok: 'check', bad: 'xmark', warn: 'triangle-exclamation', note: 'pen' };
            const lines = setupChecks(model).lines;
            const warns = lines.filter(l => l.level === 'warn' && / only by guess /.test(l.text));
            const staleWarns = lines.filter(l => l.level === 'warn' && !/ only by guess /.test(l.text));
            const short = lines.filter(l => l.level !== 'warn').map(l => `<span class="gc-su-check gc-su-check-${l.level}">${icon(ic[l.level])} ${esc(l.text)}</span>`).join('')
                + (warns.length ? `<span class="gc-su-check gc-su-check-warn" title="${esc(warns.map(w => w.text).join('\n'))}">${icon('triangle-exclamation')} ${warns.length} enem${warns.length === 1 ? 'y' : 'ies'} only by guess: check ${warns.length === 1 ? 'it' : 'them'}</span>` : '')
                + staleWarns.map(w => `<span class="gc-su-check gc-su-check-warn">${icon('triangle-exclamation')} ${esc(w.text)}</span>`).join('');
            dlg.querySelectorAll('[data-checks]').forEach(el => { el.innerHTML = short; });
        };
        const render = () => {
            lanes.innerHTML = lanesHtml(model);
            // desktop: each lane is as wide as its cards need (style.css .gc-su-desk), so one ally takes one narrow column
            const n = SIDES.map(s => model.rows.filter(r => r.side === s.id).length);
            lanes.style.setProperty('--gc-su-cols', n.map(k => (k ? `minmax(270px, ${k}fr)` : 'minmax(170px, .6fr)')).join(' '));
            showChecks();
        };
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
        // countdowns: text, rounds, what happens (nothing but the text / the fight ends / someone joins)
        const cdBox = dlg.querySelector('#gc_cds');
        const drawCds = () => {
            if (!cdBox) return;
            cdBox.innerHTML = model.countdowns.map((x, i) => `
              <div class="gc-su-cd" data-cd="${i}">
                <input class="text_pole" data-cdk="text" placeholder="e.g. the hostage is shot" value="${esc(x.text)}" aria-label="What happens">
                <label>in <input class="text_pole" type="number" min="1" step="1" data-cdk="turns" value="${esc(x.turns)}" style="width:4em"> rounds</label>
                <select class="text_pole" data-cdk="what">${options([{ value: '', label: 'it happens (narrated)' }, { value: 'end', label: 'the fight ends' }, { value: 'summon', label: 'someone joins' }], x.end ? 'end' : x.summon ? 'summon' : '')}</select>
                ${x.summon ? `<input class="text_pole" data-cdk="sname" placeholder="Bestiary name" value="${esc(x.summon.name)}" aria-label="Who joins"> × <input class="text_pole" type="number" min="1" max="20" data-cdk="scount" value="${esc(x.summon.count)}" style="width:3.5em" aria-label="How many">` : ''}
                <button type="button" class="menu_button" data-cddel="${i}" title="Remove">${icon('xmark')}</button>
              </div>`).join('') || '<div class="gc-muted gc-small">None</div>';
        };
        drawCds();
        dlg.querySelector('#gc_cd_add')?.addEventListener('click', () => { model.countdowns.push({ text: '', turns: 3, end: false, summon: null }); drawCds(); showChecks(); });
        cdBox?.addEventListener('click', (e) => { const b = e.target.closest('[data-cddel]'); if (b) { model.countdowns.splice(Number(b.dataset.cddel), 1); drawCds(); showChecks(); } });
        const onCd = (e) => {
            const el = e.target; const k = el?.dataset?.cdk; const row = el?.closest?.('[data-cd]');
            if (!k || !row) return;
            const x = model.countdowns[Number(row.dataset.cd)];
            if (!x) return;
            if (k === 'text') x.text = el.value;
            else if (k === 'turns') x.turns = Math.max(1, Math.floor(Number(el.value)) || 1);
            else if (k === 'sname') x.summon.name = el.value;
            else if (k === 'scount') x.summon.count = Math.max(1, Math.min(20, Math.floor(Number(el.value)) || 1));
            else if (k === 'what') { x.end = el.value === 'end'; x.summon = el.value === 'summon' ? (x.summon || { name: '', count: 1 }) : null; drawCds(); }
            showChecks();
        };
        cdBox?.addEventListener('change', onCd);
        cdBox?.addEventListener('input', (e) => { if (e.target?.dataset?.cdk === 'text' || e.target?.dataset?.cdk === 'sname') onCd(e); });
        const ambushDk = dlg.querySelector('#gc_ambush_dk');
        dlg.querySelector('#gc_first')?.addEventListener('change', (e) => { model.first = e.target.value; if (ambushDk) ambushDk.value = model.first === 'enemy' ? 'enemy' : ''; });
        dlg.querySelector('#gc_terrain')?.addEventListener('change', (e) => { model.terrain = e.target.value; });
        dlg.querySelector('#gc_ambush')?.addEventListener('change', (e) => { model.ambush = e.target.value; if (ambushDk) ambushDk.value = model.ambush; });
        // desktop Ambush: overrides the turn order (with a turn order the ambushers get a free turn; by side they go first)
        ambushDk?.addEventListener('change', (e) => {
            const v = e.target.value;
            model.ambush = v;
            model.first = v.startsWith('enemy') ? 'enemy' : 'player';
            const a = dlg.querySelector('#gc_ambush'); if (a) a.value = v;
            const f = dlg.querySelector('#gc_first'); if (f) f.value = model.first;
        });
        const setAllyCtl = (v) => {
            model.allyCtl = v;
            dlg.querySelectorAll('#gc_allyctl, #gc_allyctl_dk').forEach(el => { el.value = v; });
            render();
        };
        dlg.querySelector('#gc_allyctl')?.addEventListener('change', (e) => setAllyCtl(e.target.value));
        dlg.querySelector('#gc_allyctl_dk')?.addEventListener('change', (e) => setAllyCtl(e.target.value));
        dlg.querySelector('#gc_su_cancel')?.addEventListener('click', () => popup.complete(c.POPUP_RESULT.NEGATIVE ?? 0));
        dlg.querySelector('#gc_su_start')?.addEventListener('click', () => popup.complete(c.POPUP_RESULT.AFFIRMATIVE));
        dlg.querySelectorAll('[data-situation]').forEach(el => el.addEventListener('change', () => {
            model.situations = [...dlg.querySelectorAll('[data-situation]')].filter(x => x.checked).map(x => rules.situations[Number(x.dataset.situation)].name);
        }));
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
            if (k === 'posture') { r.posture = el.value; return; }
            if (k === 'primary' || k === 'off') {
                r.held = { ...r.held, [k]: el.value };
                if (k === 'primary') { const two = r.holdable.find(x => x.name === el.value)?.hands === 2; r.twoHanded = two; if (two || r.held.off === el.value) r.held.off = ''; }
                if (e.type === 'change') { r.open = true; render(); }
                return;
            }
            r[k] = k === 'count' ? Math.max(1, Math.min(20, Math.floor(Number(el.value)) || 1)) : Number(el.value);
            if (e.type === 'change') { r.open = true; render(); }
        };
        lanes.addEventListener('change', onField, true);
        lanes.addEventListener('input', onField, true);
        lanes.addEventListener('toggle', (e) => { const d = e.target?.dataset?.more; if (d !== undefined) model.rows[Number(d)].open = e.target.open; }, true);
        // Drag a card onto another lane (not on phones: the side buttons on each card do it there).
        // One pointer-based drag for mouse and touch, no HTML5 drag-and-drop (unreliable with touch):
        //   mouse: press and move;
        //   touch: move sideways (lanes scroll up/down, so a sideways move is a drag), or press and hold, then move.
        // A vertical swipe always scrolls.
        const INTERACTIVE = 'button, input, select, textarea, label, summary, a';
        const drag = { i: null, id: null, mouse: false, x0: 0, y0: 0, x: 0, y: 0, on: false, timer: null, ghost: null, card: null };
        let justDropped = false;
        const clearDrop = () => lanes.querySelectorAll('.gc-su-drop').forEach(x => x.classList.remove('gc-su-drop'));
        const laneAt = (x, y) => document.elementFromPoint?.(x, y)?.closest?.('[data-lane]');
        // the copy is position: fixed inside the dialog; a dialog with a transform makes that relative to the dialog
        const origin = () => (getComputedStyle(dlg).transform !== 'none' ? dlg.getBoundingClientRect() : { left: 0, top: 0 });
        const place = () => { const o = origin(); drag.ghost.style.left = `${drag.x - o.left - drag.ghost.offsetWidth / 2}px`; drag.ghost.style.top = `${drag.y - o.top - 18}px`; };
        const endTouch = () => {
            clearTimeout(drag.timer);
            drag.ghost?.remove();
            drag.card?.classList.remove('gc-su-lifted');
            document.removeEventListener('pointermove', onMove);
            document.removeEventListener('pointerup', onUp);
            document.removeEventListener('pointercancel', endTouch);
            Object.assign(drag, { i: null, id: null, on: false, timer: null, ghost: null, card: null });
            clearDrop();
        };
        const lift = () => {
            if (drag.i === null || drag.on || !drag.card?.isConnected) return;
            const r = drag.card.getBoundingClientRect();
            const g = drag.card.cloneNode(true);
            g.classList.add('gc-su-ghost');
            g.style.width = `${r.width}px`;
            dlg.appendChild(g);
            drag.card.classList.add('gc-su-lifted');
            Object.assign(drag, { ghost: g, on: true });
            place();
            if (!drag.mouse) navigator.vibrate?.(15);
        };
        function onMove(e) {
            if (e.pointerId !== drag.id) return;
            drag.x = e.clientX; drag.y = e.clientY;
            const dx = Math.abs(drag.x - drag.x0), dy = Math.abs(drag.y - drag.y0);
            if (!drag.on) {
                if (drag.mouse ? dx + dy > 5 : (dx > 10 && dx > dy * 1.5)) lift();
                else if (!drag.mouse && dx + dy > 10) return endTouch(); // a scroll
                if (!drag.on) return;
            }
            e.preventDefault();
            place();
            clearDrop();
            laneAt(drag.x, drag.y)?.classList.add('gc-su-drop');
        }
        function onUp(e) {
            if (e.pointerId !== drag.id) return;
            if (drag.on) {
                const l = laneAt(drag.x, drag.y);
                const i = drag.i;
                justDropped = true;
                setTimeout(() => { justDropped = false; }, 0);
                endTouch();
                if (l) setSide(i, l.dataset.lane);
            } else endTouch();
        }
        lanes.addEventListener('pointerdown', (e) => {
            if (phone() || (e.pointerType === 'mouse' && e.button !== 0) || !e.isPrimary) return;
            const cd = e.target.closest?.('[data-card]');
            if (!cd || e.target.closest(INTERACTIVE)) return;
            endTouch();
            Object.assign(drag, { i: Number(cd.dataset.card), card: cd, id: e.pointerId, mouse: e.pointerType === 'mouse', x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY });
            if (!drag.mouse) drag.timer = setTimeout(lift, 250); // press and hold
            document.addEventListener('pointermove', onMove);
            document.addEventListener('pointerup', onUp);
            document.addEventListener('pointercancel', endTouch);
        });
        // while a card is carried the page must not scroll (touch), and the release is not a click
        lanes.addEventListener('touchmove', (e) => { if (drag.on) e.preventDefault(); }, { passive: false });
        lanes.addEventListener('click', (e) => { if (justDropped) { e.stopPropagation(); e.preventDefault(); } }, true);
        lanes.addEventListener('contextmenu', (e) => { if (drag.i !== null) e.preventDefault(); }); // long press: no menu
        render();

        const result = await showing;
        window.removeEventListener('resize', onResize);
        endTouch();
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
            pos: r.pos || 0, hp: r.hp, fp: r.fp, move: r.move, dr: r.dr, posture: r.posture || '',
            ...(r.holdable?.length ? { held: { ...r.held, set: true } } : {}),
        })));
        const combatants = entries.map(e => buildCombatant(e.ch, e, rules, pack));
        const fightCds = model.countdowns.filter(x => Number(x.turns) > 0).map(x => ({ text: String(x.text || '').trim() || 'Countdown', turns: x.turns, ...(x.end ? { end: true } : {}), ...(x.summon?.name?.trim() ? { summon: { name: x.summon.name.trim(), count: x.summon.count || 1 } } : {}) }));
        const title = (model.scene.trim().split(/[.\n]/)[0] || 'Combat').slice(0, 60);
        // step 2: the reaction tables of the LLM's combatants (Back returns to this setup, as it was left)
        const step = await reactionsStep(combatants, rules, pack);
        if (step === 'back') continue;
        if (!step) return;
        const st = createCombat({ title, scene: model.scene.trim(), combatants, countdowns: fightCds, rules: structuredClone(rules), pack, first: model.first, ambush: ordered || String(model.ambush).endsWith('-hidden') ? model.ambush : '', situations: model.situations, reactions: step.reactions, terrain: model.terrain });
        // the player's side starts: straight to its turn (the reactions are set, so nothing to ask the LLM yet)
        if (st.next === 'player') startPlayerTurn(st);
        openArena(st);
        return;
    }
}

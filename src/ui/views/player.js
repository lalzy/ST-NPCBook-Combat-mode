import { esc } from '../../core/text.js';
import { options, button, icon } from '../html.js';
import { reactionSentence } from '../../engine/turns.js';
import { opponents, allies, nearestOpponent } from '../../engine/geometry.js';
import { helpless } from '../../engine/state.js';
import { isStunned, conditions, conditionText, effMove } from '../../engine/effects.js';
import { INTENTS, EFFECTS, attrRoles, MODES, SIZES, DAMAGE_TYPES, rollOptions, checkTarget, weaponText, capsOf } from '../../engine/narrative.js';
import { packOf, valueText, diceLabel } from '../../engine/system.js';
import { attrName } from '../../engine/effects.js';
import { inTurn } from '../../engine/turns.js';
import { actionsOf, pool, isReady, allActionIds, effectOf, actionLabel } from '../../engine/lookup.js';
import { postureChoices, postureText, costText, postureCost } from '../../engine/posture.js';
import { formOf, shownFields, fieldLabel } from '../../engine/forms.js';
import { economyOf, leftOf, costWords, stepCost, capacity, gate } from '../../engine/economy.js';
import { locationsOn, locationList } from '../../engine/locations.js';
import { scaleMax, effectiveWeapon, activeSituations } from '../../engine/abilityRules.js';

export const FREEFORM = 'freeform';

/** Fill in sensible defaults for the action form. */
export function normalizeForm(st, form) {
  const mine = st.combatants.filter(c => c.controller === 'user' && c.status === 'ok' && inTurn(st, c));
  const ids = allActionIds(st.rules);
  const f = { action: ids.includes('attack') ? 'attack' : ids[0] || '', weapon: '', yards: '', mod: 0, ...form };
  if (!mine.some(c => c.id === f.actor)) f.actor = (mine.find(c => !c.acted) || mine[0])?.id || '';
  const actor = mine.find(c => c.id === f.actor);
  const opp = actor ? [...opponents(st, actor), ...st.combatants.filter(c => c.side !== actor.side && helpless(c))] : [];
  const mates = actor ? [actor, ...allies(st, actor), ...st.combatants.filter(c => c.side === actor.side && c.status === 'down')] : [];
  if (!opp.some(o => o.id === f.target) && !mates.some(o => o.id === f.target)) f.target = actor ? nearestOpponent(st, actor)?.id || '' : '';
  // Weapon (attack) lists inventory weapons, Ability (cast) abilities: a pick of the other kind is dropped
  const eff = effectOf(st.rules, f.action)?.effect;
  const fits = (w) => (eff === 'attack' ? !w.ability : eff === 'ability' ? !!w.ability : true);
  if (actor && f.weapon && !actor.weapons.some(w => w.name === f.weapon && fits(w))) f.weapon = '';
  // Move's +/− (toward / away): kept between this actor's actions in a turn, back to + on its next turn
  if (f.dir !== '-' || f.dirTurn !== dirTurn(st, f.actor)) { f.dir = '+'; delete f.dirTurn; }
  return f;
}

/** The turn a Move direction belongs to: the round and the actor. */
export const dirTurn = (st, actor) => `${st.round}:${actor || ''}`;

/** Move's direction toggle: + toward the target (default), − away from it. */
const dirToggle = (f) => `<button type="button" class="menu_button gc-btn gc-btn-small gc-dir" data-act="form-dir" aria-pressed="${f.dir === '-'}" title="${f.dir === '-' ? 'Away from the target (click: toward)' : 'Toward the target (click: away)'}">${f.dir === '-' ? '−' : '+'}</button>`;

export function playerView(st, form, ui = {}) {
  const mine = st.combatants.filter(c => c.controller === 'user' && c.status === 'ok' && inTurn(st, c));
  if (!mine.length) return '<p class="gc-muted">None of your combatants can act. Press Next turn.</p>';
  const f = normalizeForm(st, form);
  const actor = mine.find(c => c.id === f.actor);
  const actions = [...allActionIds(st.rules), { value: FREEFORM, label: '✎ free-form (describe it)' }];
  const free = f.action === FREEFORM;
  // changing posture (rules.postures): pick the posture, with what it costs from the one it is in
  const eff = free ? null : effectOf(st.rules, f.action);
  const posing = eff?.effect === 'posture' && !eff?.posture;
  const pChoices = posing ? postureChoices(st.rules, actor) : [];
  // the fields this action shows (rules.actionForms / the action's own form), and the optional ones behind [+]
  const fm = free ? { fields: ['target'], optional: [], labels: {} } : formOf(st.rules, f.action, eff);
  const avail = (x) => x !== 'posture' || posing; // a posture field only where a posture is picked
  fm.fields = fm.fields.filter(avail);
  const offer = (x) => avail(x) && (x !== 'location' || locationsOn(st, st.combatants.find(c => c.id === f.target)))
    && (x !== 'power' || (() => { const w = actor.weapons.find(y => y.name === f.weapon); return !!(w && scaleMax(w, actor)); })());
  const shown = shownFields(fm, f.extra);
  const more = fm.optional.filter(x => !shown.has(x) && offer(x));
  const L = (x) => esc(fieldLabel(fm, x));
  // what it costs, and whether the actor still has it (the rules' own action resources)
  const g = free ? null : actionGate(st, actor, f, eff);
  const cost = g && !g.free ? costWords(st.rules, g.cost) : '';
  const targets = [
    ...opponents(st, actor).map(o => ({ value: o.id, label: `${o.id} (${Math.abs(o.pos - actor.pos)} yd)` })),
    ...st.combatants.filter(c => c.side !== actor.side && helpless(c)).map(o => ({ value: o.id, label: `${o.id} (${o.status}, helpless) (${Math.abs(o.pos - actor.pos)} yd)` })),
    { value: actor.id, label: `${actor.id} (self)` },
    ...st.combatants.filter(c => c.side === actor.side && c.id !== actor.id && ['ok', 'down'].includes(c.status))
      .map(o => ({ value: o.id, label: `ally: ${o.id}${o.status === 'down' ? ' (down)' : ''} (${Math.abs(o.pos - actor.pos)} yd)` })),
  ];
  // memory: no pick uses what this actor used last
  const lastUsed = eff?.effect === 'ability' ? actor.lastAbility : eff?.effect === 'attack' ? actor.lastWeapon : '';
  const weapons = [{ value: '', label: shown.has('weapon') && fm.fields.includes('weapon') ? (lastUsed ? `(previous used: ${lastUsed})` : '(previous used)') : '(none)' }, ...actor.weapons.filter(w => (eff?.effect === 'attack' ? !w.ability : eff?.effect === 'ability' ? !!w.ability : true)).map(w => ({
    value: w.name,
    label: w.ability ? `✦ ${w.name} (${w.ability}) · ${w.hits === 'auto' ? 'always hits' : w.dc !== null && w.dc !== undefined ? `${w.resist} save DC ${w.dc}` : valueText(st, w.skill)}${w.cost ? ` · ${w.cost} ${pool(actor, w.resource).name}` : ''}${w.castTime > 1 ? ` · ${actor.charging?.weapon === w.name ? `casting ${actor.charging.done}/${w.castTime}` : `${w.castTime} turns to cast`}` : ''}`
      : `${w.name} · ${valueText(st, w.skill)}${isReady(st.rules, actor, w) ? '' : ' · not in hand (ready it)'}${w.shots ? ` · ${Number(w.loaded) || 0}/${w.shots} loaded` : ''}${(w.uses || []).map(u => { const p = pool(actor, u.resource); return p.max > 0 ? ` · ${u.cost} ${p.name} (${p.cur} left)` : ''; }).join('')}`,
  }))];
  // an optional field the player added can be taken off again
  const rm = (x) => (fm.fields.includes(x) ? '' : `<button type="button" class="gc-icon-btn gc-field-rm" data-act="form-rm" data-field="${x}" aria-label="Remove ${L(x)}" title="Remove">${icon('xmark')}</button>`);
  const field = {
    target: () => `<label>${L('target')}${rm('target')}<select class="text_pole" data-form="target">${options(targets, f.target)}</select></label>`,
    posture: () => `<label>${L('posture')}${rm('posture')}<select class="text_pole" data-form="posture">${options([{ value: '', label: `(now ${actor.posture?.name || '?'})` }, ...pChoices.map(x => ({ value: x.name, label: `${x.name} · ${costText(x.cost, st.rules)}` }))], f.posture || '')}</select></label>`,
    weapon: () => `<label>${L('weapon')}${rm('weapon')}<select class="text_pole" data-form="weapon">${options(weapons, f.weapon)}</select></label>`,
    yards: () => `<label>${L('yards')}${rm('yards')}${eff?.effect === 'move_toward' ? dirToggle(f) : ''}<input class="text_pole" type="number" min="0" max="${esc(effMove(actor))}" step="1" data-form="yards" value="${esc(f.yards)}" placeholder="Move ${esc(effMove(actor))}"></label>`,
    location: () => { const tg = st.combatants.find(c => c.id === f.target); return locationsOn(st, tg) ? `<label>${L('location')}${rm('location')}<select class="text_pole" data-form="location">${options([{ value: '', label: '(random)' }, ...locationList(st, tg).map(l => ({ value: l.name, label: `${l.name} (${l.mod >= 0 ? '+' : ''}${l.mod})` }))], f.location || '')}</select></label>` : ''; },
    power: () => { const w = actor.weapons.find(x => x.name === f.weapon); const max = w ? scaleMax(w, actor) : 0; if (!max) return ''; const e = effectiveWeapon(st, actor, w, Number(f.power) || 0); return `<label>${L('power')}${rm('power')}<input class="text_pole" type="number" min="0" max="${max}" step="1" data-form="power" value="${esc(f.power || 0)}" title="Extra energy: up to ${max}. Now costs ${e.cost}${e.castTime > 1 ? `, ${e.castTime} turns to cast` : ''}."></label>`; },
    mod: () => `<label>${L('mod')}${rm('mod')}<input class="text_pole" type="number" step="1" data-form="mod" value="${esc(f.mod)}"></label>`,
  };
  const order = [...fm.fields, ...fm.optional.filter(x => shown.has(x) && !fm.fields.includes(x))];
  const plus = more.length ? `
    <details class="gc-plus">
      <summary class="menu_button gc-btn gc-plus-btn" role="button" title="Add an option to this action" aria-label="Add an option">${icon('plus')}</summary>
      <div class="gc-plus-menu">${more.map(x => `<button type="button" class="menu_button gc-btn gc-btn-small" data-act="form-add" data-field="${x}">${icon('plus')} ${L(x)}</button>`).join('')}</div>
    </details>` : '';
  const doBtn = !g ? '' : g.need
    ? button('do', `${icon('hand-pointer')} ${esc(g.need)}`, { cls: 'gc-do', disabled: true })
    : !g.enough && !g.ok
      ? button('do', `${icon('ban')} ${esc(g.spentLabel)}`, { cls: 'gc-do gc-do-spent', disabled: true, title: `${actor.id} has ${g.why}. Tick "Override resource" to do it anyway.` })
      : !g.enough
        ? button('do', `${icon('triangle-exclamation')} Do it anyway`, { cls: 'gc-do gc-do-over', title: `Over the rules: ${actor.id} has ${g.why}.` })
        : button('do', `${icon('bolt')} Do it`, { cls: 'gc-primary gc-do' });

  return `
    <h3>Your turn ${mine.length > 1 ? '' : `· ${esc(actor.id)}`}</h3>
    ${resourceBar(st, actor)}
    <div class="gc-form gc-action-form">
      ${mine.length > 1 ? `<label>Who<select class="text_pole" data-form="actor">${options(mine.map(c => ({ value: c.id, label: `${c.id}${c.acted ? ' (acted)' : ''}` })), f.actor)}</select></label>` : ''}
      <label>Action<select class="text_pole" data-form="action">${options(actions.map(a => actionOption(st, actor, a)), f.action)}</select></label>
      ${free ? field.target() : `${order.map(x => field[x]?.() || '').join('')}
      ${plus}
      ${cost ? `<span class="gc-muted gc-small gc-cost">Costs ${esc(cost)}</span>` : ''}
      ${doBtn}`}
    </div>
    ${g && !g.enough ? overrideBox(actor, g) : ''}
    ${free ? freeformView(st, f, actor, ui) : ''}
    ${actor.posture ? `<p class="gc-muted gc-small">${esc(actor.id)} is ${esc(postureText(actor))}.</p>` : ''}
    ${isStunned(actor) ? `<p class="gc-warn-text gc-small">${esc(actor.id)} is stunned and can't act this turn (${esc(conditions(actor).map(conditionText).join(', '))}).</p>` : ''}
    ${actor.inHand && (actor.inHand.primary || actor.inHand.off) ? `<p class="gc-muted gc-small">In hand: ${esc([actor.inHand.primary, actor.inHand.off ? `${actor.inHand.off} (${actor.handLabels?.off || 'off-hand'})` : ''].filter(Boolean).join(', '))}.</p>` : ''}
    ${skipBox(st)}
    ${situationsBox(st)}
    ${reactionsBox(st)}`;
}

/** The fields of the player's action form in use (main + added optional ones), as a Set. */
export function stepFields(st, f) {
  const eff = effectOf(st.rules, f.action);
  const form = formOf(st.rules, f.action, eff);
  if (!(eff?.effect === 'posture' && !eff?.posture)) { form.fields = form.fields.filter(x => x !== 'posture'); form.optional = form.optional.filter(x => x !== 'posture'); }
  return shownFields(form, f.extra);
}

/**
 * What the chosen action costs `actor`, and whether it can be paid: { cost, free, ok, enough, why, spentLabel, need }.
 * enough: the rules' action resources cover it · ok: it may be done (enough, or "override resource" ticked this turn) ·
 * need: something to pick first (a posture).
 */
export function actionGate(st, actor, f, eff = effectOf(st.rules, f.action)) {
  if (!eff) return null;
  let cost;
  if (eff.effect === 'posture') {
    const to = eff.posture || f.posture;
    if (!to) return { free: true, ok: false, enough: true, need: 'Pick a posture' };
    cost = postureCost(st.rules, actor.posture?.name || '', to);
  } else {
    const wName = f.weapon || (eff.effect === 'ability' ? actor.lastAbility : eff.effect === 'attack' ? actor.lastWeapon : '');
    const w = ['attack', 'ability'].includes(eff.effect)
      ? (wName ? actor.weapons.find(x => x.name === wName) : actor.weapons.find(x => (eff.effect === 'ability' ? x.ability : !x.ability)))
      : null;
    cost = stepCost(st.rules, eff, actor, w);
  }
  const r = gate(st.rules, actor, cost);
  const kinds = r.spent.length ? r.spent : [];
  const spentLabel = r.never ? 'Not allowed' : economyOf(st.rules).legacy ? 'Action spent' : kinds.length ? `${kinds.map(k => k[0].toUpperCase() + k.slice(1)).join(' + ')} spent` : 'Not enough left';
  return { cost, free: !!r.free, ok: r.ok, enough: r.ok && !r.why, why: r.why || '', spentLabel };
}

/** The action menu: each action with what it costs, and marked when the actor can't pay for it now. */
function actionOption(st, actor, a) {
  const id = typeof a === 'string' ? a : a.value;
  if (id === FREEFORM) return a;
  const eff = effectOf(st.rules, id);
  const name = actionLabel(st.rules, id);
  if (!eff || eff.effect === 'posture') return { value: id, label: name };
  const probe = eff.effect === 'ability'
    ? (actor.weapons.find(w => w.ability === 'spell') || actor.weapons.find(w => w.ability) || null)
    : null;
  const r = gate(st.rules, actor, stepCost(st.rules, eff, actor, probe));
  return { value: id, label: r.why ? `${name} · ${r.never ? 'not allowed' : `no ${r.spent.join(' + ')} left`}` : name };
}

/** The actor's action resources this turn (the rules' economy kinds): what is left of each, spent ones marked. */
function resourceBar(st, actor) {
  const cap = capacity(st.rules, actor);
  const left = leftOf(st.rules, actor);
  const legacy = economyOf(st.rules).legacy;
  const pills = Object.keys(cap).map(k => {
    const n = Math.max(0, left[k]);
    const out = n <= 0;
    return `<span class="gc-res${out ? ' gc-res-spent' : ''}" title="${esc(`${n} of ${cap[k]} ${k} left this turn`)}">${icon(out ? 'circle-xmark' : 'circle-check')} <b>${esc(k)}</b> ${n}/${esc(cap[k])}${out ? ' · spent' : ''}</span>`;
  }).join('');
  const over = actor.overrideUse ? `<span class="gc-res gc-res-over">${icon('triangle-exclamation')} override on</span>` : '';
  return `<div class="gc-resbar" aria-label="${esc(`${actor.id}'s actions this turn`)}"><span class="gc-muted gc-small">${legacy ? 'Actions' : 'Left this turn'}</span>${pills}${over}</div>`;
}

/** "Override resource": the player may go over the rules' economy, for this turn only. */
function overrideBox(actor, g) {
  return `
    <label class="gc-override${actor.overrideUse ? ' gc-override-on' : ''}">
      <input type="checkbox" data-override="${esc(actor.id)}"${actor.overrideUse ? ' checked' : ''}>
      ${icon('triangle-exclamation')} <span><b>Override resource</b> · ${esc(actor.id)} has ${esc(g.why)}. Tick to do it anyway (this turn only).</span>
    </label>`;
}

/** Let time pass while someone concentrates on a long cast (rules.skipTurnsMax). */
function skipBox(st) {
  const max = Number(st.rules.skipTurnsMax) || 0;
  const casting = st.combatants.filter(c => c.status === 'ok' && c.charging);
  if (!max || !casting.length) return '';
  return `
    <div class="gc-row-end gc-skip">
      <span class="gc-grow gc-small">${esc(casting.map(c => `${c.id} is casting ${c.charging.weapon} (${c.charging.done} turns so far)`).join(' · '))}. Let turns pass with nobody else acting:</span>
      <input class="text_pole gc-yd" type="number" min="1" max="${max}" step="1" data-form="skip" value="${esc(Math.min(max, 10))}" aria-label="Turns to let pass">
      ${button('skip', `${icon('forward')} Let time pass`, { cls: 'gc-btn-small' })}
    </div>`;
}

/** Fight-wide situations from the rules (weather, mana…): switch them on and off. */
export function situationsBox(st) {
  const all = st.rules.situations || [];
  if (!all.length) return '';
  const on = activeSituations(st).map(x => x.name);
  return `
    <div class="gc-situations gc-small"><b>Situation</b>
      ${all.map(x => `<button type="button" class="menu_button gc-btn-small${on.includes(x.name) ? ' gc-primary' : ''}" data-act="situation" data-name="${esc(x.name)}" title="${esc(x.text)}" aria-pressed="${on.includes(x.name)}">${esc(x.name)}</button>`).join('')}
    </div>`;
}

function reactionsBox(st) {
  if (!st.reactions.length) return '<p class="gc-muted gc-small">No reactions planned. The LLM\'s combatants use their best defense when attacked.</p>';
  return `
    <div class="gc-reactions">
      <b>Reactions the LLM planned for this turn</b>
      <div class="gc-muted gc-small">They fire on their own while you act, without asking the LLM again.</div>
      ${st.reactions.map((r, i) => `
        <div class="gc-reaction${r.fired ? ' gc-off' : ''}">
          <span>${esc(reactionSentence(r, st))}</span>${r.fired ? ' <span class="gc-muted">(used)</span>' : ''}
          <button type="button" class="gc-icon-btn" data-act="rm-reaction" data-i="${i}" aria-label="Remove reaction">${icon('xmark')}</button>
        </div>`).join('')}
    </div>`;
}

/** Free-form action: the player's words, then the check the engine worked out, editable before the roll. */
function freeformView(st, f, actor, ui) {
  const ck = ui.check && ui.check.actor === actor.id ? ui.check : null;
  const ask = `
    <label class="gc-block">What do you do? <small class="gc-muted">e.g. "I demand it surrender", "I tie it up with my rope", "I kick sand in its eyes"</small>
      <textarea class="text_pole" rows="2" data-form="text" placeholder="Describe the action in your own words">${esc(f.text || '')}</textarea>
    </label>
    <div class="gc-row-end">${button('nar-check', `${icon('scale-balanced')} Work out the check`, { cls: ck ? '' : 'gc-primary' })}</div>`;
  if (!ck) return ask;
  const t = ck.target ? st.combatants.find(c => c.id === ck.target) : null;
  const total = checkTarget(ck);
  const pack = packOf(st);
  const { situation: SITUATION_LIMIT, judge: LLM_MOD_LIMIT } = capsOf(ck);
  const rolls = rollOptions(actor, st).map(o => ({ value: o.name, label: `${o.name} ${valueText(st, o.value)}${o.kind === 'skill' ? '' : ' (attribute)'}` }));
  if (ck.roll && !rolls.some(r => r.value === ck.roll.name)) rolls.unshift({ value: ck.roll.name, label: `${ck.roll.name} ${valueText(st, ck.roll.value)}` });
  const rollLine = pack.test === 'under'
    ? `Roll ${diceLabel(pack)}: ${total} or less`
    : `Roll ${diceLabel(pack)} ${valueText(st, total)}${ck.mode === 'attack' ? ` vs ${t ? `${t.id}'s ` : ''}${pack.defense.model === 'passive' ? pack.defense.passiveName : pack.labels.target}` : ` vs ${pack.labels.target} ${pack.checks.normal}`}`;
  const sit = ck.mods.filter(m => !m.free);
  const extra = ck.mods.filter(m => m.free);
  const mine = extra.find(m => m.user);
  const sitSum = sit.filter(m => m.on).reduce((n, m) => n + (Number(m.value) || 0), 0);
  const modRow = (m, i) => `
    <div class="gc-ff-mod${m.on ? '' : ' gc-off'}">
      <input type="checkbox" data-chk="mod-on" data-i="${i}"${m.on ? ' checked' : ''} aria-label="Use this modifier">
      <input class="text_pole gc-yd" type="number" step="1" data-chk="mod-val" data-i="${i}" value="${esc(m.value)}" aria-label="Modifier">
      <span>${esc(m.label)}</span>
    </div>`;
  return `${ask}
    <div class="gc-ff-check">
      <div class="gc-ff-head"><b>The check</b> <span class="gc-muted gc-small">· change anything, then roll</span></div>
      <div class="gc-form">
        <label>Resolve as<select class="text_pole" data-chk="mode">${options(Object.entries(MODES).map(([id, label]) => ({ value: id, label })), ck.mode)}</select></label>
        ${ck.mode === 'contest' || ck.mode === 'check' ? `<label>Trying to<select class="text_pole" data-chk="intent">${options(Object.entries(INTENTS).filter(([id]) => id !== 'improvised').map(([id, x]) => ({ value: id, label: x.label })), ck.intent)}</select></label>` : ''}
        ${ck.mode !== 'narrative' ? `<label>${esc(actor.id)} rolls<select class="text_pole" data-chk="roll">${options(rolls, ck.roll?.name)}</select></label>` : ''}
        ${ck.mode === 'contest' ? `<label>${t ? `${esc(t.id)} resists with` : 'Resisted by'}<select class="text_pole" data-chk="resist">${options([{ value: '', label: 'nothing (no resistance roll)' }, ...attrRoles(pack).map(a => ({ value: a, label: attrName(t || actor, a, pack) }))], ck.resist?.role || '')}</select></label>` : ''}
        ${ck.mode === 'contest' || ck.mode === 'check' ? `<label>If it works<select class="text_pole" data-chk="effect">${options(Object.entries(EFFECTS).filter(([id]) => id !== 'damage').map(([id, label]) => ({ value: id, label })), ck.effect)}</select></label>` : ''}
      </div>
      ${ck.mode === 'attack' && ck.weapon ? `
        <div class="gc-form">
          <label>Object<input class="text_pole" type="text" data-chk="object" value="${esc(ck.weapon.object)}"></label>
          <label>Used<select class="text_pole" data-chk="thrown">${options([{ value: 'yes', label: 'thrown' }, { value: 'no', label: 'swung / hand-held' }], ck.weapon.ranged ? 'yes' : 'no')}</select></label>
          <label>Size<select class="text_pole" data-chk="size">${options(Object.entries(SIZES).map(([id, x]) => ({ value: id, label: x.label })), ck.weapon.size)}</select></label>
          <label>Damage<span class="gc-row"><input class="text_pole gc-yd" type="number" min="1" max="3" data-chk="dn" value="${esc(ck.weapon.damage.n)}" aria-label="Dice">d<input class="text_pole gc-yd" type="number" min="-4" max="4" data-chk="dadd" value="${esc(ck.weapon.damage.add)}" aria-label="Plus"><select class="text_pole" data-chk="dtype" aria-label="Damage type">${options(Object.keys(DAMAGE_TYPES), ck.weapon.type)}</select></span></label>
        </div>
        <div class="gc-muted gc-small">${esc(weaponText(ck.weapon))} · damage from size and ${esc(actor.id)}'s ${esc(attrName(actor, 'strength', pack))}, at most 3 dice ±4</div>` : ''}
      ${ck.mode === 'narrative' ? '' : `<div class="gc-sub">Situation <span class="gc-muted gc-small">· common-sense modifiers, capped at ±${SITUATION_LIMIT} in total${sitSum !== Math.max(-SITUATION_LIMIT, Math.min(SITUATION_LIMIT, sitSum)) ? ` (now ${sitSum > 0 ? '+' : ''}${sitSum}, so capped)` : ''}</span></div>
        ${ck.mods.map((m, i) => (m.free ? '' : modRow(m, i))).join('') || '<div class="gc-muted gc-small">Nothing in the situation helps or hurts.</div>'}
        ${extra.filter(m => !m.user).map(m => modRow(m, ck.mods.indexOf(m))).join('')}
        <div class="gc-ff-mod"><span class="gc-muted">Your own modifier</span> <input class="text_pole gc-yd" type="number" step="1" data-chk="free" value="${esc(mine?.value ?? 0)}" aria-label="Your own modifier"></div>`}
      ${ck.notes.map(n => `<div class="gc-muted gc-small">${icon('circle-info')} ${esc(n)}</div>`).join('')}
      ${ui.judgeError ? `<div class="gc-flag gc-flag-error">${icon('triangle-exclamation')} ${esc(ui.judgeError)}</div>` : ''}
      ${ck.blocked ? `<div class="gc-flag gc-flag-error">${icon('triangle-exclamation')} ${esc(ck.blocked)}</div>` : ''}
      <div class="gc-row-end">
        <span class="gc-grow"><b>${ck.auto ? 'No roll needed' : esc(rollLine)}</b>${ck.resist && !ck.auto ? `<span class="gc-muted gc-small"> · then ${esc(t?.id || 'the target')} resists with ${esc(ck.resist.name)} ${esc(valueText(st, ck.resist.value))} and must beat your margin</span>` : ''}${ck.mode === 'attack' ? `<span class="gc-muted gc-small"> · then ${esc(t?.id || 'the target')} defends as usual, and a hit deals ${esc(ck.weapon.damage.n)}d6${ck.weapon.damage.add ? esc((ck.weapon.damage.add > 0 ? '+' : '') + ck.weapon.damage.add) : ''} ${esc(ck.weapon.type)}</span>` : ''}</span>
        ${button('nar-judge', ui.judging ? `${icon('spinner fa-spin')} Asking…` : `${icon('wand-magic-sparkles')} Ask the LLM to judge`, { disabled: !!ui.judging, title: `The LLM picks the roll and adds one modifier (at most ±${LLM_MOD_LIMIT}). The engine still rolls.` })}
        ${button('nar-cancel', 'Cancel')}
        ${button('nar-roll', ck.mode === 'narrative' ? `${icon('feather')} Do it` : `${icon('dice')} Roll`, { cls: 'gc-primary', disabled: !!ck.blocked })}
      </div>
    </div>`;
}

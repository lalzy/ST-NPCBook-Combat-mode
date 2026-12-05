import { packOf } from '../engine/system.js';
import { defenseNumber, isStowed } from '../engine/resolve.js';
import { dist, opponents, inReach } from '../engine/geometry.js';
import { collect } from '../engine/hooks.js';
import { poolText, fpText, countsUp, allActionIds, describeWeapon, weaponsOnly, abilitiesOnly, canAfford, actionsOf, heldOn, findWeapon, POSTURE_ACTION } from '../engine/lookup.js';
import { conditions, conditionText, liveConditionTexts, helpfulOf } from '../engine/effects.js';
import { posturesOn, postureChoices, postureText, costText } from '../engine/posture.js';
import { locationsOn, locationList } from '../engine/locations.js';
import { macroSummary, formOf } from '../engine/homebrew.js';
import { economyOf, leftText, costWords, economyCostsText } from '../engine/economy.js';
import { handsMode, handsFor } from '../engine/held.js';
import { effectiveWeapon, activeSituations } from '../engine/abilityRules.js';
import { countdownTexts } from '../engine/scenario.js';
import { zoneTexts } from '../engine/area.js';

export const DEFAULT_SYSTEM_PROMPT = `You control one side in a turn-based combat. A rules engine does every dice roll and calculation; you only decide what your combatants try to do, and you narrate.
Reply in exactly this format and nothing else:
NARRATION:
<2-4 vivid sentences about the turn that just resolved. Stay consistent with the engine results; never invent numbers or extra outcomes.>
PLAN:
- <actor_id> <action> <target_id> with <weapon or ability> <yards> yd
  (target, weapon and yards are optional)
  (to back off without fleeing: "<actor_id> move away from <target_id> <yards> yd")
  (abilities: "<actor_id> cast <ability name> at <target_id>"; heal / buff abilities may target your own combatants;
   an ability with charges hits one target per charge: "<actor_id> cast <ability name> at <target_id>, <target_id>, …")
Example reply (ids, weapons and abilities are made up: use the ones listed in the prompt):
NARRATION:
The goblin snarls and lunges while the archer draws back her bowstring.
PLAN:
- goblin#1 move bob 5 yd
- goblin#1 attack bob with Spear
- archer cast Light-ray at goblin#2
Write every line exactly like this: no square brackets.
You may play combatants on BOTH sides: enemies (marked YOURS) and allies of the player (marked YOURS · ALLY). Play each one in earnest for its own side: allies fight the enemy side with full effort, enemies fight the player's side. Never attack a combatant's own side. Bystanders are present but not fighting: never target them.
Tactics: give every combatant you play its best useful action each turn. Prefer an attack or offensive ability listed under "can hit now"; casters cast their offensive spells from range instead of waiting. Move closer only when nothing is in reach.
Write PLAN steps only when your side acts next; they run in the order you list them. Your combatants' reactions (defenses and the like) are set before the fight and the engine fires them by itself: never write them. Use only the ids, actions, weapons and abilities listed. Abilities (spells, psionics, powers…) do what their description says (damage, heal, buff, debuff, stun, disarm…); ones with a cost (FP, mana, slots…) need it. A combatant gets one attack, ability or skill use a turn (more when it shows "N actions a turn") and moving is free, unless an [Action economy] line says otherwise. Stunned combatants lose their action; a disarmed one can "ready" to pick its weapon up. When an ability has no automatic effect, the engine only reports whether it worked and you narrate the result. When the story sets a new deadline (reinforcements in 3 rounds, the fuse burns down), add one line to NARRATION: [countdown 3: guards arrive | summon Guard 2], [countdown 4: the bomb goes off | end] (the fight ends then) or [countdown 2: the bridge collapses] (you narrate it); the engine counts it down and enforces it.`;

/** The user-turn prompt: situation, last results, allowed vocabulary. */
export function buildPrompt(st) {
    const econ = economyOf(st.rules);
    const L = [];
    L.push(`[Scene] ${st.scene || st.title}`);
    if (st.terrain) L.push(`[Terrain] ${terrainLine(st)}`);
    const turn = Array.isArray(st.turnIds) ? st.turnIds : null; // turn order: only these act now
    L.push(`[Round ${st.round}] Acting next: ${st.next === 'enemy'
        ? (turn ? `YOUR combatants ${turn.join(', ')} (turn order: no others act now) → write NARRATION and PLAN for them only` : 'YOUR side → write NARRATION and PLAN')
        : `the other side${turn ? ` (${turn.join(', ')})` : ''} → write NARRATION only (no PLAN)`}`);
    const story = st.transcript.filter(t => t.who === 'narrator').slice(-2).map(t => t.text);
    if (story.length) L.push(`[Story so far] ${story.join(' ')}`);
    L.push('[What just happened]');
    L.push(...(st.lastResults.length ? st.lastResults.map(x => `- ${x}`) : ['- Combat is starting.']));
    const llmAllies = st.combatants.some(c => c.controller === 'llm' && c.side === 'player');
    const groups = [
        ['player', llmAllies ? "[Player's side] foes: the enemy side. The player acts for their own characters; you play the ones marked YOURS · ALLY." : "[Player's side] your opponents"],
        ['enemy', "[Enemy side] YOURS. Foes: the player's side."],
    ];
    for (const [side, head] of groups) {
      L.push(head);
      for (const c of st.combatants.filter(x => x.side === side)) {
        // enemies you play: YOURS · allies you play: YOURS · ALLY · the player's own: the player acts / opponent
        const mine = c.controller === 'llm'
            ? (c.side === 'player' ? 'YOURS · ALLY of the player' : 'YOURS')
            : (c.side === 'player' ? (llmAllies ? 'the player acts' : 'opponent') : 'enemy side, played by the player');
        const far = opponents(st, c).map(o => `${o.id} ${dist(c, o)} yd`).join(', ');
        // a resource that counts up (rules.countUp) reads "Fatigue 6/15 used": past the maximum it passes out (rules.fatigue)
        const up = (name) => (countsUp(st.rules, name, c) ? ' used' : '');
        const res = [c.maxFp > 0 ? `${fpText(st.rules, c)}${up(c.fpName || 'FP')}` : '', ...(c.pools || []).filter(p => p.max > 0).map(p => `${poolText(st.rules, p.name, p.cur, p.max, c)}${up(p.name)}`)].filter(Boolean).join(' · ');
        L.push(`- ${c.id} (${c.name}) · ${mine} · ${c.status} · HP ${c.hp}/${c.maxHp}${res ? ` · ${res}` : ''} · Move ${c.move} · ${armorText(st, c)}${econ.legacy ? (actionsOf(c) > 1 ? ` · ${actionsOf(c)} actions a turn` : '') : ` · actions left: ${leftText(st.rules, c)}`}`);
        const weapons = weaponsOnly(c);
        const abilities = abilitiesOnly(c);
        if (weapons.length) L.push(`  weapons: ${weapons.map(describeWeapon).join('; ')}`);
        if (abilities.length) L.push(`  abilities: ${abilities.map(describeWeapon).join('; ')}`);
        const conds = [...conditions(c).map(conditionText), ...liveConditionTexts(c)];
        if (conds.length) L.push(`  conditions: ${conds.join(', ')}`);
        if (c.posture) {
            const ch = c.controller === 'llm' && c.status === 'ok' ? postureChoices(st.rules, c) : [];
            L.push(`  posture: ${postureText(c)}${ch.length ? ` · can change to ${ch.map(x => `${x.name} (${costText(x.cost, st.rules)})`).join(', ')}` : ''}`);
        }
        if (macroSummary(c)) L.push(`  home-brew: ${macroSummary(c)}`);
        if ((c.disarmed || []).length) L.push(`  dropped: ${c.disarmed.map(x => x.weapon.name).join(', ')}`);
        if (heldOn(st.rules)) {
            const readyAct = (st.rules.actions || []).find(a => a.effect === 'ready');
            const inHand = handsMode(st.rules) && c.inHand
                ? [c.inHand.primary ? `${c.inHand.primary} (${c.handLabels?.primary || 'primary hand'}${handsFor(c, c.inHand.primary) === 2 ? ', two-handed' : ''})` : '', c.inHand.off ? `${c.inHand.off} (${c.handLabels?.off || 'off-hand'})` : ''].filter(Boolean).join(', ')
                : (c.held || []).join(', ');
            const quick = weaponsOnly(c).filter(w => w.hb?.ready).map(w => `${w.name} (quick draw: ${costWords(st.rules, w.hb.ready.cost)}${w.hb.ready.roll ? ` after a ${w.hb.ready.roll.stat} roll, failing costs ${costWords(st.rules, w.hb.ready.onFailure)}` : ''})`);
            L.push(`  in hand: ${inHand || 'nothing'} (only these attack and parry; ${readyAct ? `others need "${readyAct.id}" first, which costs ${econ.legacy ? 'the action' : costWords(st.rules, econ.costs?.ready ?? 'free')}` : 'nothing else can be taken in hand'}${stowedText(st, c, econ)}${quick.length ? `; ${quick.join('; ')}` : ''})`);
        }
        const reloadAct = (st.rules.actions || []).find(a => a.effect === 'reload');
        const empty = weaponsOnly(c).filter(w => w.shots).map(w => `${w.name} ${Number(w.loaded) || 0}/${w.shots} loaded${!(Number(w.loaded) > 0) ? ` (empty: it can't shoot until reloaded${reloadAct ? ` with "${reloadAct.id}"` : ''}, ${w.reload} turn${w.reload === 1 ? '' : 's'})` : ''}`);
        // ammo types: what each weapon is loaded with, and what else it could load
        for (const w of weaponsOnly(c).filter(x => x.ammo)) {
            const others = w.ammo.choices.filter(x => x.item !== w.ammo.item).map(x => `${x.item} (${(c.pools || []).find(p => p.name === x.item)?.cur ?? 0})`);
            empty.push(`${w.name} loaded with ${w.ammo.item || `no ${w.ammo.type}`}${others.length ? `; "${reloadAct?.id || 'reload'}" can load ${others.join(', ')}` : ''}`);
        }
        if (empty.length) L.push(`  ammo: ${empty.join('; ')}`);
        if (c.charging) L.push(`  casting: ${c.charging.weapon} (${c.charging.done}/${(() => { const w = findWeapon(c, c.charging.weapon); return w ? effectiveWeapon(st, c, w, c.charging.power).castTime : '?'; })()} turns; "cast" again to go on, anything else gives it up)`);
        if ((c.charges || []).length) L.push(`  held ready: ${c.charges.map(x => x.weapon).join(', ')} (use it again to deliver it)`);
        const wounds = Object.entries(c.wounds || {}).filter(([, x]) => x.state).map(([k, x]) => `${k} ${x.state}`);
        if (wounds.length) L.push(`  wounds: ${wounds.join(', ')}`);
        if (formOf(c).phase) L.push(`  phase: ${formOf(c).phase} (only things that reach this phase affect it${formOf(c).affects.length ? `; it affects ${formOf(c).affects.join(', ')}` : ''})`);
        if (c.fatigue?.bands?.length) L.push(`  fatigue: ${c.fatigue.bands.join(', ')}`);
        if (c.shape) { const rv = (st.rules.actions || []).find(a => a.effect === 'revert'); L.push(`  transformed: a ${c.shape.race} (its own traits, abilities and items are gone until it changes back${rv ? `; "${rv.id}" changes back at no cost` : ''})`); }
        if (formOf(c).body && locationsOn(st, c)) L.push(`  body: ${locationList(st, c).map(l => `${l.name} ${l.mod >= 0 ? '+' : ''}${l.mod}`).join(', ')}`);
        const used = Object.entries(c.defUsed || {}).filter(([, n]) => n > 0).map(([k]) => k);
        if (used.length && packOf(st).defense.perTurn && Object.keys(packOf(st).defense.perTurn).length) L.push(`  used this turn: ${used.join(', ')}`);
        if (c.defenses.length && !noDefenseRolls(st)) L.push(`  defenses: ${c.defenses.map(d => d.name).join(', ')}`);
        if (far && c.status === 'ok') L.push(`  distance: ${far}`);
        if (c.controller === 'llm' && c.status === 'ok') L.push(`  can hit now: ${canHitNow(st, c)}`);
      }
    }
    if (st.countdowns?.length) L.push(`[Countdowns] ${countdownTexts(st).join('; ')}. The engine counts these down at the end of each round and makes them happen; narrate toward them.`);
    if (st.zones?.length) L.push(`[Zones] ${zoneTexts(st).join('; ')}. Anyone inside at the end of a round is hit by it (friend or foe).`);
    L.push(`[Actions] ${allActionIds(st.rules).map(id => { const a = (st.rules.actions || []).find(x => x.id === id); const e = a?.effect === 'attack' ? 'an inventory weapon' : a?.effect === 'ability' ? (a.kinds?.length ? `an ability: ${a.kinds.join(' / ')}` : a.notKinds?.length ? `an ability that is not a ${a.notKinds.join(' / ')}` : 'an ability') : ''; return e ? `${id} (${e})` : id; }).join(', ')}`);
    if (!econ.legacy) L.push(`[Action economy] each turn: ${econ.kinds.map(k => `${k.per} ${k.name}`).join(', ')} (extra actions are ${econ.extra || econ.kinds[0].name}). Costs: ${economyCostsText(st.rules)}.${Object.entries(econ.uses || {}).filter(([, v]) => v.length).map(([k, v]) => ` A ${k} cost can be paid with ${v.join(' or ')} when no ${k} is left.`).join('')} Steps that can't be paid are skipped.`);
    if (posturesOn(st.rules)) L.push(`[Postures] ${st.rules.postures.list.map(p => `${p.name}${p.words.length ? ` (${p.words.join(', ')})` : ''}`).join('; ')}. Change with "${POSTURE_ACTION} <posture>" (e.g. "goblin ${POSTURE_ACTION} ${st.rules.postures.list[0].name}") or the words in brackets; what it costs is shown on each combatant.`);
    const modes = (st.rules.actions || []).filter(a => a.effect === 'maneuver').map(maneuverText);
    if (modes.length) L.push(`[Action modes] ${modes.join('; ')}`);
    const lim = packOf(st).defense.perTurn || {};
    if (Object.keys(lim).length) L.push(`[Defense limits] each defense a turn: ${Object.entries(lim).map(([k, n]) => `${k} ${n}×`).join(', ')}${Number(st.rules.attacksPerWeapon) ? ` · each weapon attacks ${st.rules.attacksPerWeapon}× a turn` : ''}`);
    if (locationsOn(st)) { const list = locationList(st).length ? locationList(st) : Object.values(st.rules.bodies || {}).find(b => b.list?.length)?.list || []; L.push(`[Hit locations] aim an attack with "at <location>" (e.g. "goblin attack bob at ${list[0]?.name || 'torso'} with Axe"); unaimed hits land at random.${locationList(st).length ? ` ${locationList(st).map(l => `${l.name} ${l.mod >= 0 ? '+' : ''}${l.mod}`).join(', ')}` : ''} Combatants with their own body list it.`); }
    const sit = activeSituations(st);
    if (sit.length) L.push(`[Situation] ${sit.map(x => `${x.name}${x.text ? `: ${x.text}` : ''}`).join('; ')}`);
    // other extensions add their own lines (a grid's map, terrain…)
    L.push(...collect('prompt', st).map(String));
    if (st.combatants.some(c => c.weapons.some(w => w.hb?.scale))) L.push('[Power] abilities that list "power 0-N" can spend more for more effect: add "power <n>" to the step, e.g. "mage cast Fireball at orc power 2"');
    return L.join('\n');
}

const noDefenseRolls = (st) => packOf(st).defense.model === 'passive';

/** "DR 2" (armor soaks damage) or "AC 15" (attacks must reach it). */
/** Weapons its sheet has put away (in the pack): what readying them costs, when the rules make it differ. */
function stowedText(st, c, econ) {
    const away = weaponsOnly(c).filter(w => !w.hb?.ready && isStowed(c, w)).map(w => w.name);
    if (!away.length) return '';
    const cost = econ.legacy ? null : econ.costs?.ready_stowed;
    return `; put away: ${away.join(', ')}${cost !== undefined && cost !== null ? ` (readying one costs ${costWords(st.rules, cost)})` : ''}`;
}

function armorText(st, c) {
    const p = packOf(st);
    if (p.defense.model === 'passive') return `${p.defense.passiveName} ${defenseNumber(st, c)}`;
    return `DR ${c.dr}`;
}

/** Attacks and offensive abilities that reach a foe right now, so the LLM sees its real options. */
function canHitNow(st, c) {
    const foes = opponents(st, c);
    const out = [];
    for (const w of c.weapons) {
        if (w.ability && helpfulOf(w)) continue;
        if (!canAfford(c, w, st)) continue;
        const hit = foes.filter(f => inReach(c, w, f));
        if (hit.length) out.push(`${w.ability ? `cast ${w.name}` : w.name} → ${hit.map(f => `${f.id} (${dist(c, f)} yd)`).join(', ')}`);
    }
    return out.length ? out.join('; ') : 'nothing in reach: move closer, or ready / aim';
}

// ── closing narration (when the fight is over) ─────────────────────────

export const FINALE_SYSTEM_PROMPT = `A turn-based fight just ended. A rules engine resolved every action; you narrate how it ended, for an ongoing story.
Reply in exactly this format and nothing else:
NARRATION:
<3-5 vivid sentences narrating the final exchange listed under [Final turn], in order, including every action by allies and the blow or event that ended the fight. Stay consistent with the engine results; never invent numbers or extra outcomes.>
RECAP:
<2-4 sentences in past tense summing up the whole fight for the story: who fought, the turning points, how it ended and who is hurt.>`;

/** Everything the closing narration needs: the story so far, the final turn's engine results and the outcome. */
export function buildFinalePrompt(st) {
    const L = [`[Scene] ${st.scene || st.title}`, ...(st.terrain ? [`[Terrain] ${terrainLine(st)}`] : []), `[Rounds] ${st.round}`];
    const story = st.transcript.filter(t => t.who === 'narrator').map(t => t.text);
    if (story.length) L.push('[Story so far]', ...story);
    const final = st.finaleTurn?.length ? st.finaleTurn : st.turnLog;
    L.push('[Final turn]', ...(final.length ? final.map(x => `- ${x}`) : ['- (no engine results recorded)']));
    L.push('[Outcome]');
    for (const c of st.combatants) {
        const side = c.side === 'enemy' ? 'enemy side' : c.controller === 'user' ? "player's side" : 'ally of the player';
        L.push(`- ${c.name} (${c.id}) · ${side} · ${c.status === 'ok' ? 'standing' : c.status} · HP ${c.hp}/${c.maxHp}`);
    }
    if (st.endedBy) L.push(`[How it ended] ${st.endedBy}. Narrate this as what ends the fight.`);
    if (st.countdowns?.length) L.push(`[Countdowns still running] ${countdownTexts(st).join('; ')}`);
    return L.join('\n');
}

/** NARRATION / RECAP sections; text without headers is all narration. */
export function parseFinale(text) {
    const raw = String(text || '').replace(/\r/g, '').trim();
    const sec = { narration: [], recap: [] };
    let cur = 'narration';
    for (const line of raw.split('\n')) {
        const h = /^[\s#*_>-]*(narration|narrative|recap|summary)[\s*_]*:[\s*_]*(.*)$/i.exec(line);
        if (h) { cur = /^(recap|summary)/i.test(h[1]) ? 'recap' : 'narration'; if (h[2].trim()) sec[cur].push(h[2]); }
        else sec[cur].push(line);
    }
    return { narration: sec.narration.join('\n').trim(), recap: sec.recap.join('\n').trim() };
}

/** An action mode in a few words: "feint: contest weapon vs defense; target defense -{MARGIN}". */
function maneuverText(a) {
    const mods = (m) => Object.entries(m || {}).filter(([k]) => !['uses'].includes(k)).map(([k, v]) => (k === 'noDefense' ? 'no defense' : `${k} ${/^[-+]/.test(String(v)) ? v : `+${v}`}`)).join(', ');
    return [a.id, a.contest ? `contest ${a.contest.stat} vs ${a.contest.vs}` : '', a.self ? `self ${mods(a.self)}` : '', a.target ? `target ${mods(a.target)}` : '', a.then === 'attack' ? 'then attacks' : ''].filter(Boolean).join(' · ');
}

/** The fight's terrain (rules.terrains) as the LLM reads it: its name, and its text when it has one. */
function terrainLine(st) {
    const T = (st.rules?.terrains?.list || []).find(x => x.name === st.terrain);
    return T?.text ? `${st.terrain}: ${T.text}` : st.terrain;
}

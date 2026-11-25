import { DEFENSES, TRIGGER_IDS } from '../core/constants.js';
import { packOf } from '../engine/system.js';
import { defenseNumber } from '../engine/resolve.js';
import { dist, opponents, inReach } from '../engine/geometry.js';
import { allActionIds, describeWeapon, weaponsOnly, abilitiesOnly, canAfford } from '../engine/lookup.js';
import { conditions, conditionText, aimOf, fxOf } from '../engine/effects.js';

export const DEFAULT_SYSTEM_PROMPT = `You control one side in a turn-based combat. A rules engine does every dice roll and calculation; you only decide what your combatants try to do, and you narrate.
Reply in exactly this format and nothing else:
NARRATION:
<2-4 vivid sentences about the turn that just resolved. Stay consistent with the engine results; never invent numbers or extra outcomes.>
PLAN:
- <actor_id> <action> <target_id> with <weapon or ability> <yards> yd
  (target, weapon and yards are optional)
  (abilities: "<actor_id> cast <ability name> at <target_id>"; heal / buff abilities may target your own combatants)
REACTIONS:
- <actor_id> <trigger> -> <action or defense> <detail if any>
  (reactions are standing orders for YOUR combatants only, never for the player's side: the player chooses their own defenses)
Example reply (ids, weapons and abilities are made up: use the ones listed in the prompt):
NARRATION:
The goblin snarls and lunges while the archer draws back her bowstring.
PLAN:
- goblin#1 move bob 5 yd
- goblin#1 attack bob with Spear
- archer cast Light-ray at goblin#2
REACTIONS:
- goblin#1 if_attacked -> block Shield
- goblin#2 if_retreats -> attack
- goblin#2 if_hp_below 4 -> flee
- archer if_approached -> retreat
Write every line exactly like this: no square brackets, always "->" between the trigger and what they do.
You may play combatants on BOTH sides: enemies (marked YOURS) and allies of the player (marked YOURS · ALLY). Play each one in earnest for its own side: allies fight the enemy side with full effort, enemies fight the player's side. Never attack a combatant's own side. Bystanders are present but not fighting: never target them.
Tactics: give every combatant you play its best useful action each turn. Prefer an attack or offensive ability listed under "can hit now"; casters cast their offensive spells from range instead of waiting. Move closer only when nothing is in reach; "hold" only when nothing useful is possible.
Write PLAN steps only when your side acts next; they run in the order you list them. Always write REACTIONS: they decide how your combatants respond during the other side's next turn. Use only the ids, actions, weapons, abilities, defenses and triggers listed. Abilities (spells, psionics, powers…) do what their description says (damage, heal, buff, debuff, stun, disarm…); ones with an FP cost need the FP. Stunned combatants lose their action; a disarmed one can "ready" to pick its weapon up. When an ability has no automatic effect, the engine only reports whether it worked and you narrate the result.`;

/** The user-turn prompt: situation, last results, allowed vocabulary. */
export function buildPrompt(st) {
    const L = [];
    L.push(`[Scene] ${st.scene || st.title}`);
    L.push(`[Round ${st.round}] Acting next: ${st.next === 'enemy' ? 'YOUR side → write PLAN and REACTIONS' : 'the other side → write REACTIONS only (no PLAN)'}`);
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
        L.push(`- ${c.id} (${c.name}) · ${mine} · ${c.status} · HP ${c.hp}/${c.maxHp}${c.maxFp > 0 ? ` · FP ${c.fp}/${c.maxFp}` : ''} · Move ${c.move} · ${armorText(st, c)}`);
        const weapons = weaponsOnly(c);
        const abilities = abilitiesOnly(c);
        if (weapons.length) L.push(`  weapons: ${weapons.map(describeWeapon).join('; ')}`);
        if (abilities.length) L.push(`  abilities: ${abilities.map(describeWeapon).join('; ')}`);
        if (conditions(c).length) L.push(`  conditions: ${conditions(c).map(conditionText).join(', ')}`);
        if ((c.disarmed || []).length) L.push(`  dropped: ${c.disarmed.map(x => x.weapon.name).join(', ')}`);
        if (c.defenses.length && !noDefenseRolls(st)) L.push(`  defenses: ${c.defenses.map(d => d.name).join(', ')}`);
        if (far && c.status === 'ok') L.push(`  distance: ${far}`);
        if (c.controller === 'llm' && c.status === 'ok') L.push(`  can hit now: ${canHitNow(st, c)}`);
      }
    }
    if (st.bystanders?.length) L.push(`[Bystanders, present but not fighting] ${st.bystanders.map(b => b.name).join(', ')}`);
    L.push(`[Actions] ${allActionIds(st.rules).join(', ')}`);
    L.push(noDefenseRolls(st)
        ? `[Defenses] none: attacks are rolled against the target's ${packOf(st).defense.passiveName}, so reactions to being attacked can only be actions (e.g. attack back)`
        : `[Defenses] ${DEFENSES.join(', ')}`);
    L.push(`[Triggers] ${TRIGGER_IDS.map(t => (t === 'if_hp_below' ? 'if_hp_below <n>' : t)).join(', ')}`);
    return L.join('\n');
}

const noDefenseRolls = (st) => packOf(st).defense.model === 'passive';

/** "DR 2" (armor soaks damage) or "AC 15" (attacks must reach it). */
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
        if (w.ability && (['ally', 'self'].includes(aimOf(w)) || ['heal', 'fp', 'buff'].includes(fxOf(w)))) continue;
        if (!canAfford(c, w)) continue;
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
    const L = [`[Scene] ${st.scene || st.title}`, `[Rounds] ${st.round}`];
    const story = st.transcript.filter(t => t.who === 'narrator').map(t => t.text);
    if (story.length) L.push('[Story so far]', ...story);
    const final = st.finaleTurn?.length ? st.finaleTurn : st.turnLog;
    L.push('[Final turn]', ...(final.length ? final.map(x => `- ${x}`) : ['- (no engine results recorded)']));
    L.push('[Outcome]');
    for (const c of st.combatants) {
        const side = c.side === 'enemy' ? 'enemy side' : c.controller === 'user' ? "player's side" : 'ally of the player';
        L.push(`- ${c.name} (${c.id}) · ${side} · ${c.status === 'ok' ? 'standing' : c.status} · HP ${c.hp}/${c.maxHp}`);
    }
    if (st.bystanders?.length) L.push(`[Bystanders] ${st.bystanders.map(b => b.name).join(', ')}`);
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

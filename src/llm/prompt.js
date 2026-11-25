import { DEFENSES, TRIGGER_IDS } from '../core/constants.js';
import { dist, opponents } from '../engine/geometry.js';
import { allActionIds, describeWeapon, weaponsOnly, abilitiesOnly } from '../engine/lookup.js';
import { conditions, conditionText } from '../engine/effects.js';

export const DEFAULT_SYSTEM_PROMPT = `You control one side in a turn-based combat. A rules engine does every dice roll and calculation; you only decide what your combatants try to do, and you narrate.
Reply in exactly this format and nothing else:
NARRATION:
<2-4 vivid sentences about the turn that just resolved. Stay consistent with the engine results; never invent numbers or extra outcomes.>
PLAN:
- <actor_id> <action> [target_id] [with <weapon or ability>] [<yards> yd]
  (use "cast" for abilities; heal / buff abilities may target your own combatants)
REACTIONS:
- <actor_id> <trigger> [<number>] -> <action or defense> [<detail>]
Some of your combatants may be ALLIES of the player: they fight the enemy side and never attack the player's side. Bystanders are present but not fighting: never target them.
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
    L.push('[Combatants]');
    const llmAllies = st.combatants.some(c => c.controller === 'llm' && c.side === 'player');
    for (const c of st.combatants) {
        // your enemies: YOURS · your allies of the player: YOURS (ally …) · the player's side: opponent
        const mine = c.controller === 'llm'
            ? (c.side === 'player' ? 'YOURS (ally of the player: fights the enemy side)' : 'YOURS')
            : (c.side === 'player' ? (llmAllies ? "player's side (the player acts)" : 'opponent') : 'enemy side, played by the player');
        const far = opponents(st, c).map(o => `${o.id} ${dist(c, o)} yd`).join(', ');
        L.push(`- ${c.id} (${c.name}) · ${mine} · ${c.status} · HP ${c.hp}/${c.maxHp}${c.maxFp > 0 ? ` · FP ${c.fp}/${c.maxFp}` : ''} · Move ${c.move} · DR ${c.dr}`);
        const weapons = weaponsOnly(c);
        const abilities = abilitiesOnly(c);
        if (weapons.length) L.push(`  weapons: ${weapons.map(describeWeapon).join('; ')}`);
        if (abilities.length) L.push(`  abilities: ${abilities.map(describeWeapon).join('; ')}`);
        if (conditions(c).length) L.push(`  conditions: ${conditions(c).map(conditionText).join(', ')}`);
        if ((c.disarmed || []).length) L.push(`  dropped: ${c.disarmed.map(x => x.weapon.name).join(', ')}`);
        if (c.defenses.length) L.push(`  defenses: ${c.defenses.map(d => d.name).join(', ')}`);
        if (far && c.status === 'ok') L.push(`  distance: ${far}`);
    }
    if (st.bystanders?.length) L.push(`[Bystanders, present but not fighting] ${st.bystanders.map(b => b.name).join(', ')}`);
    L.push(`[Actions] ${allActionIds(st.rules).join(', ')}`);
    L.push(`[Defenses] ${DEFENSES.join(', ')}`);
    L.push(`[Triggers] ${TRIGGER_IDS.map(t => (t === 'if_hp_below' ? 'if_hp_below <n>' : t)).join(', ')}`);
    return L.join('\n');
}

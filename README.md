# Combat Mode (SillyTavern extension)

A combat screen for use with the GURPS® system. Combat as its own mode. The main chat is the story; a fight runs on a separate screen with its own transcript and its own LLM calls. You press **Next turn** every time, so you can check and correct anything before it goes further.

## Requirements

- **Roll Dice v3+**: provides character sheets through its source registry (`window.RollDice.getCharacters()`).
- A sheet source registered with Roll Dice, e.g. **NPC Book Character Sheet**.

## The turn loop

1. **Start.** The chat LLM starts it: it is told to end its reply with the start tag (default `[COMBAT START]`) when a fight breaks out, and the setup opens at once, after NPC Book has added that reply's characters, with the scene's enemies already ticked. The wand menu's *Combat mode* button is the fallback to start (or resume) a fight yourself. Turn auto-start off in settings to get a clickable notice instead. In **Set up the fight**, every character sits in one of four lanes: **Your party** (you act), **Allies** (fight on your side, played by the LLM or by you), **Enemies** (the LLM plans for them) and **Bystanders** (present, not fighting; the LLM is told they're there). Each card shows where NPC Book, the Bestiary or the story LLM put it and why. Fix a wrong side with its switch or by dragging the card, and tick *Remember this side* to keep the fix for the next fight. Start distance, count, HP, FP, Move and DR are under *Stats*. The main chat locks.
2. **Your turn.** Pick actor, action, target and weapon, then *Do it*. The engine rolls. Foes respond with the **reactions the LLM pre-planned** (block if attacked, grapple if you retreat, flee if an ally falls…), with no LLM call mid-turn.
3. **Next turn.** The engine sends the results to the LLM, which replies with a short **narration**, a **plan** for its side (ordered steps) and **reactions** for your next turn. Loose wording is fine: *"goblin#2 shoots at Bob with its bow, then moves closer"* becomes two steps.
4. **Check the reply.** Every step and reaction is checked against the sheets. Wrong weapon, unknown combatant or impossible action gets flagged, with a one-click fix where possible. Edit, reorder or remove anything, or paste or edit the raw reply and re-read it.
5. **Run plan.** Steps run in order. An attack on you pauses for your defense; the steps after it run whatever the result.
6. **Next turn** again: the LLM narrates the enemy turn and pre-plans reactions for yours.

**Undo** works for every change. HP, position and status can be edited in the roster at any time. Transcript entries can be edited or deleted, which changes what the LLM sees. **End combat** offers an editable summary for your message box, and you decide whether to send it.

The fight is saved in the chat's metadata, so reloading or switching chats and coming back resumes it.

## Bestiary (enemies and monsters)

Enemies no longer become NPCs. Combat Mode keeps them in their own **Bestiary**, which works like NPC Book's NPC Library but only for enemies and monsters.

- **Open it** with the <i>dragon</i> button in the NPC Book window header (next to Import / Export). Needs **NPC Book 2.1 (API 9)** or newer.
- **The LLM decides.** While *Keep enemies in the Bestiary* is on (Extensions → Combat Mode), NPC Book's tracking prompt gets its own **Enemies** section and an enemy in its example: every new character must carry `"enemy": true` or `"enemy": false`. Enemies go into the Bestiary instead of the NPC Library.
- **Fallback.** If the LLM leaves `"enemy"` out, the new character's race / role / kind is checked (goblin, orc, undead, wolf, raider, bandit, attacker, cultist…). An explicit `"enemy": false` always wins. Turn the guess off in settings if it catches the wrong people. Anything that still lands in the wrong place can be moved with *From NPC Book* / *Move to NPC Book*.
- **Same speaker blocks.** `<npc id="…">` works for enemies too. NPC Book looks the id up in both places, and ids are unique across the Bestiary and the NPC Library (a new goblin next to an existing `goblin` card becomes `goblin_2`).
- **Scene bar** (NPC Book 2.2): friendly characters on the left, enemies on the right after a divider.
- **In a chat** an enemy is in the scene like an NPC: scene bar, chat copy, its character sheet (NPC Book Character Sheet) sent to the LLM and offered to Roll Dice and to combat setup.
- **Cards** have a name, id, portrait URL, colour, description, details, identity fields, and the same extra tabs NPC cards get (for example the character **Sheet**). You can add to / remove from the scene, duplicate, export, import, delete, and move cards between the Bestiary and NPC Book in both directions (*From NPC Book* in the header, *Move to NPC Book* on a card).
- Enemy sheets from the LLM come from NPC Book Character Sheet, so they follow its "sheets for new NPCs" switch.

## Abilities (spells, psionics, powers…)

NPC Book Character Sheet (1.2 and later) sheets have an **Abilities** section. Each ability says what it does, and the engine applies it:

| Does | In combat |
|---|---|
| Damage | Like a weapon: its own level, damage, range or reach. |
| Heal HP / Restore FP | Rolls its dice and adds HP / FP (up to the maximum). Healing a downed ally above the "down" threshold puts them back in the fight. |
| Buff / Debuff | A bonus or penalty to attack rolls, defenses, skill rolls, resistance rolls, DR, Move, or all rolls, for some turns. |
| Stun | The target loses its actions and gets −4 to defenses for some turns. |
| Disarm | The target drops its best weapon (and the parry that goes with it). **ready** picks it back up. |
| No automatic effect | The roll (and resistance) is made, and the LLM narrates what happens from the ability's notes. For situational magic. |

- **Delivery.** *Ranged* and *Melee* abilities are attack rolls the target can defend against. *Direct* abilities (most regular spells) are a skill roll with no defense. Abilities used on your own side are never defended against.
- **Resistance.** An ability with *Resisted by* (HT, Will…) gives the target a resistance roll. It shrugs the effect off if it succeeds by at least the caster's margin (an opposed roll).
- **Targets.** Heal, restore and buff abilities go on allies. With no target named, they go on the most hurt ally, or on the caster. Attack-type abilities go on enemies.
- **Conditions** (buffs, debuffs, stun) show in the roster and count down at the end of their owner's turn, so "1 turn" is always one full turn. You can **add a condition by hand** (*+ condition* in the roster: penalty, bonus or stunned, which stat, how much, how many turns) or remove one. That covers anything situational the engine can't work out on its own.
- **FP cost.** Each use spends its FP cost. FP comes from the sheet and can be changed in setup and in the roster. Without enough FP the step is skipped, and the review flags it beforehand. FP 0 means FP is not tracked for that combatant.
- **Actions.** *cast* uses an ability (cast, invoke, channel, conjure, heal, bless, curse, pray, chant, stun, daze, disarm, empower, weaken). *attack* still works with damage abilities. The action form's **Target** list includes yourself and your allies for helpful abilities.
- **The LLM** sees each ability's effect, target, defense, resistance, range and FP cost, plus every combatant's conditions and dropped weapons. It can write `shaman heals goblin#2 with mend` or `witch casts daze at bob`.
- When no weapon is named, *attack* prefers a free option in reach (an inventory weapon or a no-cost damage ability), and *cast* prefers a harmful ability that reaches.

Bestiary enemies use the same NPC Book Character Sheet, so monsters get abilities the same way, from you or from the LLM.

## Rules pack (Extensions → Combat Mode)

The extension ships **generic mechanics only**: turns, one-line range and movement, 3d6 roll-under checks, damage minus DR times the sheet's multiplier, and HP. Book-specific data is for each user to fill in from their own copy:

```json
{
  "name": "My table",
  "actions": [
    { "id": "grapple", "effect": "attack", "skill": "Wrestling", "aliases": ["grab", "seize"] },
    { "id": "feint", "effect": "skill", "skill": "Sword", "aliases": ["fake out"] }
  ],
  "aimBonus": 0, "retreatBonus": 0,
  "critSuccessMax": null, "critFailureMin": null,
  "minDamage": 0, "downAtHp": 0, "escapeDistance": 50,
  "defaultRangedRange": 100, "defaultMove": 5, "defaultHp": 10
}
```

Effects: `attack`, `skill`, `move_toward`, `move_away`, `aim`, `flee`, `surrender`, `none`. Reaction triggers are fixed: `if_attacked`, `if_retreats`, `if_approached`, `if_ally_down`, `if_hp_below <n>`.

## Reply length

Combat Mode uses SillyTavern's own **Response (tokens)** from your connection settings. Reasoning models need room to think before they answer, so give it 2000 or more. If replies come back empty or cut off, the Debug panel says so.

## Debug (Extensions → Combat Mode → Debug)

Off by default. When on, the combat screen shows a **Debug · last LLM call** panel under the turn panel with:

- **Status** and a list of likely causes (no API connection, HTTP error, reply cut off at the token limit, model wrote only reasoning, content filter, no NARRATION/PLAN/REACTIONS headers, lines not understood).
- **Connection**: SillyTavern's main API, chat-completion source / model, reasoning effort.
- **Call**, **System prompt** and **Prompt**: exactly what was passed to `generateRaw`.
- **Network**: every POST to SillyTavern's `/api/` during the call, with endpoint, HTTP status, the request body (messages, params) and the raw server reply.
- **Value returned by generateRaw**, **Error** (message and stack) and **Parse** (format, steps, reactions, lines not understood, validation flags).

**Copy** puts the entry on the clipboard as JSON, **Save** downloads the last 10 calls. The log lives in memory only. From the browser console: `CombatMode.debug.last()`.

## Sheet data it reads

From each Roll Dice character: `combat` entries (attacks with `target`, `kind: "damage"` entries with `n/add/type/mult`, and Dodge/Parry/Block defenses), `rollables` (skills), plus `hp`, `fp`, `move`, `dr`, `speed` and `attrs` (for resistance rolls) when the source provides them. Entries flagged `ability` are abilities (`use`, `fx`, `aim`, `resist`, `stat`, `mod`, `duration`, `amount`, `ranged`, `range`, `reach`, `cost`); their damage links only to damage entries also flagged `ability`. Attacks are linked to damage entries by name. Reach and range are read from notes such as `Reach 1` or `Range 150/200`. Anything missing can be set in the setup dialog.

## Development

Engine and parser are pure modules (`src/engine`, `src/llm/parse.js`) and can be tested in Node:

```
npm test
```

## Legal

Combat Mode is an unofficial fan tool. It contains no rules text, tables or art from any Steve Jackson Games product.

The material presented here is my original creation, intended for use with the [GURPS](https://www.sjgames.com/gurps/) system from [Steve Jackson Games](https://www.sjgames.com/). This material is not official and is not endorsed by Steve Jackson Games.

[GURPS](https://www.sjgames.com/gurps/) is a registered trademark of Steve Jackson Games. All rights are reserved by SJ Games. This material is used here in accordance with the SJ Games [online policy](https://www.sjgames.com/general/online_policy.html).

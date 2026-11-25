# Combat Mode (SillyTavern extension)

A generic combat screen. Game systems are rule packs of generic mechanics (Classic 3d6 roll-under and Generic d20 are built in). Combat as its own mode. The main chat is the story; a fight runs on a separate screen with its own transcript and its own LLM calls. You press **Next turn** every time, so you can check and correct anything before it goes further.

## Requirements

- **Roll Dice 1.2+ (API 4)**: provides character sheets through its source registry (`window.RollDice.getCharacters()`) and the game system packs every roll goes through (`window.RollDice.system`).
- A sheet source registered with Roll Dice, e.g. **NPC Book Character Sheet**.

## The turn loop

1. **Start.** The chat LLM starts it: it is told to end its reply with the start tag (default `[COMBAT START]`) when a fight breaks out, and the setup opens at once, after NPC Book has added that reply's characters, with the scene's enemies already ticked. The wand menu's *Combat mode* button is the fallback to start (or resume) a fight yourself. Turn auto-start off in settings to get a clickable notice instead. In **Set up the fight**, every character sits in one of four lanes: **Your party** (you act), **Allies** (fight on your side, played by the LLM or by you), **Enemies** (the LLM plans for them) and **Bystanders** (present, not fighting; the LLM is told they're there). Each card shows where NPC Book, the Bestiary or the story LLM put it and why. Fix a wrong side with its switch or by dragging the card, and tick *Remember this side* to keep the fix for the next fight. Start distance, count, HP, FP, Move and DR are under *Stats*. The main chat locks.
2. **Your turn.** Pick actor, action, target and weapon, then *Do it*. The engine rolls. Foes respond with the **reactions the LLM pre-planned** (block if attacked, grapple if you retreat, flee if an ally falls…), with no LLM call mid-turn.
3. **Next turn.** The engine sends the results to the LLM, which replies with a short **narration**, a **plan** for its side (ordered steps) and **reactions** for your next turn. Loose wording is fine: *"goblin#2 shoots at Bob with its bow, then moves closer"* becomes two steps.
4. **Check the reply.** Every step and reaction is checked against the sheets. Wrong weapon, unknown combatant or impossible action gets flagged, with a one-click fix where possible. Edit, reorder or remove anything, or paste or edit the raw reply and re-read it.
5. **Run plan.** Steps run in order. An attack on you pauses for your defense; the steps after it run whatever the result.
6. **Next turn** again: the LLM narrates the enemy turn and pre-plans reactions for yours.

**End of the fight.** When the last foe falls (or your side is out), the final turn's results, including ally actions and the deciding blow, are kept in the transcript. One closing LLM call then narrates that last exchange and writes a short recap of the whole fight. Both are shown on the *Combat over* panel, where you can edit them or ask again, and they go into the end-of-combat summary. If the call fails, the summary lists the final turn's results instead.

**Down and dead.** At 0 HP or less a combatant is **down** (unconscious, out of the fight, can still be healed). It is **dead** at or below the rules pack's `deathAtHp` formula, for example `"-{HPMAX}"` (12 HP: -12). It ships empty: nobody dies from HP alone until you set it (see Rules pack). A foe that is down, bound or surrendered is helpless: on your turn, an attack on it lands with no roll and no defense, and the free-form "finish it off" kills it outright. After the fight, the *Combat over* panel lists foes still alive with a **Finish off** button. When you end combat, the dead are taken out of NPC Book's scene for good (needs NPC Book API 11; their cards stay in the NPC Library / Bestiary).

**Undo** works for every change. HP, position and status can be edited in the roster at any time. Transcript entries can be edited or deleted, which changes what the LLM sees. **End combat** shows an editable summary. **End & send summary** sends it to the chat as your message and the LLM answers it; anyone who died leaves the scene on that message, so deleting that message undoes the death. **End without summary** sends nothing.

The fight is saved in the chat's metadata, so reloading or switching chats and coming back resumes it.

## Bestiary (enemies and monsters)

Enemies no longer become NPCs. Combat Mode keeps them in their own **Bestiary**, which works like NPC Book's NPC Library but only for enemies and monsters.

- **Open it** with the <i>dragon</i> button in the NPC Book window header (next to Import / Export). Needs **NPC Book 2.1 (API 9)** or newer.
- **The LLM decides.** While *Keep enemies in the Bestiary* is on (Extensions → NPC Book - Combat Mode), NPC Book's tracking prompt gets its own **Enemies** section and an enemy in its example: every new character must carry `"enemy": true` or `"enemy": false`. Enemies go into the Bestiary instead of the NPC Library.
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

## Game system (Roll Dice)

Every roll goes through the chat's **game system pack**, which lives in Roll Dice (Extensions → Roll Dice → Game system, or Extensions → NPC Book - Combat Mode → Game system for this chat). A fight keeps the pack it started with.

| | Classic 3d6 | Generic d20 |
|---|---|---|
| Check | 3d6, at or under the skill | 1d20 + bonus, meet or beat the target (DC 15 by default) |
| Criticals | none (add them in a custom pack) | a natural 20 hits and doubles the damage dice, a natural 1 misses |
| Defense | the defender rolls dodge / parry / block | none: the attack must reach the target's AC (sheet `ac`, else 10 + agility modifier + armor) |
| Armor | DR subtracts from damage | adds to AC, doesn't soak |
| Damage | weapon dice × the sheet's wound multiplier | weapon dice + strength (melee) or agility (ranged) modifier |
| Attributes | rolled as they are | rolled as a modifier, (score − 10) / 2 |
| Free-form caps | situation ±6, LLM ±4 | situation ±5, LLM ±4 |
| Check difficulty | easy +3, hard −3 | DC 10 easy, 15 normal, 20 hard |

A pack also names attributes by role (strength, agility, mind, health, will, perception) and lists the sheet names for each (Strength/Str, Agility/Agi/Dexterity/Dex, Mind/Intellect/Int, Health/Body/Constitution/Con, Will/Resolve, Perception/Awareness). Sheets that use other names: add them to `stats` in a custom pack. Custom packs are JSON in Roll Dice's settings.

**Down and death** are not part of a game system: they are formulas in the Combat rules pack (`downAtHp`, `deathAtHp`).

## Rules pack (Extensions → NPC Book - Combat Mode)

The extension ships **generic mechanics only**: turns, one-line range and movement, checks through the game system pack, damage, and HP. Book-specific data is for each user to fill in from their own copy:

```json
{
  "name": "My table",
  "actions": [
    { "id": "grapple", "effect": "attack", "skill": "Wrestling", "aliases": ["grab", "seize"] },
    { "id": "feint", "effect": "skill", "skill": "Sword", "aliases": ["fake out"] }
  ],
  "aimBonus": 0, "retreatBonus": 0,
  "critSuccessMax": null, "critFailureMin": null,   // optional: replace the game system's critical totals
  "minDamage": 0, "escapeDistance": 50,
  "downAtHp": "0", "deathAtHp": "",
  "defaultRangedRange": 100, "defaultMove": 5, "defaultHp": 10
}
```

`downAtHp` and `deathAtHp` are formulas: a combatant at or below the result is down / dead. They can use `{HPMAX}`, `{HP}`, `{FPMAX}`, `{FP}`, numbers, `+ - * /`, brackets and `floor ceil round abs min max`. Examples: `"-{HPMAX}"` (12 HP dies at -12), `"-{HPMAX} * 2"`, `"-2"`, `"floor(-{HPMAX} / 2)"`. An empty `deathAtHp` (`""`) means no death by HP. Your saved rules are never rewritten: only missing keys get a default. Older values (`deathHpMultiple`, or a number) are still read.

Effects: `attack`, `skill`, `move_toward`, `move_away`, `aim`, `flee`, `surrender`, `none`. Reaction triggers are fixed: `if_attacked`, `if_retreats`, `if_approached`, `if_ally_down`, `if_hp_below <n>`.

## Reply length

Combat Mode uses SillyTavern's own **Response (tokens)** from your connection settings. Reasoning models need room to think before they answer, so give it 2000 or more. If replies come back empty or cut off, the Debug panel says so.

## Free-form actions

On your turn, pick **✎ free-form** as the action and describe what you do: *"I demand it surrender"*, *"I tie it up with my rope"*, *"I kick sand in its eyes"*. **Work out the check** shows a check card before anything is rolled:

- **Resolve as** one of four shapes:
  - **Improvised attack:** something at hand, thrown or swung, like a rock, a bottle or a chair. It runs through the normal attack: your roll (a throwing or weapon skill, else DX, with an improvised-weapon penalty), then the target's own dodge, block or parry, then damage. Damage comes from the object's size (small, medium, large or heavy) and your ST, capped at 3d±4. Thrown range also depends on size and ST, and swinging needs you within 1 yd. You can edit the object, size, damage and type.
  - **Contest:** you roll, and the target resists (threats, grabs, shoves, tricks; see below).
  - **Plain check:** one roll that nobody resists (climbing, spotting, patching someone up).
  - **No roll:** it just happens, and the LLM narrates it.
- **Trying to (contest and check):** demand surrender, talk down, restrain / tie up, shove / trip, disarm, distract / feint, or something else. It's guessed from your words.
- **You roll** a fitting skill from the sheet (Intimidation, Diplomacy, Knot-Tying, Wrestling…), or the attribute behind it (Will, IQ, DX, ST).
- **Situation:** common-sense modifiers, each listed and editable. They cover how hurt the target is, who is stronger, who is outnumbered, how many of its side already fell, and whether it is stunned. Together they are capped at ±6. A goblin at full HP rarely gives up; one at 1/12 HP facing a much stronger fighter often does.
- **Resists with:** a target that can still fight back gets a resistance roll (Will against threats and talk, ST or DX against grabs and shoves) and has to beat your margin. A downed or surrendered foe is tied up without a roll. Grabs, shoves and disarms need you within 1 yd.
- **If it works:** the target surrenders, is tied up (out of the fight), is knocked down (loses its next action), drops its weapon, or is distracted (-2 to defend). "Something else" has no automatic effect, and the LLM narrates the result.
- **Ask the LLM to judge** lets the LLM pick the shape (attack, contest, check or no roll), the roll, the resistance, and for an attack the object, size, damage type and whether it's thrown. It can also add one modifier (capped at ±4). The engine builds the weapon, clamps everything and still rolls the dice.

Every number goes into the turn's results, so the LLM narrates what happened.

## Debug (Extensions → NPC Book - Combat Mode → Debug)

Off by default. When on, the combat screen shows a **Debug · last LLM call** panel under the turn panel with:

- **Status** and a list of likely causes (no API connection, HTTP error, reply cut off at the token limit, model wrote only reasoning, content filter, no NARRATION/PLAN/REACTIONS headers, lines not understood).
- **Connection**: SillyTavern's main API, chat-completion source / model, reasoning effort.
- **Call**, **System prompt** and **Prompt**: exactly what was passed to `generateRaw`.
- **Network**: every POST to SillyTavern's `/api/` during the call, with endpoint, HTTP status, the request body (messages, params) and the raw server reply.
- **Value returned by generateRaw**, **Error** (message and stack) and **Parse** (format, steps, reactions, lines not understood, validation flags).

Two more sections cover the fight itself. **Combatants** shows every combatant's full stat sheet as the engine sees it: attributes, weapons and abilities with skill and reach, defenses with their chance to succeed, and condition modifiers. **Combat rolls** records every roll while Debug is on, grouped by combatant and kind (attack, defense, resist, free-form). For each group it shows how many succeeded against how many should have, plus the longest streak, and marks groups that are far off. The last 200 rolls are listed in full.

**Copy** puts the entry on the clipboard as JSON, **Save** downloads the last 10 calls. The log lives in memory only. From the browser console: `CombatMode.debug.last()`.

## Sheet data it reads

From each Roll Dice character: `combat` entries (attacks with `target`, `kind: "damage"` entries with `n/sides/add/type/mult`, and the defenses the game system names, e.g. Dodge/Parry/Block), `rollables` (skills), plus `hp`, `fp`, `move`, `dr`, `ac` (armor class), `speed` and `attrs` (every attribute, any names) when the source provides them. In a roll-over pack, `target` is read as a bonus. Entries flagged `ability` are abilities (`use`, `fx`, `aim`, `resist`, `stat`, `mod`, `duration`, `amount`, `ranged`, `range`, `reach`, `cost`); their damage links only to damage entries also flagged `ability`. Attacks are linked to damage entries by name. Reach and range are read from notes such as `Reach 1` or `Range 150/200`. Anything missing can be set in the setup dialog.

## Development

Engine and parser are pure modules (`src/engine`, `src/llm/parse.js`) and can be tested in Node:

```
npm test
npm run test:ui
```

The tests load Roll Dice's game system code from a sibling `RollDice` folder (`../RollDice`). `test:ui` needs `jsdom`.

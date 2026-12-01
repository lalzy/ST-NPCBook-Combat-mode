# Combat Mode (SillyTavern extension)

A generic combat screen. Game systems are rule packs you write or import in Roll Dice (only a Blank pack is built in). Combat as its own mode. The main chat is the story; a fight runs on a separate screen with its own transcript and its own LLM calls. You press **Next turn** every time, so you can check and correct anything before it goes further.

## Requirements

- **Roll Dice 1.2+ (API 4)**: provides character sheets through its source registry (`window.RollDice.getCharacters()`) and the game system packs every roll goes through (`window.RollDice.system`).
- A sheet source registered with Roll Dice, e.g. **NPC Book Character Sheet**.

## The turn loop

1. **Start.** The chat LLM starts it: it is told to end its reply with the start tag (default `[COMBAT START]`) when a fight breaks out, and the setup opens at once, after NPC Book has added that reply's characters, with the scene's enemies already ticked. The wand menu's *Combat mode* button is the fallback to start (or resume) a fight yourself. Turn auto-start off in settings to get a clickable notice instead. In **Set up the fight**, every character sits in one of four lanes: **Your party** (you act), **Allies** (fight on your side, played by the LLM or by you), **Enemies** (the LLM plans for them) and **Bystanders** (present, not fighting; the LLM is told they're there). Each card shows where NPC Book, the Bestiary or the story LLM put it and why. Fix a wrong side with its switch or by dragging the card, and tick *Remember this side* to keep the fix for the next fight. Start distance, count, HP, FP, Move and DR are under *Stats*. The main chat locks.
2. **Your turn.** Pick the actor and the action. Each action shows only its own fields (an attack: target and weapon; a move: yards; a posture change: the posture), and **[+]** adds the optional ones that are off by default (aim at, mod, an ability…). The rules pack's `actionForms` decides both. Then *Do it*. The engine rolls. The badges above the form show the action resources left this turn; once the one an action needs is spent, its button is greyed out and says so, unless you tick **Override resource** (this turn only). Foes respond with the **reactions the LLM pre-planned** (block if attacked, grapple if you move away, flee if an ally falls…), with no LLM call mid-turn.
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

Besides damage, heal, restore, buff, debuff, stun and disarm, an ability can do **haste** (extra actions a turn), **poison** or **bleed** (its dice as damage at the end of each of the target's turns, for its turns). One with **Resisted by** and a **DC** is a save: the user doesn't roll, the target rolls that stat against the DC (in roll-under systems the DC is a modifier to that roll), and a made save stops it or, with *On save: half damage*, halves the damage. Abilities pay their **cost** from the resource they name (FP, mana, spell slots…, from the sheet's rules); the roster shows each one. A damage of a plain number (`5 fire`) is flat damage, with no dice.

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

Roll Dice ships only a **Blank** pack: you write or import your own (dice, roll under or over, active defenses or an armor class, how armor and damage work, criticals, attributes as scores or modifiers). Its RULES.md describes every key with examples of a roll-under 3d6 game and a d20 game.

A pack also says what each attribute is for, under `stats`: a role name and the sheet names that fill it. A custom pack's `stats` is the whole list: its own role names, as many as it wants (`"presence": ["Cha"]`), one stat may fill two roles, and nothing else is added. The engine uses six of them when they're there: strength (lifting, shoving, melee damage), agility (dodging, ranged damage), mind, health, will and perception. Free-form checks and resistance rolls can use every role the pack names. A pack without `stats` names none. Custom packs are JSON in Roll Dice's settings.

**Damage stat per weapon.** `damage.bonus.melee` / `ranged` name the stat whose modifier adds to damage. `damage.bonus.weapons` adds rules for some weapons: a weapon whose name or stat text has the word `match` adds the best modifier of `stats` instead.
```json
"damage": { "bonus": { "melee": "strength", "ranged": "agility", "weapons": [ { "match": "finesse", "stats": ["strength", "agility"] } ] } }
```
→ A scimitar with stat `1d6 slashing finesse` adds Str or Dex, whichever is better.

**Which defenses work.** `defense.against` lists the defenses allowed per kind of attack. A ranged attack is a ranged weapon or a ranged ability (Delivery: ranged). An ability's own *Defended by* field overrides the list for that ability. Without `against`, every defense works.
```json
"defense": { "against": { "melee": ["dodge", "parry", "block"], "ranged": ["dodge", "block"] } }
```
**Defenses a turn.** `defense.perTurn` says how often each defense can be used between the defender's turns; `defense.again` lets a defense be used past its limit at a modifier per extra use (left out: not allowed).
```json
"defense": { "perTurn": { "parry": 1, "block": 1, "dodge": 1 } }
```
→ Two goblins attack: you can block one and parry the other, never block both. Once all are used, further attacks get no defense.

→ Fireball can be dodged or blocked, not parried. The defend panel only shows the allowed defenses, and an LLM that plans a parry is turned down ("can't parry Fireball").

**Down, death, low-HP rolls, turn order and hit locations** are not part of a game system: they are in the Combat rules pack (`downAtHp`, `deathAtHp`, `hpRolls`, `initiative`, `hitLocations`).

## Rules pack (Extensions → NPC Book - Combat Mode)

**Rules templates** keep several rules packs under names of your own ("Fantasy World", "Sci-fi"…). Two are built in: **Core rules** (the default: a d100 system with primary and minor actions, Defense from armor, aimed limbs, Fatigue and reactions; see RULES.md → Built-in templates) and **None**, the bare defaults. Duplicate one or import a template to make your own. The **core effects** (block, parry, dodge, counter-spell…) come in the effects library.

The **Rules templates** block works the same in Roll Dice, NPC Book - Character Sheet and NPC Book - Combat Mode:

- **Dropdown**: your templates and the built-in ones. Picking one puts it in use at once.
- **New** / **Duplicate** / **Rename** / **Delete** (the icons next to it): New and Duplicate ask for a name and make the new template the one in use. The name is never read from the JSON. Built-in templates can't be renamed, deleted or edited: use **Duplicate to edit**.
- **The box**: the rules of the picked template. Problems are listed under it.
- **Save** (bottom right) writes the box back into the picked template and puts it in use. **Revert** throws your changes away. Switching to another template with unsaved changes asks first.
- **Import** makes a new template from a `.json` file (named after the file). **Export** downloads the box as `.json`.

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
  "minDamage": 0, "escapeDistance": 50, "fleeEndsFight": false,
  "downAtHp": "0", "deathAtHp": "",
  "hpRolls": [],
  "initiative": { "mode": "side", "stat": "" },
  "defaultRangedRange": 100, "defaultMove": 5, "defaultHp": 10
}
```

`downAtHp` and `deathAtHp` are formulas: a combatant at or below the result is down / dead. They can use `{HPMAX}`, `{HP}`, `{FPMAX}`, `{FP}`, numbers, `+ - * /`, brackets and `floor ceil round abs min max`. Examples: `"-{HPMAX}"` (12 HP dies at -12), `"-{HPMAX} * 2"`, `"-2"`, `"floor(-{HPMAX} / 2)"`. An empty `deathAtHp` (`""`) means no death by HP. Your saved rules are never rewritten: only missing keys get a default. Older values (`deathHpMultiple`, or a number) are still read.

Actions come only from the rules' `actions` list (default: Weapon, Ability, Move, Flee, Surrender; see RULES.md → `actions`). Effects: `attack`, `ability`, `skill`, `maneuver`, `move_toward`, `move_away`, `aim`, `ready`, `flee`, `surrender`, `posture`, `wake`, `none`. Reaction triggers are fixed: `if_attacked`, `if_retreats`, `if_approached`, `if_ally_down`, `if_hp_below <n>`.

### Low-HP rolls (`hpRolls`)

Rolls tied to low HP: death saves, staying conscious, waking up, surviving a bad wound. Each entry is one roll; the list ships empty.

| Key | What it does |
|---|---|
| `name` | Shown in the log. |
| `applies` | `down`: only while down · `up`: only while still fighting · `any`: both. |
| `below` | Formula: only at or below this HP (`""` = any HP). |
| `when` | `turn`: on the character's turn (not the turn it went down) · `act`: before it does anything; doing nothing (`hold`) needs no roll · `hit`: each time it is hurt. |
| `every` | For `hit`: roll once per step of this many HP below `below` (`""` = every hit). |
| `stat` | What is rolled with: an attribute name or role (`""` = only the dice and `mod`). |
| `mod`, `dc` | Formulas: added to the roll / the number to reach in roll-over systems (`""` = the system's normal number). |
| `successes`, `failures` | How many it takes (1 = at once). |
| `onSuccess` | `none`, `wake` (back in the fight) or `stable` (no more rolls until hurt again). |
| `onFailure` | `none`, `down` or `dead`. |
| `critSuccess` | What a critical success does at once (`""` = it counts as one success). `critFailure`: failures a critical failure counts as. |
| `hitFailures` | Failures added each time the character is hurt while the roll applies. |
| `wakeHp` | Formula: HP on waking (`""` = keeps its HP). |

Three successes against three failures, roll-over:
```json
"downAtHp": "0", "deathAtHp": "-{HPMAX}",
"hpRolls": [ { "name": "Death save", "applies": "down", "below": "0", "when": "turn", "dc": "10",
  "successes": 3, "failures": 3, "onSuccess": "stable", "onFailure": "dead",
  "critSuccess": "wake", "critFailure": 2, "hitFailures": 1, "wakeHp": "1" } ]
```
Get up and fight, or lie down and wait, roll-under (only `deathAtHp` downs nobody: going down is the roll):
```json
"downAtHp": "-{HPMAX} * 10", "deathAtHp": "-{HPMAX} * 5",
"hpRolls": [
  { "name": "Stay conscious", "applies": "up", "below": "0", "when": "act", "stat": "health", "mod": "", "onFailure": "down" },
  { "name": "Survive", "applies": "any", "below": "-{HPMAX}", "when": "hit", "every": "{HPMAX}", "stat": "health", "onFailure": "dead" },
  { "name": "Wake up", "applies": "down", "when": "turn", "stat": "health", "onSuccess": "wake" }
]
```
The roster shows progress (`Death save 1✓ 2✗`). A fight still ends when a whole side is out.

### Turn order (`initiative`)

| `mode` | Turns go… |
|---|---|
| `side` | your side, then the other. The fight setup picks who starts. |
| `stat` | highest `stat` first: an attribute (sheet name or role), or `speed` / `move`. |
| `roll` | by the game system's dice + `stat` (its modifier in roll-over systems), rolled once when the fight starts. |

With `stat` or `roll`, each turn is the next run of combatants with the same controller (you, or the LLM), so a fight can go *you → goblin → your ally → goblin*. Only those combatants act and get PLAN steps. The fight setup then has an **Ambush** choice: the ambushing side gets one free turn before the order starts. Examples: `{ "mode": "stat", "stat": "speed" }`, `{ "mode": "roll", "stat": "Dex" }`.

### Hit locations (`hitLocations`)

Off unless the list has entries. Every location is rule data:
```json
"hitLocations": {
  "random": "3d6", "default": "torso",
  "list": [
    { "name": "torso", "roll": "9-10" },
    { "name": "vitals", "mod": -3, "mult": { "imp": 3, "pi": 3 } },
    { "name": "skull", "roll": "3-4", "mod": -7, "dr": 2, "multOther": 4, "mult": { "tox": 1 } },
    { "name": "arm", "roll": "8, 12", "mod": -2, "cap": "floor({HPMAX} / 2) + 1" }
  ]
}
```
- `random`: the dice for an unaimed hit; `roll` is the totals that land there (`"9-10"`, `"8, 12"`). A location without `roll` can only be aimed at. A roll that matches nothing lands on `default`.
- `mod`: the attack modifier when aimed. `dr`: extra armor there.
- `mult`: the wound multiplier per damage type there; `multOther`: for the types it doesn't list. Neither set: the normal multiplier.
- `cap`: the most injury one hit can do there, a formula over the target's sheet.

The user picks a spot under *Aim at* (empty is random); the LLM writes "attack X at the skull". Unaimed hits roll on the table. The log shows "to the arm (rolled 8)".

### Action economy

All off unless the rules turn them on:

- **`held`**: `{ "weapons": 2, "free": ["kick", "bite"] }`. How many weapons can be in hand at once. Each combatant starts with its best ones; using another one first readies it, which takes the action (and puts away the oldest). A parry needs its weapon in hand. Attacks whose name has a `free` word are always ready.
- **`attacksPerWeapon`**: `1` means each weapon (each hand) attacks at most once a turn. With an extra attack you strike with the right hand and the left, never one hand twice.
- **Reloading**: a ranged weapon whose sheet text says `shots 1(2)` (or `shots 1 reload 2`) is empty after its shots; then each attack with it goes to reloading for the given number of turns.
- **Cast time**: an ability with *Cast time* 2 or more is started with "cast", continued with "cast" (or "concentrate") on each of the next turns, once a turn, and goes off on the last one. Its cost is paid then. Any other action gives it up. **`castBreak`** `{ "stat": "will", "mod": "-3" }`: hurt while casting, roll that or lose it (`{INJURY}` is the hit).
- **`shock`**: `{ "per": "1", "max": 4, "applies": ["attack", "defense", "skill"] }`. Injury gives a penalty of injury ÷ per, at most `max`, to those rolls until the end of the victim's next turn. Hits add up to `max`.
- **Always hits**: an ability with *Hits: always* skips the attack roll, the defense and the resistance.
- **Mixed dice**: damage like `1d8+2d6+3` rolls both sizes (doubled or maxed together on a critical).

**Action modes** are rule actions with `"effect": "maneuver"`:
```json
{ "id": "feint", "effect": "maneuver", "aliases": ["feint"], "contest": { "stat": "weapon", "vs": "weapon" }, "target": { "defense": "-{MARGIN}", "uses": 1 }, "turns": 1 },
{ "id": "all_out_attack", "effect": "maneuver", "self": { "attack": 4, "uses": 1, "noDefense": true }, "then": "attack" },
{ "id": "all_out_defense", "effect": "maneuver", "self": { "defense": 2 } },
{ "id": "evaluate", "effect": "maneuver", "self": { "attack": 1, "uses": 1 }, "turns": 1 }
```
- `self` / `target`: modifiers to `attack`, `defense`, `damage`, `skill`, `resist`, `move`, `dr` (numbers or formulas), `noDefense`, and `uses` (gone after that many rolls).
- `contest`: a quick contest first, `weapon` (best weapon in hand), `defense` (best usable defense) or a stat / skill name. It must win; `{MARGIN}` is by how much.
- `then: "attack"`: it attacks as part of the same action.
- `turns`: 0 (default) lasts until the doer's next turn starts; n lasts through n of its turns (effects on the target count the doer's turns, so a feint carries over to your next attack).

The LLM is told what is in hand, ammo, a spell being cast, the action modes and the defense limits.

### Actions a turn

Each combatant gets one attack, ability or skill use a turn; moving is free. The LLM's plan is held to it (extra steps are skipped, and the review flags them); for your own characters it's your call. More actions come from **`{{extra-turn}}`** (or `{{extra-turn:2}}`) written in a trait or item on the sheet, from abilities that do **haste** (extra actions for some turns), and from effects in your effects library (below).

### Effects library

Every effect a fight knows is defined once, in **Extensions → NPC Book - Combat Mode → Effects library**: what `haste`, `resist <kind>` or `explosive <N>` does (extra actions, immunity, resistance or weakness, always-on modifiers, area attacks, triggers…). Nothing about them is built in except `{{extra-turn}}`. Share the library as an effects template (`effects.json`: Import / Export).

On a character sheet (NPC Book - Character Sheet), the **Effects** field of a trait, ability, item or attack is a searchable picker over this library while Combat Mode is installed, so an effect is always one you defined. The LLM is told the library's names when it makes a character, and names it makes up are dropped. Effects once written into rules templates (`macros`) move into the library the first time this version runs. See RULES.md → *Effects library*.

**Damage effects** (0.21.0): `damage <dice> <type>` is an effect, and an attack can have several, each with its own type. *Sword of cold* → *Swing*: `damage 1d8 damage-cut; damage 3 damage-cold`. An enemy immune to cold takes only the cut; immune to both, nothing. Effects also tell the character sheet which inputs to show (a `heal` brings its dice, a success roll and a target). See RULES.md → *Damage effects*.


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

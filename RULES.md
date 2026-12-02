# Rules pack (NPC Book - Combat Mode)

Go to **Extensions → TTRPG Rules → Combat Mode**, pick or create a template (the one built-in, *None*, is read-only: **Duplicate to edit**), write a JSON object into the box and click **Save**.

**Effects are not part of the rules any more.** Every effect (extra actions, resistances, area attacks, burning…) is defined once in the **Effects library** (Extensions → TTRPG Rules → Combat Mode → Effects library) and shared as an *effects template* (`effects.json`). Abilities and items on character sheets pick their effects from that list. See *Effects library* below.

This file describes exactly what the code reads (`src/core/rules.js`, `src/core/constants.js` and the engine in `src/engine/`). Character sheet numbers come from **NPC Book - Character Sheet** (see its RULES.md). How dice are rolled and read comes from the **Roll Dice game system pack** (see RollDice/RULES.md). This pack covers only the combat procedure.

---

## How saving works

1. The box must be valid JSON.
2. **Missing keys are filled from the defaults** in the copy fights use. The box and the template keep exactly what you wrote. Unknown keys are kept but ignored.
3. `downAtHp`, `deathAtHp` and every `hpRolls[].below / every / mod / dc / wakeHp` are checked when you save. If one doesn't parse, you get a warning and the fight uses the **default** for it (`downAtHp` → `"0"`, `deathAtHp` → `""`, the others → `""`).
4. Every other formula is not reported. If one doesn't parse, it silently becomes its default: `"1"` for `shock.per` and `bleeding.damage`, `""` (off) for all others: `hitLocations[]` / `bodies` `cap`, `cripple`, `sever`, `onCripple`/`onSever` `mods` and `roll.mod`; `castBreak.mod`; `stun.recover.mod`; `injuryRolls[].minInjury` / `mod`; `bleeding.minInjury` / `mod` / `critDamage`; `knockback[].roll.mod`; `fatigue.min`, `fatigue.effects[].mods` / `roll.mod`; `abilityRules[].cost` / `castTime` / `resistCap`; `rangeMods[].mod`; `aiming.bonus`; `rapidFire.*`; `situations[].mods` / `cost`; maneuver `self` / `target` / `count` / `state.mods`; `damageMargin`; `conditions[]` `mods` / `recover.mod` / `recover.dc` / `while`. Entries that need one are dropped when it is broken: a `knockback` entry without `yards`, a `fatigue.effects` band without `below`, an `abilityRules` `maintain` without `cost`. A broken `critSuccessMax` / `critFailureMin` counts as `null`.
5. Only the active template's name (an internal id made from it) is kept in the settings. **Built-in templates are never stored**: *Core rules* (the default) and *None* are read from the extension's code. Your own templates (a duplicate, an import, a new one) are stored, and the active one is read by its id. A template id that no longer exists (such as the removed *Generic (default)*) falls back to *Core rules*.
6. Each fight fetches the active template when it starts and keeps that copy for itself. Changes apply to **new fights** only.

---

## Formula language (combat formulas)

This is **not** the same as the sheet's formula language.

| Allowed | Notes |
|---|---|
| numbers, `+ - * /`, brackets, unary minus | |
| comparisons `< <= > >= == !=` | give 1 (true) or 0 (false): `({HP} < 0) * 2` |
| `floor ceil round abs min max sqrt pow log10` | `pow(a, b)`; `log10` of 0 or less is 0 |
| `if(test, then, else)` | `if({A_ST} >= 12, 2, 1)` |
| variables in **braces** | `{HPMAX}`, `{HP}`, `{FPMAX}`, `{FP}`, `{MOVE}`, `{DR}` of the combatant concerned, and each of its sheet attributes as `{A_<key>}` (`{A_ST}`, `{A_HT}`). Where two combatants are involved (pushes), the other one's are `{T_HP}`, `{T_ST}`… Each key below lists its own extra variables (`{MARGIN}`, `{INJURY}`, `{YARDS}`…). |
| roll variables | where a formula is about an attack or ability roll (`damageMargin`, `conditions`): `{S_<symbol>}` = the roll's net count of that symbol and `{L_<level>}` = 1 when the roll reached that level, else 0, for every symbol and level the Roll Dice pack defines (see RollDice/RULES.md → Extended dice, Result levels). Names are upper-cased and anything but letters, digits and `_` becomes `_`. |

A bare word that isn't a function is an error (`HPMAX` without braces fails). An attribute the sheet doesn't have makes the formula fail at run time, and the key falls back to its default.

---

## Modifier keys (`mods`)

Maneuvers (`self` / `target`), `conditions`, `postures`, `situations`, `fatigue.effects`, wound effects and `macros` all take `mods`: `{ key: formula }`. They add up. Every place reads the same keys:

| Key | Counts on |
|---|---|
| `attack` | its attack rolls |
| `defense` | its defense rolls (or its passive defense number) |
| `damage` | the damage it does |
| `skill` | its ability and skill rolls |
| `resist` | its saves, resist rolls, condition `recover` / `resist` rolls, wound rolls and low-HP rolls |
| `move` / `dr` | its Move / its DR |
| `aimed` | its aimed attacks: that much of the location's penalty is taken off (never past 0); the roll's math shows `aimed` |
| `all` | `attack`, `defense`, `skill` and `resist` (not the rest) |
| `attacked` | **anyone attacking it**: added to the attacker's roll (`"attacked": "2"` = it is easier to hit, `"-2"` harder) |
| `dice` | bonus dice (positive) or penalty dice (negative) on **every** roll it makes (see RollDice/RULES.md → bonus and penalty dice) |
| `dice_attack` · `dice_defense` · `dice_resist` · `dice_skill` | bonus / penalty dice on that kind of roll only (`dice_resist`: the rolls `resist` counts on) |
| `dice_attacked` | bonus / penalty dice for **anyone attacking it** |
| `pool_<kind>` | mixed pools only (Roll Dice pack `dice.kinds`): that many more (or fewer) dice of that kind on every roll it makes, e.g. `pool_boost`, `pool_setback`. Each kind has its own count: nothing is packed into one number (see RollDice/RULES.md → Mixed pools) |
| `var_<name>` | packs with dice variables (Roll Dice pack `dice.vars`): added to that variable on every roll it makes, e.g. `var_upgrade` adds to `{UPGRADE}`. The pack's own formulas then decide what the variable does (more dice, better dice…) |
| `actions_<kind>` | with `economy`: that many more (or fewer) actions of that kind this turn, e.g. `"actions_minor": "-1"` (a fumble costs the next minor action) or `"actions_primary": "-1"` (stunned: the next primary is lost). Never below 0. |
| any other name | one defense by its name (`dodge`, `parry`, `block`… as the game system pack names them): that defense only |

```json
"conditions": [
  { "name": "Off balance", "mods": { "dice_defense": "-1" }, "turns": 1 },
  { "name": "Exposed", "mods": { "dice_attacked": "1", "attacked": "1" }, "turns": 1 },
  { "name": "Steady", "mods": { "dice_resist": "1" }, "turns": 3 }
]
```
→ *Off balance* rolls one penalty die on its defenses and nothing else; whoever attacks an *Exposed* one gets a bonus die and +1; *Steady* gets a bonus die on its saves and resist rolls only.

```json
"conditions": [{ "name": "Focused", "turns": 2, "mods": { "var_upgrade": "1" } }]
```
→ With a pack whose dice read `{UPGRADE}`, a *Focused* character rolls with `{UPGRADE}` one higher for two turns.

Every modifier that counts on a roll is named in the roll's math in the log: `6 + 1 + 1 = 8 vs 10 (Punch) + 1 (Blessed) - 4 (lying down) = 7`.

---

## Key reference (with defaults)

### `name` (text, `"Generic (no book data)"`)

### `actions` (list: the 5 standard actions)
**The rules define every action; none is hard-coded.** The combat form, the [Actions] line the LLM sees and the parser use only this list (plus the `posture` action when the rules have `postures`). Each entry is `{ id, label, effect, skill, aliases, …maneuver fields }`.

- The default list (and the Core rules') is: `attack` (label **Weapon**: an inventory weapon in hand), `cast` (label **Ability**: one of the character's abilities), `move`, `flee` and `surrender`. Core rules add `wake`, `swap` (label **Swap held**, effect `ready`: take another weapon in hand; a primary action) and `reload` (label **Reload**, effect `reload`). Aim, hold and retreat are gone; a rules pack that wants one defines it itself (`effect: "aim"`, `"ready"`, `"reload"`, `"move_away"`). **Readying and reloading happen only through such an action**: without one in the rules, a weapon not in hand can't be taken up and an empty one can't be reloaded.
- `label` is the name the combat form shows (default: the id).
- `actionsComplete: true` (set on every template saved from now on) means the list is the whole list. An older template without it gets the standard actions it doesn't define put in front of its own, so it keeps working.
- `id` is lower-cased, and spaces become `_`.
- On the form, the Weapon action lists only weapons, the Ability action only abilities.
- **No weapon or ability named: memory.** The step uses the one this combatant used last (*previous used* on the form). Before anything was used: the weapon in hand, else the first weapon on the sheet; for an ability, an affordable one that fits the target. Reach and skill are not weighed.
- `effect` is one of `attack`, `ability`, `skill`, `maneuver`, `move_toward`, `move_away`, `aim`, `ready`, `flee`, `surrender`, `posture`, `wake` or `none`. Anything else becomes `none`.
- `effect: "wake"`: wakes an ally who passed out from exhaustion (see `fatigue.wake`), within `fatigue.wake.reach` yards. Its cost is `economy.costs.wake`.
- `effect: "posture"` with `posture` (a name from `postures`): the action takes that posture, at the cost `postures.moves` gives, e.g. `{ "id": "hit_the_dirt", "effect": "posture", "posture": "prone", "aliases": ["hits the dirt"] }`. With no `posture` the step names it. With postures in the rules there is also a built-in `posture` action ("goblin posture prone"); see `postures`.
- `aliases` are words the LLM's text is matched against, as word prefixes. Your actions are matched **before** the built-in ones.
- **Names come first.** An action word that is only part of a weapon or ability name in the step ("…Bolt", "…Strike", "Hold…") is not read as an action. A word that is the *whole* name still counts (a custom action whose alias is the ability's name). When the only action words in a step are inside a name, the step uses that name: an ability is cast, a weapon attacks.
- `effect: "attack"` with `skill`: rolls that skill (found by name) as a melee attack that the target can defend against. **It has no damage**, so the log says to adjust HP by hand. If the sheet doesn't have the skill, the step is skipped.
- `effect: "skill"`: rolls `skill`, or the weapon/skill named in the step. A check only, with no target effect.
- **`effect: "maneuver"`** (an action mode) also reads:

| Field | Meaning |
|---|---|
| `self` / `target` | Modifiers on the one doing it / on its target: the keys of *Modifier keys* (`attack`, `defense`, `dice_defense`, `attacked`, a defense name…), each a number or formula (`{MARGIN}` allowed), e.g. `"self": { "dodge": 2 }`. `noDefense: true` means no defenses at all. `uses: n` means the modifiers are gone after n rolls of that kind, e.g. a feint whose penalty lasts for the target's next defense only: `"target": { "defense": "-{MARGIN}", "uses": 1 }`. |
| `contest` | `{ stat, vs }` (each defaults to `weapon`): a quick contest first. Each side is `weapon` (best ready weapon), `defense` (best usable defense), or a skill or attribute name. The doer must win. `{MARGIN}` is how much it won by. |
| `then` | `"attack"`: the doer also attacks as part of the same action. |
| `turns` | 0 (default): until the doer's next turn starts. n: through n of the doer's own turns. Effects on the target count the doer's turns too. |
| `self.defenses` | n: after a failed defense, the doer may try n more, each a different kind (an all-out defense). The engine picks the best one left. |
| `self.actions` | n: n more actions this turn (an all-out attack that strikes twice). |
| `count` | with `then: "attack"`: how many attacks (formula, `{MARGIN}` allowed), each with the `self` modifiers (use `uses` to make them last for all of them). |
| `each` | `"weapon"`: each of those attacks uses a different ready weapon (two weapons). |
| `state` | `{ name, mods, stuck, noActions, noDefense }`: puts the target in a held state (grappled, pinned…) after the contest is won. `mods` are modifiers on the target (formulas on the combatant variables; not `{INJURY}` or `{MARGIN}`); `stuck`: it can't move away or flee; `noActions`: it loses its actions; `noDefense`: it can't defend. It lasts until the doer moves away, goes down or lets go. |
| `requires` | a state name: the target must be in it (a pin needs a grapple). |
| `ends` | a state name: winning ends it. On the doer (breaking free: the contest is against whoever holds it), else one the doer holds on the target (letting go). |
| `damage` | dice text (`"1d6 cr"`) or `"weapon"` (its best ready weapon): damage to the target when the maneuver works (a choke, a crushing hold). |

### `aimBonus` (number, `0`)
Added to the next attack after *aim*. **It is used only when the game system pack's `aim` is `null`.** The Generic d20 pack sets its own `aim` (+2).

### `aiming` (`{ bonus, maxTurns }`, `{ "bonus": "", "maxTurns": 1 }`)
When `bonus` is set it replaces the above: a formula on `{ACC}` (the weapon's accuracy: `Acc N` in its text, or a macro's `acc`) and `{TURNS}` (turns aimed in a row, at most `maxTurns`). Attacking ends the aim.

### `rangeMods` (list, `[]`)
Modifiers for distance. Each entry: `{ match, table, mod, to }`. `table` is `[{ upTo: yards, mod }]`: the first row whose `upTo` is at or above the distance counts (past the last row, the last row). `mod` is a formula on `{YARDS}`. An entry with an empty `match` applies to every **ranged** attack; one with `match` words applies to every attack or ability whose keywords match (so `"match": ["spell"], "mod": "-{YARDS}"` gives −1 a yard to spells, ranged or not). All matching entries add up. Positions are one line, so the distance is the gap between the two. `to` (optional): `"pool_<kind>"` or `"var_<name>"` sends the modifier to that pool kind or dice variable instead of the roll (for packs that add difficulty dice at range).

```json
"rangeMods": [
  { "table": [{ "upTo": 10, "mod": 0 }, { "upTo": 50, "mod": -2 }, { "upTo": 200, "mod": -4 }] },
  { "to": "pool_difficulty", "table": [{ "upTo": 5, "mod": 0 }, { "upTo": 30, "mod": 1 }, { "upTo": 100, "mod": 2 }] }
]
```
→ The first gives ranged attacks −2 past 10 yards and −4 past 50. The second, for a mixed pool, adds one difficulty die past 5 yards and two past 30.

### `rapidFire` (`{ bonus, hits, dodged }`, all `""`)
For weapons and abilities that fire several shots in one attack (`RoF 3` or `RoF 3x9` in its text; else a macro's `rof` / `recoil`, which also work on abilities that have no defense roll). `bonus` ({ROF}): added to the attack roll. `hits` ({MARGIN} {ROF} {RECOIL}): how many shots hit (at least 1, at most the shots fired; `Rcl N` in the text is `{RECOIL}`). `dodged` ({MARGIN} {RECOIL}): how many hits a made defense stops; with no `dodged`, a made defense stops all of them. Each hit does its own damage and lands at its own random location. The attack spends that many shots.

### `armorDivisors` (true / false, `false`)
`true`: an armor divisor in the damage text, `2d cut (2)` or `pi (0.5)`, or a macro's `armorDivisor`, divides the target's armor (rounded down; 0.5 doubles it).

### `retreatBonus` (number or object, `0`)
A number is added to **any** defense rolled while retreating. An object gives a bonus per defense, by the pack's defense names: `{ "dodge": 3, "parry": 1, "block": 1 }`; `default` covers defenses not listed (missing = 0). **It only works when the pack has `defense.model: "active"` and `defense.retreat: true`.** The built-in Classic 3d6 pack has `retreat: false`, so retreating gives nothing there.

### `critSuccessMax` / `critFailureMin` (number, formula or `null`, `null`)
When set, they replace the pack's critical totals for this fight. A **number** is fixed: success is `dice minimum`–`critSuccessMax`, failure is `critFailureMin`–`dice maximum`, and the crit mode becomes `total`. A **formula** on `{SKILL}` (the value rolled with, modifiers included) moves with skill; it becomes the pack's `crit.successMax` / `crit.failureMin` (see RollDice/RULES.md). Example: `"critSuccessMax": "4 + min(2, max(0, {SKILL} - 14))"` is 4 up to skill 14, 5 at 15 and 6 from 16 on. A broken formula is ignored. What a critical hit **does** is still the pack's `crit.effect`.

### `damageMargin` (formula, `""`)
Added to the damage of every hit, before armor, from how much the attack won by. `{MARGIN}`: by how much the attack roll beat its target number, the defense roll (with `defense.model: "opposed"`), or, for a save, by how much the target failed it. Also `{N}`, `{LEVEL}` and the roll variables `{S_x}` / `{L_x}`. Example: `"{MARGIN}"` adds every point of margin, `"floor({MARGIN} / 2)"` half of it. A hit with no roll behind it (always hits) adds nothing. A macro's `damageMargin` replaces it for that attack.

### `minDamage` (number, `0`)
The lowest rolled damage, applied **before** armor. Separately, any damage that gets through armor always does at least 1 injury.

### `corpseState` (text, `""`; Core rules `"fresh"`)
The corpse every combatant leaves when it dies (`c.corpse`), until an effect's `corpse` changes it. `animate` reads it. `""`: no corpse.

### `escapeDistance` (number, `50`; Core rules `30`)
*flee* succeeds once the combatant is this many yards from every opponent.

### Effects library and Bestiary belong to the rules template
**Each rules template has its own effects library and its own Bestiary.** Picking another template switches to them: its default effects and the ones you made while it was in use, and its enemies. A template brings its default effects in its rules under `effects` (a list of effect definitions, the same shape as the effects library's); the Core rules bring the core effects. They go in once (one you delete stays deleted); *Restore core effects* puts them back. An older install's single effects library and Bestiary go to the template in use when this version first starts. A Bestiary card already in a scene keeps working when another template is picked.

### Item attack charges
An item attack with its own charges (the character sheet's attack [+] Uses / charges) gets a pool named "<attack> charges": one a use, and the attack is refused when it is out. When the fight's summary is sent (**End & send summary** only), the charges left are written back to the item (window.NPCBookSheet.setAttackCharges), unless they recharge after combat.

### `fleeEndsFight` (`true` / `false`, `false`; Core rules `true`)
`true`: a combatant that gets away (*flee*) ends the fight. The log says "Combat over: X ran away"; the fight state keeps `ranAway` (the ids) and the combatant `ranAway: true`.

**Move: + / −.** The Move action's form has a **+ / −** toggle next to Yards: + (the default) moves toward the target, − away from it (a step with `dir: "-"`). The toggle stays as set for that combatant's actions this turn and is back to + on its next turn.

### `downAtHp` (formula, `"0"`) and `deathAtHp` (formula, `""`)
At or below `downAtHp` a combatant is down. At or below `deathAtHp` it is dead. `""` means no death from HP. Results are rounded.

### `hpRolls` (list, `[]`)
Rolls tied to low HP. Each entry, with its default after normalizing:

| Key | Default | Values |
|---|---|---|
| `name` | `"Roll N"` | Shown in the log. It also identifies the roll's progress, so keep names unique. |
| `applies` | `"down"` | `down` · `up` (only while still fighting) · `any` |
| `below` | `""` (any HP) | formula: only at or below this HP |
| `when` | `"turn"` | `turn` (on its turn, not the turn it went down) · `act` (before it acts; *hold* needs no roll) · `hit` (each time it's hurt) |
| `every` | `""` | for `hit`: one roll per band of this many HP below `below` (each band only once) |
| `stat` | `""` | what is rolled: a sheet key (`HT`) or a role name (`health`). `""` means dice + `mod` only. **A name that isn't found uses a skill with that exact name, else rolls against 10, with no warning.** |
| `mod` | `""` | formula added to the roll. With a `stat`, the combatant's `resist` modifiers (macro `mods.resist`, buffs, conditions) are added too. |
| `dc` | `""` | formula: the number to reach (roll-over packs only) |
| `successes` / `failures` | `1` / `1` | how many it takes |
| `onSuccess` | `"none"` | `none` · `wake` · `stable` |
| `onFailure` | `"none"` | `none` · `down` · `dead` |
| `critSuccess` | `""` | `""` (counts as one success) · `none` · `wake` · `stable` |
| `critFailure` | `1` | how many failures a critical failure counts as |
| `hitFailures` | `0` | failures added each time it's hurt while the roll applies (not for `when: "hit"`) |
| `wakeHp` | `""` | formula: HP on waking (`""` means it keeps its HP) |

### `initiative` (`{ mode, stat, ties }`, `{ "mode": "side", "stat": "", "ties": "side" }`)
- `side`: your side, then theirs. With a `stat`, the side with the highest single score goes first (a tie: the side picked in the fight setup); the log says so. Without one, the fight setup decides.
- `stat`: highest `stat` first.
- `roll`: the pack's dice + `stat`, rolled once. With extended dice (faces, pools, kinds) it is the pack's own roll, and its total is the score.

For `stat`, `speed` and `move` read the sheet's speed and move roles. Any other value is an attribute key or role name. Ties go to the higher score, then to `ties`: `side` (your side first) · `roll` (a roll-off) · `order` (the order they were added to the fight). With `stat`/`roll` the fight setup offers an ambush.

### `hitLocations` (`{ random, default, list, armor, uncovered }`, off while `list` is empty)
- `random` is dice like `3d6`. The `NdM` form is required.
- An unaimed hit lands on the location whose `roll` totals (`"9-10"`, `"8, 12"`) match. If none matches, it lands on `default`.
- `armor`: `"total"` (default) uses the combatant's one DR everywhere (all armor items added up). `"location"`: the DR at a location is the DR of the worn armor items that cover it (NPC Book - Character Sheet sends each armor item with what its stat text says it `covers`, e.g. `DR 4 covers torso, groin`), plus DR from macros and conditions, plus the location's own `dr`.
- `uncovered`: with armor by location, what an armor item that names no location counts for: `"all"` (default, everywhere) or `"none"`.
- Each `list` entry has these fields:
  - `name`: required.
  - `roll`: `""` means it can only be aimed at.
  - `mod`: the attack modifier when aimed.
  - `dr`: extra armor.
  - `mult`: `{ type: n }`, keys lower-cased. It replaces the usual wound multiplier for those types.
  - `multOther`: the multiplier for types not in `mult`. `null` means the usual one.
  - `cap`: a formula for the most injury one hit there can do.
  - `groups`: other names for it (`["arms", "limbs"]`), used by `covers`, by aiming and by `injuryRolls.locations`.
  - `cripple`: formula (combatant variables only, no `{INJURY}`): injury at or above this cripples it. The injury before `cap` counts.
  - `sever`: formula (combatant variables only, no `{INJURY}`): injury at or above this severs it (crippled too). `severTypes`: only these damage types sever (`[]` = any).
  - `track`: `"hit"` (default): one hit must reach the number · `"total"`: all injury there adds up.
  - `severTrack`: the same for `sever` only (default: as `track`). With `track: "total"` and `severTrack: "hit"`, the location is crippled once its injury adds up to `cripple`, and severed by one hit of `sever`.
  - `severOnCrit`: `true`: a critical hit **aimed** at this location severs it, whatever the injury.
  - `holds`: how many things it holds (a hand: 1). Crippled or severed, those are lost: what it held is dropped when `onCripple`/`onSever` says `drop`, at most what the working hands can hold stays in hand (with `held.weapons`), and with no working hand left only attacks named in `held.free` can be used.
  - `onCripple` / `onSever`: `{ drop, mods, stun, down, dead, roll, condition, text }`. `condition`: a rules condition name (or a list) put on then, e.g. `"Bleeding 2"`; a stacking one stacks per location. `drop: true` drops what it holds; `mods` are lasting modifiers (formulas, e.g. `{ "move": "-floor({MOVE} / 2)" }`) for the rest of the fight; `stun`: turns stunned; `down` / `dead`: true; `roll`: `{ stat, mod, onFailure }` (outcomes as in `injuryRolls`); `text`: shown in the log.
- Wounds are listed to the LLM and kept for the fight.

### `bodies` (object, `{}`)
More hit-location tables, by name: `{ "quadruped": { random, default, list, armor, uncovered } }`, each like `hitLocations`. A combatant uses one when one of its macros has `body` (see macros), e.g. a trait `{{body quadruped}}` on a Bestiary card or NPC sheet. Others use `hitLocations`. Aiming, random rolls, armor and wounds all follow the target's own table.

### `held` (`{ weapons, free, hands, offHand }`, `{ "weapons": 0, "free": [], "hands": 0, "offHand": "" }`)
What is in hand. **Only what is in hand attacks and parries.** Attacks whose name contains a `free` word (punch, kick…) are always ready, and so are abilities.

| Key | Default | Meaning |
|---|---|---|
| `weapons` | `0` | More than 0 turns this on. Without `hands`: how many weapons can be held at once. |
| `hands` | `0` | More than 0: count **hands** instead, a primary hand and an off-hand. **Only weapons are held** (an item with an attack); a weapon takes the hands its character sheet says (item `hands`: 1 or 2, 1 when not set); a two-handed one fills both. A parry with a weapon needs that weapon in hand; a defense from any other item (a shield's block, armor) works without being held. |
| `free` | `[]` | Words of attacks that are always ready. |
| `offHand` | `""` | Formula: a modifier on attacks made with what is in the off-hand (`"-2"`; `""` = none). Those attacks also have the keyword `off-hand`, so a macro with `"only": ["off-hand"]` can cancel it (ambidexterity). |

- **What it starts holding**: what the fight setup says (each card's *Stats*: one dropdown per hand), which starts as the character sheet's Equipment tab (NPC Book - Character Sheet `held`: which item is in which hand). When the sheet says nothing, its best weapons. Anything that isn't a weapon (a shield, a lantern) is never put in a hand.
- **Only what is in hand attacks.** The player's *Weapon* list offers only weapons in hand (and free attacks); an attack that names one not in hand (the LLM's plan) is skipped and costs nothing.
- **Switching** is the rules' own action with `effect: "ready"` (Core: **Swap held**, a primary action); its list offers what isn't in hand. It costs what `economy.costs.ready` says, or with no `economy` the action itself. A one-handed item goes into an empty hand, else replaces the primary; a two-handed one puts both away.
- **Reloading**: a weapon with shots (`shots 1(2)` in its text, or the `reload` effect) that is empty **can't shoot**: the attack is skipped and nothing (no ammo) is spent. The rules' action with `effect: "reload"` (Core: **Reload**) reloads it, at `economy.costs.reload` (else `ready`), or what the weapon's `reload` effect says (bow: minor, crossbow: primary). Its list offers the weapons with shots or an ammo type.
- **Ammo types**: a weapon whose sheet entry sends `ammo: [{ type, item, per, left, choices: [{ item, left, mod, dmg, macros }] }]` (NPC Book - Character Sheet: a Consumes set to an ammo type, e.g. a bow and `arrow`) is loaded with one of those items at a time; each is an ammo pool of its own. What the loaded item does goes on the shot: `mod` on the attack roll, `dmg` on the damage, `macros` (its effects: `burn`, `armor-pierce 5`…) as if written on the attack. **Reload** has a **Load with** list of the choices with what is left of each, preselected with the item last loaded (else the one in it now, else the first with some left); reloading with another kind switches it (also when still loaded). With nothing of that type carried the weapon starts unloaded, and with nothing loaded it can't shoot ("no arrow loaded"). The LLM is told what each weapon is loaded with and what else it can load, and "reload … with fire arrows" in its plan picks that item. *End & send summary* writes the ammo shot back to each item and the kind last loaded to the sheet (`setLoadedWith`, Sheet API v2.2).
- **Do it is off** (with the reason on it) for an attack with an empty weapon (**Unloaded**: no shots left, or nothing of its ammo type loaded) and for a Reload that has nothing to do (**Fully loaded**: shots loaded = its capacity, e.g. 1/1, or 5/5 for a 5-shot magazine, while 4/5 may reload; picking another kind of ammo is a switch and is allowed), or nothing to load (**No arrow to load**, **Out of Fire arrows**).
- **In hand bar**: above *Left this turn*, each weapon in hand with a state shows it: shots loaded (`1/1 loaded`, `empty · reload`), ammo left, charges left. The weapon list itself shows only the name and skill.
- **Put away (stowed)**: a character sheet whose rules have an `equipFlag` (NPC Book - Character Sheet: e.g. *Sheathed* vs *In the pack*) sends the items it has put away as `stowed`. Readying one of them costs `economy.costs.ready_stowed` when the rules set it (else the usual `ready`); once out, it is out for the rest of the fight. The LLM is told which weapons are put away and what drawing one costs. A sheet without an `equipFlag` sends none, and nothing changes.
- **Quick draw / quick reload**: the macro attack fields `ready` and `reload` (see *macros*) change what readying or reloading that weapon costs, after a roll. A failed roll costs its `onFailure` (default the whole turn) and nothing is readied.
- A crippled hand (hit locations with `holds`) drops what it held; counting hands, the off-hand's item goes first.
- **When the fight ends** with **End & send summary** (only then; *End without summary* changes no sheet), what the fight changed goes back to each character sheet: what it holds (`setHeld`; only with `hands`), health and resources left (`setCurrent`: Health, Fatigue / FP and the other resource pools; the next fight starts from them, and the sheet's *Restore* puts them back to full), ammo shot (`setItemQty`: the ammo item's quantity), item charges used (`setAttackCharges`, `setItemCharges`). Charges that recharge after every fight are not written. Summons are skipped. (Items breaking is not part of any shipped rules.)

```json
"held": { "weapons": 2, "hands": 2, "free": ["punch", "kick"], "offHand": "-4" }
```
→ A character with a shortsword in the primary hand attacks and parries with it, and blocks with its shield (never held). Its dagger is not in hand: no parry with it, no attack with it until it is taken up with the rules' ready action (into the free off-hand). A dagger in the off-hand attacks at -4.

### `economy` (`{ kinds, extra, costs, uses }`, off while `kinds` is empty)
What a combatant can do each turn, and what each action costs. Every name and number is yours.

| Key | Default | Meaning |
|---|---|---|
| `kinds` | `[]` | `[{ name, per }]`: the kinds of action and how many of each a turn (`[{ "name": "main", "per": 1 }, { "name": "move", "per": 1 }]`). Names are lower-cased. |
| `extra` | the first kind | Extra actions (haste, `{{extra-turn}}`, macro `actions`, a maneuver's `self.actions`, one owed from last turn) are of this kind. |
| `costs` | `{}` | What each action effect costs: keys are effects (`attack`, `ability`, `skill`, `maneuver`, `aim`, `move_toward`, `move_away`, `flee`, `ready`, `reload`, `posture`, `none`, `surrender`) or a rules action's own `cost`; `ready_stowed`: readying a weapon its sheet has put away (`stowed`; not set = `ready`). A cost: `"free"` · a kind's name (`"move"` = one of it) · `"<n> <kind>"` (`"2 main"`) · `"turn"` (the whole turn: only as its first action, and it uses everything) · `"never"` (not allowed; also a cost naming a kind that doesn't exist). Not listed = free. |
| `uses` | `{}` | `{ kind: [other kinds] }`: a cost of that kind may be paid with the others once it has run out (`{ "move": ["main"] }`: a main action spent on moving). |

- A rules action (`actions[]`) can have its own `cost`, which wins over `costs`.
- A posture change costs what `postures.moves` says; with no `moves`, `costs.posture` (else one action).
- The LLM's plan is held to what is left (the review flags steps that can't be paid). Your own characters are held to it too: the action's button is greyed out and says what is spent ("Main spent") until you tick **Override resource**, which lasts for that character's current turn only and is cleared when its next turn starts. Reactions and chained steps don't pay.
- The LLM sees `[Action economy]`: the kinds, every action's cost, and each combatant's *actions left*.
- **Without `economy`** the old way stays: one action a turn for attacks, abilities, skills and maneuvers (readying too with `held`); moving and the rest are free.

```json
"economy": {
  "kinds": [ { "name": "main", "per": 1 }, { "name": "move", "per": 1 } ],
  "extra": "main",
  "costs": { "attack": "main", "ability": "main", "skill": "main", "maneuver": "main", "aim": "main",
             "move_toward": "move", "move_away": "move", "flee": "move", "ready": "move", "reload": "move", "posture": "move" },
  "uses": { "move": ["main"] }
}
```
→ Each turn: one main action (attack, cast, drink a potion, aim) and one move action (move, retreat, draw or switch a weapon, change posture). Moving twice is allowed (the second uses the main action); attacking twice is not.

### `actionForms` (object, the engine's defaults below)
Which fields the action form shows for each action, and which optional fields sit behind its **[+]**. An optional field is off until you add it from [+], can be taken off again with its ×, and is off again when you pick another action. Only the fields in use go into the step.

`{ "<action id or effect>": { "fields": [...], "optional": [...], "labels": { "<field>": "text" } } }`

- Fields: `target`, `weapon` (a weapon or ability), `yards`, `location` (aim at a hit location; offered only when the target has locations), `power` (extra energy; offered only for an ability with `scale`), `mod` (your own modifier), `posture` (the posture to change to). `ability` and `aim at` are read as `weapon` and `location`.
- A key may be an action id (`move`, `cast`, one of your `actions`) or an effect (`move_toward`, `ability`…). The action id wins over its effect. A key you give replaces the engine's default for that key; keys you leave out keep the default.
- An action in `actions[]` can have its own `form` with the same shape, which wins over both.
- With no target field, a move goes toward (or away from) the nearest opponent.
- `labels` renames a field on that form (`"weapon": "Ability"`).

| Key | `fields` | `optional` (behind [+]) |
|---|---|---|
| `attack` | target, weapon | location, mod |
| `ability` | target, weapon | power, location, mod |
| `skill`, `maneuver` | target, weapon | mod |
| `move_toward`, `move_away` | yards | weapon (labelled "Ability"), mod |
| `posture` | posture | weapon (labelled "Ability") |
| `aim` | target, weapon | location |
| `ready`, `reload` | weapon | none |
| `flee` | none | weapon (labelled "Ability") |
| `surrender`, `none` | none | none |

```json
"actionForms": {
  "attack": { "fields": ["target", "weapon"], "optional": ["location", "mod"] },
  "move":   { "fields": ["yards"], "optional": ["weapon", "mod"], "labels": { "weapon": "Ability" } }
}
```
→ Attack: *Action | Target | Weapon / ability | [+] | Do it*, with Aim at and Mod behind [+]. Move: *Move | Yards | [+] | Do it*, with Ability and Mod behind [+].

### `attacksPerWeapon` (number, `0`)
How many attacks each weapon can make per turn. 0 means no limit.

### `shock` (`{ per, max, applies }`, `{ "per": "1", "max": 0, "applies": ["attack","defense","skill"] }`)
`max` 0 means off. Otherwise injury gives `−floor(injury / per)` to the `applies` rolls, adding up to at most `−max` in total, until the end of the victim's next turn. `per` is a formula over the victim (`{HPMAX}`…).

### `castBreak` (`{ stat, mod }`, `{ "stat": "", "mod": "" }`)
When someone casting over several turns is hurt, they roll `stat` + `mod` or lose the spell. `{INJURY}` is the hit. `stat: ""` means casting is never broken.

### `stun` (`{ defense, recover }`, `{ "defense": -2, "recover": { "stat": "", "mod": "" } }`)
`defense`: the modifier to defenses while stunned. Being stunned is one state: stuns from several sources give this modifier once (the worst one), and each still runs out on its own. `recover`: with a `stat`, a stun doesn't run out after its turns: at the end of each of the stunned one's turns it rolls `stat` + `mod` and the stun ends on a success. For a state with its own roll and DC per source, use `conditions`.

### `injuryRolls` (list, `[]`)
Rolls when one hit does a lot of injury (a major wound…). Each entry must set at least one of `minInjury`, `locations` or `types`; an entry with none of them is dropped.

| Key | Default | Meaning |
|---|---|---|
| `name` | `"Wound roll N"` | Shown in the log. |
| `minInjury` | `""` | formula ({INJURY} {HPMAX}…): only hits doing at least this much. |
| `locations` | `[]` | only hits at these locations (names or groups). |
| `types` | `[]` | only these damage types (or attack keywords). |
| `stat`, `mod` | `""` | the roll (`mod` may use {INJURY}). The combatant's `resist` modifiers are added. With no `stat`, `onFailure` happens without a roll. |
| `onFailure` / `onSuccess` | `"none"` | `none` · `stun` · `knockdown` (stunned, named knocked down) · `down` · `dead` |
| `turns` | `1` | how long a stun lasts (when `stun.recover` isn't set). |
| `worse` | `[]` | `[{ by: n, then }]`: failing by n or more leads to `then` instead (the largest that fits). |
| `condition` | `""` | the name of one of the rules' `conditions`: put on when the roll fails (with no `stat`: every time). Its formulas get `{INJURY}` and `{MARGIN}` (by how much the roll failed). |

### `bleeding` (`{ minInjury, types, every, stat, mod, damage, critDamage, stopMargin }`, off while `minInjury` is `""`)
A hit doing at least `minInjury` ({INJURY}) of `types` (`[]` = any) starts bleeding. Every `every` of its turns the bleeder rolls `stat` + `mod` ({INJURY} = all bleeding injury so far); a failure loses `damage` HP (formula), a critical failure `critDamage` (or `damage`). A critical success, or a success by `stopMargin` or more, stops it.

### `knockback` (list, `[]`)
Pushes on every hit that matches: `[{ match, yards, dir, who, roll, onFailure, when }]`.

| Key | Meaning |
|---|---|
| `match` | damage types or attack keywords (`["cr"]`); `[]` = every hit. |
| `yards` | formula: {DAMAGE} (the damage rolled, before armor), {INJURY}, {MARGIN}, the target's `{T_…}` and the attacker's own variables. Under 1 yd: nothing. |
| `dir` | `away` (default) · `toward` (a pull, stopping 1 yd off) · `teleport` (moved, no roll to stay standing). |
| `who` | `target` (default) or `self` (the attacker moves). |
| `roll` | `{ stat, mod }` ({YARDS} = the push): the one moved rolls; on a failure, `onFailure` (`knockdown` · `stun` · `none`). |
| `when` | `hit` (default) or `injury` (only when injury got through). |

The line has no front or back: away means further from whoever pushed (or from the center of an explosion).

### `attrDefaults` (object, `{}`)
Stats a combatant's sheet may not have, worked out from its own numbers when the fight starts: `{ "LimbHealth": "floor({HPMAX} / 3)" }`. A sheet that has the stat (its own Limb Health, lowered by a trait) keeps its value. Formulas then read it as `{A_LIMBHEALTH}`.

### `countUp` (list, `[]`)
Resources shown **counting up**, by name (`"FP"` = the first resource, whatever the sheet calls it): what was used, out of the maximum, instead of what is left. `["Fatigue"]`: a character who paid 4 shows *Fatigue 4/15*, the log says it *gains* 4 Fatigue, the LLM reads *Fatigue 4/15 used*, the roster's box takes what was used, and the end-of-fight summary says where it stands. The engine still keeps what is left, so every rule reads the same either way: costs and `pay` are what goes on it, `fatigue.min` / `effects[].below` and `{FP}` are what is left; `{FPUSED}` (= `{FPMAX} - {FP}`) is what was used, e.g. `"below": "-1"` = past the maximum.

### `fatigue` (`{ min, hpPerFp, effects }`, `{ "min": "", "hpPerFp": 0, "effects": [] }`)
For the first resource (FP), however it goes down: spent, or damaged by an attack with `track` set to it. `wake` (`{ reach, fp, onHit, hitCondition }`, `{ 1, "", false, "" }`): one who passed out from a `status: "down"` band can be woken by an ally's `wake` action within `reach` yards; with `onHit`, a hit that leaves it standing wakes it too, and `hitCondition` (a condition name) is put on. It wakes with `fp` FP (formula; `""` = 0, as tired as it can be without passing out). `min` (formula): how low FP can be spent (`""` = 0, so an ability costing more than is left can't be used; `"-{FPMAX}"` lets it go below 0). `hpPerFp`: HP lost for each FP spent below 0. `effects`: `[{ below, mods, status, roll, text }]` bands: while FP is at or below `below` (formula), `mods` apply (formulas, e.g. `{ "move": "-floor({MOVE} / 2)", "dodge": "-2" }`); `status: "down"` puts it down; `roll` (`{ stat, mod }`) is rolled each time FP is spent in that band, and a failure puts it down. `text` is shown once when the band starts.

### `abilityRules` (list, `[]`)
Rules for abilities whose keywords match (`match`: `["spell"]`; `[]` = every ability): `{ match, cost, castTime, resistCap, maintain }`.
- `cost`: formula on {COST} (the sheet's cost), {LEVEL} (the ability's level) and {N} (extra energy steps): what it costs now. **{LEVEL}** is the sheet's value for the ability plus the always-on macro `mods.skill` (and `all`) that apply to it; passing buffs, situations and fatigue are left out. The same {LEVEL} is used in `scale`, `area`, `rof` and `damageMargin`.
- `castTime`: formula on {CAST} (the sheet's cast time), {LEVEL}, {N}, {COST}.
- `resistCap`: formula on {SKILL} (the caster's value) and {RESIST} (the target's resist value): the most the caster rolls at against a target that resists.
- `maintain`: `{ cost, every, resource }`: a buff, debuff or haste it puts on someone doesn't end when its turns run out while the caster can pay `cost` (formula); then it lasts its turns again. A caster who is out of the fight or can't pay lets it end.

Several entries can match; they apply in order.

### `situations` (list, `[]`)
Things true for the whole fight (rain, darkness, a mana level): `[{ name, text, on, mods, only, blocks, cost }]`. They are ticked in the fight setup (`on` = ticked by default) and can be switched during the fight (buttons on the turn panel).
- `text` is told to the LLM ("rain: water everywhere").
- `mods`: modifiers on everyone (formulas, keys as in maneuvers), for attacks and abilities whose keywords match `only` (`[]` = all rolls).
- `blocks`: keywords of attacks and abilities that can't be used while it is on.
- `cost`: formula on {COST}: the cost of matching (`only`) abilities.

### `conditions` (list, `[]`)
Named states of your own: being held fast, asleep, shaken, wounded, regenerating… An attack puts one on with the macro attack field `condition`, an injury roll with `injuryRolls[].condition`, or it is on by itself with `while`. (How someone stands, crouches or lies is a posture: see `postures`.)

| Key | Default | Meaning |
|---|---|---|
| `name` | required | Shown in the log and to the LLM. Matched case-insensitively. |
| `text` | `""` | Shown in the log when it is put on. |
| `mods` | `{}` | Modifiers on the one who has it, the keys of *Modifier keys* (`attack`, `dice_attack`, `attacked`, `dice_attacked`, `all`, a defense name…). Formulas, worked out when it is put on (with `while`: all the time). |
| `noActions` / `noDefense` / `stuck` | `false` | It can't act · can't defend · can't move away (or flee). |
| `turns` | `1` | How many of its own turns it lasts. `0`: until it is shaken off with `recover`, or for the rest of the fight when there is no `recover`. With both `turns` and `recover`, whichever comes first ends it. |
| `stacks` | `false` | `false`: putting it on again refreshes it, whoever does it. `true`: one per source (each counts). |
| `recover` | none | `{ stat, mod, dc }`: at the end of each of its turns it rolls `stat` + `mod` (+ its `resist` modifiers and resist dice), and it ends on a success. `dc` (formula) is the number to reach in roll-over packs; in roll-under packs it is added to the roll as a modifier. With no `dc`, the pack's normal difficulty. |
| `resist` | none | `{ stat, mod, dc }`, read like `recover`: a roll **when it is put on**. Made: it isn't put on (the log says so). The hit's damage or other effect still happens; only this condition is kept off. Use it for "a save against the condition, not the damage". |
| `perTurn` | none | `{ hp: formula, fp: formula, <resource name>: formula }`: at the end of each of its owner's turns, each one gains (positive) or loses (negative) that much. HP and resources never go above their maximum when gaining. Dice are allowed and rolled each turn (`"1d6 + 1"`, `"-1d6"`). `fp` (or the first resource's own name) is the first resource; any other name is a resource of that name. Healed above the down threshold, a downed one is back on its feet. With `while` it works every turn the formula is true ("regenerates while badly hurt"). Like damage over time, it skips the first turn end when it was put on during its owner's own turn. |
| **form fields** | none | What the one who has it **is** while it lasts, over its own sheet (a timed change of form: Ethereal, Enlarged, Shrunk, Stone skin…): `phase`, `affects`, `immune`, `immuneExcept`, `damageTaken`, `woundMult`, `woundMultAt`, `body`, `noWounds`, `injuryCap`, and `reach` (yards added to its melee reach). Each reads like the macro field of the same name (see `macros`). When the condition ends, so does the form. |
| `concentration` | `false` | `true`: kept up by the one who put it on. One such condition at a time per caster (putting a new one on ends the older one, wherever it is), and it can be lost when the caster is hurt (the rules' `concentration` roll). |
| `endOnDamage` | `false` | `true`: it ends as soon as the one who has it takes damage (asleep, charmed…). |
| `fixed` | `false` | `true`: it is fixed on one combatant, the one the trigger effect `fixate` names (berserk, a taunt, a sworn foe). While that one is still in the fight, every attack, harmful ability, maneuver, aim and move toward goes at it (the log says so, the LLM is told), and it can't move away or flee. Put on again while it has a target, it keeps that target. |
| `until` | `""` | `"dead"` · `"down"`: it ends on its own once its target (from `fixate`) is dead (or fled), or out of the fight. |
| `fixedOn` | `""` | `"source"`: with `fixed`, and no `fixate` naming someone, it is fixed on **the one who put it on** (taunted by, charmed by, afraid of). |
| `behavior` | `"attack"` | What being fixed means: `attack` (as above) · `flee` (it can only get away: no attack, harmful ability, maneuver, aim or move toward anyone; "Frightened of bo: can only get away") · `spare` (it never attacks or harms that one; "Charmed by bo: won't harm them"). |
| `confused` | `false` | `true`: its attacks and harmful abilities go at someone at random (friend or foe; the log says who). |
| `absorb` | `""` | Formula (dice allowed, rolled when put on): **temporary health**. Damage comes off it first; what is left over hits HP. Used up, the condition ends ("bo's Shielded absorbs 8 (2 left)"). |
| `blocksReactions` | `false` | `true`: the one who has it can't react (block, parry, dodge, counter-spell): its reactions fail. Core: `Guard Broken` (the `break-guard` effect, Breach), 1 turn. |
| `blocksHits` | `""` | Formula (rolled when put on): the next that many hits from the other side are **stopped outright** (no damage, no conditions), whatever they would have done. Used up, the condition ends ("bo's Shielded stops ash's Sword Attack and is gone"). Core: `Shielded` (Arcane Shield) stops 1. |
| `on` | `[]` | Triggers (see *Triggers*) that the one who has it gets while it lasts: "while stone-skinned, damage is halved". |
| `while` | `""` | A formula on the one who has it: the condition is on by itself whenever the formula is not 0, and its `mods` follow the formula as values change (e.g. a penalty that grows with lost HP). It is never put on or taken off, so `turns`, `stacks`, `recover` and `resist` don't apply. The log says when it starts and stops applying ("bo is now Reeling: -2 all", "bo is no longer Reeling"), checked after every action, at the end of a turn and after an edit by hand. |

Formula variables: `{HP}`, `{A_x}`… are the one who has it; the one who put it on is `{T_HP}`, `{T_x}`… (`{T_WILL}` for its attribute `Will`). Also `{MARGIN}` (what the attack won by), `{INJURY}` (injury rolls) and the roll variables `{S_x}` / `{L_x}` of the attack roll. `mods` may hold dice (`"dr": "1d6"`: rolled once, when it is put on). An extra action a condition gives (*haste*) ends with the condition that holds it up: when a concentration condition ends, the haste it brought ends too. `mods`, `recover` and `resist` are worked out once, when the condition is put on, so a `dc` of `"10 + {T_WILL}"` keeps the DC of whoever put it on. `perTurn` is worked out each turn (its `{T_x}` are the one who put it on, as it is then).

An ability that only puts a condition on is written with `fx: none` and the macro attack field `condition`; the log then shows the condition (not "no automatic effect"). Its own save is either the ability's `dc` + `resist` on the sheet (made: nothing happens) or the condition's `resist` (made: only the condition is kept off).

```json
"conditions": [
  { "name": "Held fast", "mods": { "defense": "-3" }, "stuck": true, "noActions": true, "turns": 0, "recover": { "stat": "Will", "dc": "10 + {T_WILL}" } },
  { "name": "Reeling", "mods": { "all": "-2" }, "turns": 2 },
  { "name": "Hurt", "while": "{HP} < {HPMAX}", "mods": { "all": "-floor(({HPMAX} - {HP}) / 3)" } },
  { "name": "Dazed", "mods": { "dice_attack": "-1" }, "turns": 2, "resist": { "stat": "Will", "dc": "10 + {T_WILL}" } },
  { "name": "Mending", "turns": 3, "perTurn": { "hp": "2" } },
  { "name": "Smoldering", "turns": 3, "perTurn": { "hp": "-1d6" } },
  { "name": "Knitting", "while": "{HP} < {HPMAX} / 2", "perTurn": { "hp": "1" } }
]
```
Timed forms, concentration and conditions with triggers (the names and numbers are only examples):
```json
"conditions": [
  { "name": "Ethereal", "turns": 10, "phase": "ethereal", "affects": ["ethereal"], "concentration": true, "text": "out of phase with the material world" },
  { "name": "Enlarged", "turns": 10, "reach": 1, "mods": { "damage": "1d4", "attacked": "1" }, "concentration": true },
  { "name": "Shrunk", "turns": 10, "woundMult": { "crush": 2 }, "woundMultAt": "all", "mods": { "attacked": "-2" } },
  { "name": "Asleep", "turns": 0, "noActions": true, "noDefense": true, "endOnDamage": true },
  { "name": "Stone skin", "turns": 5, "on": [{ "at": "damage", "effect": { "damage": "floor({DAMAGE} / 2)" } }] }
]
```
→ A spell with the attack field `condition: "Ethereal"` (and `hits: auto`, `aim: self`) makes its caster ethereal for 10 turns: nothing material touches it and it touches nothing material; it ends early if the caster loses concentration. *Enlarged* reaches one yard further, does +1d4 and is easier to hit. A *Shrunk* one takes double crushing injury everywhere. *Asleep* ends when hurt. *Stone skin* halves every hit's damage before armor.

→ *Dazed*: a Will roll against 10 + the Will of whoever dazes it; made, it isn't dazed (the hit's damage still counts). *Mending* heals 2 HP at the end of each of its turns for 3 turns, *Smoldering* burns 1d6 each turn, and *Knitting* heals 1 HP a turn while it is under half HP.

### `concentration` (`{ stat, mod, dc }`, off while `stat` is empty)
The roll a combatant makes when it is hurt while it keeps up `concentration` conditions. `mod` and `dc` are formulas with `{DAMAGE}` (the injury it just took). Failed: every condition it keeps up ends.
```json
"concentration": { "stat": "Con", "dc": "max(10, floor({DAMAGE} / 2))" }
```
→ Hurt for 14 while keeping up *Enlarged* on an ally: a Con roll against 10; failed, the ally is back to normal size.

### `armorTracks` (list, `[]`)
Damage tracks other than HP (the macro attack field `track`: Sanity, Stress, Strain…) that armor protects. By default none: armor only stops HP damage.
```json
"armorTracks": ["strain"]
```
→ Armor counts against damage to *Strain*, but not to *Sanity*.

### `countdowns` (list, `[]`)
Something that happens after a number of rounds, every fight: `{ text, turns, end, summon, effect }`. At the end of each round every countdown goes down by one; at 0 it happens and the `countdown` stage of the triggers runs. `end: true`: the fight ends then, whatever else is going on, and the LLM narrates why. `summon: { name, count }`: that many of that character join the fight (a Bestiary or library card, or a character in the scene, by name). `effect`: any trigger effect (see *Triggers*). `text` alone: it only happens in the story (the LLM is told and narrates it).

The fight's own countdowns are set at the fight setup (*Countdowns*, where you can change or remove them), and the story LLM sets them too: before the start tag it writes `[countdown 5: the hostage is shot | end]`, `[countdown 3: guards arrive | summon Guard 2]` or `[countdown 2: the alarm sounds]`, one per line. During the fight the combat LLM can add one the same way in its NARRATION, and a trigger with the effect `countdown` starts one. The LLM sees every countdown and how many rounds are left (`[Countdowns]`).
```json
"countdowns": [{ "text": "the tide comes in", "turns": 6, "effect": { "condition": "Waist-deep" } }]
```
→ After six rounds everyone standing is *Waist-deep* (a countdown's `conditionOn`: `player` or `enemy` for one side only). A bank hostage scene: the story LLM ends its message with `[countdown 5: the hostage is shot | end]` and the start tag; after five rounds the fight is over, and the closing narration is told why.

### `hooks` (list, `[]`) and `reactions` (`{ stages, list, ask, perEvent }`, none by default): triggers
**Triggers** are home-brew callbacks at the decision points of a fight. They let a ruleset change or break any rule there (defend with another stat, strike back on a good defense, halve damage, counter a spell, spend symbols, end the fight) without any change to the engine. They come from four places:
- `hooks`: for everyone, always (rule-wide home-brew).
- `reactions.list`: for everyone, as reactions.
- a macro's `on` (see `macros`): for the character the macro is on (a trait, an item or an ability, from its Effects field or notes).
- a condition's `on`: for whoever has that condition right now.

A trigger with `reaction: true` is a **reaction**: it only works at the stages listed in `reactions.stages` (none by default, so a ruleset without reactions has none), never while stunned or down, and it pays its `cost` (with `economy`: `"1 reaction"`). Any stage can be made a reaction stage.

**One reaction per event** (`reactions.perEvent`, `0` by default = no limit). With `1`, each combatant uses at most one reaction on one event (one hit, one cast): asked or not, so an LLM-controlled combatant never blocks, parries and dodges the same hit. A reaction counts once it is used, even when its roll fails. Core: `1`. The same effect from several rows of one character (a parry from two weapon skills) is one trigger, not two; a `held` trigger (a shield's block) and a row's own stay apart.

**Asking the player** (`reactions.ask`, `false` by default). With `"ask": true`, a combatant **you** control doesn't react on its own: a pop-up asks you first. It says what is happening ("ogre's Club Attack would hit kara by 2") and lists every reaction you may use at that moment with its cost and what it does, plus **Don't react**. You pick one or none. A trigger's own `ask` wins over the ruleset's (`true`: always ask, also for a hook that isn't a reaction; `false`: never ask). LLM-controlled combatants always decide on their own: their reactions fire when they can. While the pop-up is open, the step waits; nothing of it is in the log yet. When you answer, the step runs from its start with **the same dice**, so the attack you saw is the attack that happens. The question is saved with the fight: a reload keeps it, and Undo goes back to before the step.

**Order and chaining.** At each stage, everyone else's triggers go first and then the subject's own (an enemy's counter comes before the caster's own effects). Each trigger sees what the ones before it left: after a `damage` change, the next one reads the new `{DAMAGE}`. A condition that a trigger puts on at a stage, with its own `on`, answers that same stage too. A trigger that sets off more triggers (a `strike`, a `condition`) goes a few levels deep at most.

**Row triggers.** A macro's `on` written on one ability or attack row (in its Effects field) answers that row's own uses only: a `declare` trigger on *Firebolt* doesn't fire when the same character swings a sword. Events that come at the character (a hit, damage) still reach it.

**Phases.** An attack or ability on a target in a phase it can't reach (an *ethereal* one) stops before anything is rolled or paid: "can't reach … · step skipped". Defenses work the same way: a defense can't be used against an attack from a phase it can't reach.

| Field | Default | Meaning |
|---|---|---|
| `name` | `""` | Shown in the log ("ogre reacts: Shield"). |
| `at` | required | The stage (table below). |
| `who` | `self` | Whose event it answers: `self` (it happens to the one with the trigger) · `other` (the other one in it: the attacker of a hit, the target of an attack) · `ally` · `enemy` · `any`. |
| `only` | `[]` | Keywords the attack or ability must have (as macro `only`). At `condition`: condition names (`"Bleeding*"` = every name starting so). At `defense` / `defended`: also the defense used, by its name or kind (`parry`, `dodge`…). |
| `if` | `""` | Formula: only when it is not 0. The stage's variables, the owner's (`{HP}`, `{A_x}`…, `{AC}`, and `{DEFENSE}`: its passive defense number), the other one's (`{T_x}`, `{T_AC}`, `{T_DEFENSE}`) and the last roll's (`{S_x}`, `{L_x}`). |
| `reaction` | `false` | A reaction (see above). |
| `cost` | `""` | An `economy` cost; it must be payable, then it is paid. |
| `pay` | `{}` | `{ resource: formula }`: resources spent (spell slots, strain, a Fate point…); it needs them: with less than that left (or a resource it doesn't have) it doesn't fire. |
| `ask` | unset | `true`: the player is asked first (see above) · `false`: never asked · unset: as `reactions.ask` says, for reactions. |
| `perTurn` / `perFight` | `0` | At most that many uses (0 = no limit); `perTurn` counts again from its owner's turn start. |
| `roll` | none | `{ stat, mod, dc, fallback }`: a roll first; failed, it is used up and its effect doesn't happen. `stat` is an attribute, role or skill name, or `"weapon"` (the best melee weapon in hand: a parry; with no melee weapon in hand the trigger can't be used) or `"row"` (the ability or attack the effect is written on: a counter-spell with its own spell skill). `fallback`: what it rolls with when the character has no such stat or skill (Core: a Block rolls `Shield`, untrained `Body`). |
| `effect` | `{}` | What it does (effect keys below). |
| `text` | `""` | Logged when it fires (the LLM reads the log). |

| Stage | When | Variables | What `mod` / `cancel` do there |
|---|---|---|---|
| `turnStart` / `turnEnd` | its owner's turn starts / ends | | |
| `declare` | an attack or ability is chosen, before anything is paid | `{LEVEL}` `{COST}` `{N}` | `mod`: + to its roll · `cancel`: it doesn't happen |
| `cast` | an ability is used and paid for | `{LEVEL}` (its level) `{COST}` (what it cost in all) `{N}` (extra energy steps) | `cancel`: countered (the cost stays spent; a summon it makes doesn't arrive) |
| `roll` | an attack roll is made | `{ROLL}` `{MARGIN}` `{SUCCESS}` `{S_x}` | `mod`: + to the roll (a spent luck point, spent advantage) · `cancel`: it fails |
| `hit` | an attack would hit (before any defense roll); subject = the one hit | `{ROLL}` `{MARGIN}` | `mod`: raises its defense against this attack (below 0 it misses) · `cancel`: a miss |
| `defense` | before the defense roll; subject = the defender | `{MARGIN}` `{D_<defense>}` | `mod`: + to the defense roll · `cancel`: stopped · `defendWith` |
| `defended` | a defense stopped the attack | `{MARGIN}` `{D_<defense>}` (`{D_PARRY}` = 1 when it was a parry; by name and by kind) | `strike` |
| `damage` | damage is rolled, before armor; subject = the one hit | `{DAMAGE}` | `mod`: + to the damage · `damage`, `armor` · `cancel`: none lands |
| `damaged` | damage landed | `{DAMAGE}` `{INJURY}` | |
| `condition` | a condition is about to be put on; subject = who gets it | `{MARGIN}` | `cancel`: it isn't |
| `move` | it moves toward or away | `{YARDS}` | `cancel`: it doesn't move |
| `down` | it goes down or dies | `{HP}` `{DEAD}` | |
| `countdown` | a countdown goes off (everyone's triggers answer) | | |

**Effect keys** (all optional; every formula may hold dice, `"2d8 + 4"`, rolled when it fires): `mod` (formula; at `damage` it goes on the damage, so the next trigger reads it in `{DAMAGE}`) · `cancel` (`true`) · `damage` (formula: the damage becomes this) · `armor` (formula: the armor against this hit) · `defendWith` (`{ stat, mod }`: defend with this roll instead) · `strike` (`true` or `{ roll, weapon, mod }`: an attack on the other one, at any stage, with the owner's last-used weapon (or the one `weapon` names). By default it is a real attack: rolled with `mod` added, against the target's defense or armor class, the target defending as planned. With `"roll": false` it is a blow that just lands: its damage and conditions, no roll) · `condition` (a rules condition name, or a list) and `conditionOn` (`self` · `other`) · `fixate` (`subject` · `other`: the condition put on is fixed on the stage's subject, e.g. whoever is about to get a condition at `condition`, or on the other one; see conditions `fixed` / `until`. Never on its own holder) · `endCondition` (a name, `"Name*"` for every name starting so: it ends on the owner, or wherever the owner keeps it up or put it on) · `ends` (names, `*` as above) and `endsMax`: they end on the one `conditionOn` names, whoever put them on (at most `endsMax`; 0 = all) · `pools` (`{ resource: formula }`: + gains, − loses) · `hp` (formula) · `countdown` (`{ text, turns, end, summon, effect }`: starts one) · `summon` (`{ name, count, turns, side }`: `count` and `turns` are formulas; `turns` 0 = to the end; `side`: `own` (default) or `enemy`) · `endFight` (text: the fight ends now) · `hurt` (formula: the other one in the event loses that much HP, no armor: a reflected blow, thorns) · `knockdown` (`true` / `"other"`: the other one falls into the knockdown posture · `"self"`: the owner does) · `aura` (`{ radius, condition, hits }`: the condition, a name or a list, on everyone within `radius` yards of the owner: `hits` `allies` (default, the owner too) · `enemies` · `all`) · `strike` also takes `target: "next"` (an attack on another enemy of the owner, the nearest one that isn't the one in this event: *cleave* at `down`) · `text` (logged). At `down`, the other one is whoever did the damage that took it down.

```json
"reactions": {
  "stages": ["hit", "cast"],
  "list": [{ "name": "Counter", "at": "cast", "who": "enemy", "reaction": true, "cost": "1 reaction", "pay": { "Spell slots": "1" }, "roll": { "stat": "Arcana", "dc": "15" }, "effect": { "cancel": true }, "text": "counters the spell" }]
},
"hooks": [
  { "name": "Will defense", "at": "defense", "who": "self", "only": ["mental"], "effect": { "defendWith": { "stat": "Will" } } },
  { "name": "Riposte", "at": "defended", "who": "self", "if": "{MARGIN} >= 3", "effect": { "strike": true } },
  { "name": "Spend advantage", "at": "roll", "who": "self", "if": "{S_ADVANTAGE} >= 2", "effect": { "mod": "1" } }
],
"macros": [
  { "name": "shield-spell", "text": "+5 defense when hit, as a reaction", "on": [{ "name": "Shield", "at": "hit", "reaction": true, "cost": "1 reaction", "perTurn": 1, "if": "{MARGIN} < 5", "effect": { "mod": "5" } }] },
  { "name": "ritual", "params": ["turns"], "text": "a ritual: done after {turns} rounds", "on": [{ "name": "Ritual", "at": "cast", "who": "self", "effect": { "countdown": { "text": "the ritual is done", "turns": "{TURNS}", "effect": { "summon": { "name": "Bound spirit" } } } } }] }
]
```
→ An ability with *shield-spell* in its Effects field: when its owner would be hit by less than 5, it spends its reaction and the attack misses. Any spell caster may spend a spell slot and an Arcana roll to counter an enemy's ability. Anyone hit by a `mental` attack defends with Will instead of a skill. A defense made by 3 or more strikes back. Two advantage symbols left on an attack roll give +1. An ability with `ritual 3` takes three rounds after it is used, then a bound spirit joins its caster's side.

```json
"reactions": {
  "stages": ["hit", "move"],
  "ask": true,
  "list": [{ "name": "Opportunity attack", "at": "move", "who": "enemy", "reaction": true, "cost": "1 reaction", "perTurn": 1, "effect": { "strike": true } }]
},
"hooks": [
  { "name": "Riposte", "at": "defended", "who": "self", "only": ["parry"], "effect": { "strike": { "roll": false } } },
  { "name": "Second wind", "at": "turnStart", "who": "self", "ask": true, "perFight": 1, "if": "{HP} < {HPMAX} / 2", "effect": { "hp": "1d10 + 2" } }
]
```
→ Moving away from an enemy lets it make one real attack roll against the mover (an LLM-controlled enemy does it on its own; when **you** could, a pop-up asks). A parry that works lands a blow back without a roll; a dodge doesn't. Below half HP at the start of its turn, a character you control is asked once a fight whether to heal 1d10 + 2.

**Reserved names.** A macro param can't be named like a variable the engine fills in at that place (`{N}`, `{LEVEL}`, `{COST}` in `scale`; `{MARGIN}`, `{DAMAGE}`, `{DEFENSE}`… in `on`): the macro is turned off with an error that says which one to rename.

### `spend` (list, `[]`): what a roll's left-over symbols buy
For Roll Dice packs with symbols and a `spend` list (see RollDice/RULES.md → Extended dice). Each entry names one of the pack's spend options, the stage it is offered at, and what it does, as a trigger effect: `{ name, at, effect, text }`. After the stage's triggers, the one who rolled (the attacker at `hit`…`damaged`, the actor at `declare`…`roll`) spends: a player gets a pop-up with the symbols left, a − / + for each option and **Done**; an LLM-controlled combatant buys as much as it can, in list order. Each buy is its effect once. What was spent is gone for later stages of the same roll.

```json
"spend": [
  { "name": "Extra damage", "at": "damage", "effect": { "mod": "1" } },
  { "name": "Knock down", "at": "hit", "effect": { "condition": "Prone", "conditionOn": "other" }, "text": "the target falls" }
]
```
→ With a pack whose `spend` has *Extra damage* (1 advantage) and *Knock down* (2 advantage): a hit with 3 advantage left can knock the target down at `hit` and add 1 damage at `damage`.

### `postures` (`{ list, moves, default, knockdown }`, off while `list` is empty)
How a combatant stands, crouches, sits, lies… Every name, modifier and cost is yours; the engine only reads them.

| Key | Default | Meaning |
|---|---|---|
| `list` | `[]` | `[{ name, words, text, mods, against }]`. `name`: shown everywhere, matched case-insensitively. `words`: phrases in a plan that mean "take this posture" (`["crouch", "kneel"]`); the first word may take an ending, so `"get up"` also reads "gets up". `mods`: modifiers while in it (*Modifier keys*), formulas on the one in it, read live. `against`: `[{ only, mods }]`, modifiers that count only for attacks whose keywords match `only`, e.g. `{ "only": ["ranged"], "mods": { "attacked": "-2" } }` = harder to hit with ranged attacks. On defense and `attacked` keys the keywords are the attacker's weapon or ability. |
| `moves` | `[]` | `[{ from, to, cost }]`: what changing posture costs. `from` / `to` are posture names or words, or `"*"` (any). `cost`: `"free"` (no action), `"action"` or a number (that many actions), `"turn"` (the whole turn: only as its first action, and it uses all of them), `"never"` (not allowed; also any cost the engine doesn't know). With `economy`, also a kind (`"move"`, `"2 main"`). The most exact entry wins: `from` + `to`, then `"*"` → `to`, then `from` → `"*"`, then `"*"` → `"*"`. **With `moves`, a change that no entry covers isn't allowed. With no `moves` at all, every change costs `economy.costs.posture` (else one action).** |
| `default` | the first in `list` | The posture fighters start in. |
| `knockdown` | `""` | A posture name: a knockdown (wound outcome `knockdown`, a failed knockback roll, the free-form *knock down*) also puts the target in it. |

- **Starting posture**: the one picked in the fight setup (each card's *Stats*), which starts as the character's live posture in NPC Book's scene (the posture on its scene card, e.g. *Lying down* or *Sitting*; sent by NPC Book - Character Sheet as `posture`, matched to a name or word here, case ignored), else `default`. Name your postures like NPC Book's states (or give them those words) so they match. Anyone not starting in the default is named at the top of the log ("ash starts Prone (-4 attack)").
- **Changing**: the LLM writes `posture <name>` or one of the words ("goblin gets up", "orc drops prone"); you pick *posture* and the posture on your turn. Costs come from `moves`, from the posture it is in at that moment. The LLM's plan is held to the actions left (the review flags it); your own characters are only counted. A stunned one can't change posture. Reactions don't pay.
- The roster's posture dropdown sets it by hand, with no cost.
- The LLM sees each combatant's posture, and for its own combatants what each change costs now.

```json
"postures": {
  "list": [
    { "name": "Standing", "words": ["stand up", "get up", "rise"] },
    { "name": "Crouching", "words": ["crouch", "kneel"], "mods": { "move": "-{MOVE} / 2" }, "against": [ { "only": ["ranged"], "mods": { "attacked": "-2" } } ] },
    { "name": "Sitting", "words": ["sit", "sit down"], "mods": { "defense": "-2", "move": "-{MOVE}" } },
    { "name": "Prone", "words": ["go prone", "drop prone", "lie down", "lying down", "hit the dirt"], "mods": { "attack": "-4", "defense": "-3", "move": "1 - {MOVE}" },
      "against": [ { "only": ["melee"], "mods": { "dice_attacked": "1" } }, { "only": ["ranged"], "mods": { "dice_attacked": "-1" } } ] }
  ],
  "moves": [
    { "from": "*", "to": "Prone", "cost": "free" },
    { "from": "Standing", "to": "Crouching", "cost": "free" },
    { "from": "Crouching", "to": "Standing", "cost": "free" },
    { "from": "Prone", "to": "Crouching", "cost": "action" },
    { "from": "Prone", "to": "Standing", "cost": "turn" },
    { "from": "*", "to": "*", "cost": "action" }
  ],
  "default": "Standing",
  "knockdown": "Prone"
}
```
→ Dropping prone is free from anything; crouching and standing up from a crouch are free; from prone, a crouch takes one action and standing up the whole turn; every other change (sitting down, getting up from sitting…) takes one action. A character whose sheet says *Lying down* (`"lying down"` is one of Prone's words) starts the fight Prone.

### `skipTurnsMax` (number, `0`)
More than 0: during your turn, while someone is concentrating on a cast over several turns, **Let time pass** moves up to this many turns on at once: only casts go on (and conditions, bleeding and low-HP rolls), nobody else acts, and it stops as soon as a cast goes off. A cast of 3600 turns can be started and finished in two clicks.

### `narrative` (object, the engine's defaults in `src/core/narrativeRules.js`): free-form actions
What a **free-form action** (the *Free-form* action: anything typed in words, "I throw a chair at him", "I demand they surrender") can be, and how it is rolled. Each key the template sets replaces the default's whole key; keys it leaves out keep the defaults. Patterns are regular-expression sources, matched case-insensitively.

| Key | What it is |
|---|---|
| `intents` | List, checked in order; the first whose `match` fits the words is used, and one with no `match` is the fallback. Each: `id`, `label`, `effect` (a key of `effects`), `mode` (`attack`: an attack the target defends against · `contest`: the target resists · `check`: one roll nobody resists · `narrative`: no roll), `match`, `skills` (skills tried first, by name), `stat` (else this role is rolled: `strength`, `agility`, `mind`, `health`, `will`, `perception`), `resist` (the roles the target resists with, the best one), `melee` (it needs the target within reach), `weaponSkill` (with no skill from `skills`: the best weapon skill is rolled), `situation` (modifiers, below). The defaults: finish off, improvised attack, surrender, persuade, restrain, shove, disarm, feint, other. |
| `situation` kinds (in an intent) | `targetHurt` (the `targetHurt` bands) · `compare { role, div, max }` (the actor's role minus the target's, divided by `div`, at most ±`max`) · `actorHurt { below, mod, text }` (the actor under that share of its HP) · `outnumbered { max }` (the actor's side's fighters minus the target's, at most ±`max`) · `fallen { max }` (+1 for each of the target's side that fell, fled or gave up, up to `max`) · `stunned { mod }` (the target is stunned) · `nearDeath { below, mod }` · `words { match, mod, text }` (the words say so). |
| `effects` | `{ id: { text, condition } }`: what a success does. The engine applies `damage`, `surrender`, `bind`, `knockdown`, `disarm`, `distract`, `kill` and `none` (the LLM narrates); `condition` (`{ name, kind, turns, stat, mod }`) is put on the target. |
| `targetHurt` | Bands `[{ atLeast, mod, text }]` by the target's share of HP left, first match wins. |
| `improvised` | The improvised-weapon attack: `intent` (the intent it is used for), `objects` / `hitWords` / `throwWords` (patterns), `sizes` (`{ key: { label, n, add, throwRange, penalty, match } }`: dice, damage add, throw range × ST, to-hit penalty), `sizeOrder`, `defaultSize`, `types` (damage type patterns) and `defaultType`, `strength` (the role for ST), `bonus` (a formula on `{ST}`) with `bonusMin` / `bonusMax`, `maxDice`, `addMin` / `addMax`, `minRange`, `skills` (`{ thrown: [...], swung: [...] }`), `stat` (when no skill is found) and `longThrow { from, per, max }` (past `from` yards: −1, and −1 more for each further `per` yards, at most −`max`). |
| `supernatural` | A pattern: what a character without powers can't attempt (spells, teleporting…); such an action is refused. |
| `immovable` / `liftVerbs` | Patterns: what nobody can lift or throw, and the verbs that mean lifting it. |

### `defaultRangedRange` (`100`), `defaultMove` (`5`), `defaultHp` (`10`)
Used when a sheet gives no range, Move or HP.

### Effects library (and the old `macros` key)
An effect is what a trait, item, attack or ability does by rule. You define each effect once, in **Extensions → TTRPG Rules → Combat Mode → Effects library** (search, **New**, **Import**, **Export**, **Restore defaults**, and a row per entry with **Edit**, **Export** and **Delete**; Edit is the effect as JSON). The character sheet's libraries use the same window. **Restore defaults** replaces the whole library with the template's defaults: every entry you made, and every change you made to a default, is deleted. It warns first, and its **Yes** only works after a 3-second countdown. Export the library first to keep a copy. On a character sheet, an ability's or item's **Effects** field is then a picker over that library: you pick `haste`, or `resist` and type its value (`resist cold`). Without Combat Mode the sheet's field is free text.

The library is saved as an **effects template**: `effects.json`, `{ "format": "combat-mode-effects", "version": 1, "effects": [ … ] }`. Import accepts that file, a bare list, or a rules template that still has `macros`. On import, an effect with a name you already have is replaced, kept, or the whole library is replaced (you pick).

Each entry has the fields in the table below (they are the same as the old home-brew macros). Names are lower-case words joined by `-`. Nothing is hard-coded: an effect that isn't in the library does nothing, and the sheet marks it.

Where definitions come from, the later one winning on the same name:
1. Old character sheet rules that still have `macros` (sent with each character).
2. Old Combat rules templates that still have `macros`.
3. **The effects library.**

The first time this version runs, the `macros` of every stored Combat and character sheet rules template are copied into the library (names already there are kept). A fight keeps the library as it was when the fight started. `{{name}}` written in notes still works as before.

| Field | Default | Meaning |
|---|---|---|
| `name` | required | Lower-cased. A letter first, then letters, digits and `-`. Anything else drops the entry. |
| `aliases` | `[]` | Other names for the same macro. |
| `params` | `[]` | Names for the arguments, in order (letters and `_`). In formulas a param is a variable in braces, `{TIMES}` (case ignored); in text fields `{times}` is replaced by what was written. |
| `defaults` | `{}` | `{ param: value }` used when the macro is written without that argument. |
| `text` | `""` | A short description, shown to the LLM next to the combatant (`{param}` filled in). |
| `actions` | `""` | Formula: extra actions a turn. |
| `actionsTimes` | `""` | Formula: actions a turn are multiplied by this (rounded down, at least 1). Several multiply together. |
| `actionCost` | `""` | With `economy`: what an attack or ability costs instead of its usual cost (an economy kind, `"minor"`; a param may fill it). With `only`, just the matching attacks / abilities; written on one ability or attack row, that row only. The last matching effect wins. |
| `reloadDown` | `""` | Formula: reloading costs this many actions less (fast reload). |
| `actionCost` with `only` naming an action's effect | | `"only": ["ready"], "actionCost": "minor"`: that rules action (here readying a weapon: *Swap held*) costs this instead of the rules' `economy.costs` (quick-draw). |
| `while` | `""` | A formula on the character (combatant variables, and `{HANDS_USED}`: how many hands are full now, a two-handed item counts 2): its `mods` count only while it is not 0, read live (duelist: `"while": "{HANDS_USED} <= 1"`). |
| `guards` | `false` | `true`: a guardian. An attack or one-target ability from the other side at an ally of it that stands farther from the attacker, on the same side of the attacker, goes at the guardian instead (the nearest one). Allies in front of it, areas and spots are not covered. |
| `abilityCost` / `costSkill` | `""` | Formula (`{COST}` = the usual cost): what an ability costs instead. `costSkill`: only abilities rolled with that skill (a param may fill it: `focus: Fire Magic`); `only` narrows it more. |
| `immune` | `[]` | Keywords (`"{keyword}"` or a fixed word, `"*"` for everything). A hit from the other side whose keywords contain one has no effect at all: no damage, and no ability effect (stun, poison…). |
| `damageTaken` | `[]` | `[{ "match": "{keyword}", "mult": formula }]`: injury from a matching hit from the other side is multiplied by `mult` (`0.5` resistance, `2` weakness, `0` none). Applied after armor and the wound multiplier; a hit that gets through still does at least 1 unless `mult` is 0. |
| `mods` | `{}` | Always-on modifiers, each a formula, the keys of *Modifier keys* (`attack`, `dice_attack`, `attacked`, `dice_attacked`, `all`…). They add up with conditions. `damage` may hold dice, `"1d6"`, `"{N}d6 + 2"`: they are rolled with every damage roll (doubled / maxed on a critical like the rest; dice can only be added). Any other key is the name of one defense, `"block": "{N}"`, and changes only that defense. |
| `only` | `[]` | Keywords: `mods` (and dice in `mods.damage`) only count for attacks and abilities whose keywords match, e.g. `["spell"]` for a bonus to spells only. For attack, skill and damage it is the user's own attack; for defense, resist and dr it is the incoming attack (`"only": ["spell"], "mods": { "resist": "{N}" }` resists spells better). Also chooses which attacks get the attack fields below. |
| `immuneExcept` | `[]` | Keywords of attacks that get through this combatant's `immune` anyway. |
| `cantDeal` | `[]` | Keywords (`"*"` = everything): damage from this combatant's attacks and abilities with one of them does nothing (a ghost whose blows can't hurt). |
| `phase` | `""` | A named state (`"insubstantial"`). Attacks and abilities between combatants in different phases do nothing, both ways. |
| `affects` | `[]` | Phases this combatant can still affect (`"normal"` = combatants with no phase, `"*"` = any). |
| `body` | `""` | The name of one of the rules' `bodies`: this combatant's hit-location table. |
| `woundMult` | `{}` | `{ type: formula }`: this combatant's own wound multiplier for those damage types, replacing the attack's. |
| `woundMultAt` | `"base"` | `base`: a location's own multiplier still wins · `all`: `woundMult` wins at every location too. |
| `injuryCap` | `""` | Formula (params and combatant variables, no `{INJURY}`): the most injury one hit can do to it. |
| `noWounds` | `false` | `true`: no crippling or severing at its locations. |
| `immuneConditions` | `[]` | Names of rules conditions it never gets (`"Bleeding*"` = every name starting so): an undead that can't bleed. The log says it is immune. With a param, `{ "params": ["what"], "immuneConditions": ["{what}"] }`, written `no-condition: Severed limb` (a `:` keeps the spaces). |
| `on` | `[]` | Triggers (see *Triggers*) the character gets, wherever the macro is written: "a reaction when hit", "on a made defense, strike back", "a ritual done in N rounds". Params are filled in (`{TURNS}` in formulas, `{name}` in text fields). |
| `pools` | `{}` | `{ resource name: formula }`: added to that resource (now and its maximum) when the fight starts (a blessing or ritual done before the fight). `"FP"` or the first resource's name for FP. |
| `conditions` | `[]` | Conditions the effect **brings with it** (each the same shape as the rules' `conditions`): a `burn` effect with its own *Burning*, a `fear` effect with its own *Frightened*. They are there in every fight whose effects library has the effect, so an effect needs no rules to work. A rules condition of the same name wins. |

### Damage effects (effects API 2)
Three more fields on an effect definition:

| Field | Default | Meaning |
|---|---|---|
| `kind` | `""` | `damage-type`: the effect names a damage type. It does nothing on its own; it is picked as the type of a `damage` effect (or of `resist`, `weak`, `immune`). |
| `damageType` | the name without `damage-` | For a `damage-type` effect: the type word it stands for (`damage-cold` → `cold`). |
| `ui` | `{}` | What the character sheet shows for it. `fields`: `{ param: widget }`, one input per param (`dice`, `damageType`, `number`, `text`, `condition`, `attribute`, `skill`, `resource`). `uses`: ability blocks it brings with it when picked (`successRoll`, `vsRoll`, `resist`, `dc`, `save`, `hitType`, `target`, `delivery`, `cost`). |

The core library has `damage-cut`, `damage-pierce`, `damage-blunt`, `damage-fire`, `damage-cold`, `damage-shock`, `damage-poison`, `damage-arcane`, `damage-necrotic` and `damage-holy`, and the effect **`damage <dice> <type>`**. An attack or ability can have any number of `damage` effects, and each is a separate damage part:

- *Sword of cold*, attack *Swing*: `damage 1d8 damage-cut; damage 3 damage-cold`. A hit rolls 1d8 cut and adds 3 cold.
- A target with `immune damage-cold` (or `immune cold`) takes only the cut. A target immune to cut and cold takes nothing. `resist cold` halves only the cold part.
- Each part gets its own armor and wound multiplier. Push, knockback and similar on-hit effects happen once (on the first part).

The sheet's own `Damage` field (the older way) still works and is the first part.

**Where a macro is written decides what it applies to.** NPC Book - Character Sheet sends a macro for each entry in a row's **Effects** field and each `{{…}}` in its **notes**, and says which row it is on (`row`): a trait or an item (the character as a whole, and that item's attacks), an ability, or one attack of an item. **A name never does anything**: an item called "Sword of Haste" or a trait called "Extra Attack" has no effect unless its Effects field (or a `{{…}}` in its notes) says so. Effects are optional: a spell such as *Wish* can have none and only notes, which the LLM reads and narrates. A macro written on an ability or one attack **only works on that row**: its `mods` count for that ability or attack only, and it never changes the character as a whole (a `phase` written on a spell doesn't make its caster ethereal: use a condition for that).

**Attack fields** (written directly in the definition, or inside an `attack` object). These apply to the attack or ability the macro is written on (the same item or ability), or, with `only`, to the combatant's attacks whose keywords match.

| Field | Meaning |
|---|---|
| `area` | `{ radius, falloff, center, hits, defenses, defended, scatter }`. The attack is rolled at a spot (no defense): the target's position, or the user's with `center: "self"`. Everyone within `radius` yards of it is hit (`hits`: `all` · `enemies` · `others`); because positions are one line, two combatants "2 yd away" are both 2 yd from the spot. `falloff` ({YARDS} from the spot, {RADIUS}) multiplies the damage before armor (`"1"` = full damage everywhere); 0 or less: no effect. `defenses`: defenses the ones caught may roll (`["dodge"]`); a made one avoids it, or halves it with `defended: "half"`. `scatter` ({MARGIN} = by how much it missed): a miss lands that many yards short or past instead (`""` = a miss does nothing). An ability with an area affects everyone caught (damage, or its effect, each resisting on their own). **An area ability with a `dc` and `resist`** (a save) is read like a one-target one: the user doesn't roll, and everyone caught except the user saves against the DC on their own (half damage on a made save with `save: half`; a made save stops an effect and its conditions). Helpful effects (heal, buffs) don't call for a save. With `defense.model: "opposed"`, the `defenses` of those caught are compared with the placement roll. |
| `frag` | `{ damage, radius, skill, hits, defenses }`: fragments. Everyone within `radius` of the spot is attacked at `skill` ({YARDS} from the spot; default `10`); a success hits `hits` times ({MARGIN}; default `1`); each hit does `damage` (`"1d6 cut"`, `"3 cut"`) at its own random hit location. `defenses`: as for `area`. Works with or without `area`. |
| `push` | one push or a list, as in the rules' `knockback`, for this attack only. |
| `armorDivisor` | formula: divides armor (when `armorDivisors` is on). |
| `armorPierce` | formula: that much of the target's armor doesn't count: off its DR, or, with a pack whose armor adds to an armor class / Defense number, off that number (the roll's math shows `armor-pierce`). Not below 0. |
| `heal` | dice text (`"1d6"`, `"2d6+2"`; a param's text goes in as written: `heal 2d6`): the one it hits or is used on heals that much (never above its max). Healed above the down threshold, it is back up. |
| `restore` | `{ resource: formula }`: those resources of the one it is used on go up by that much (`{ "Fatigue": "5" }`; a count-up resource shows it as that much less used). |
| `revive` | `true`: wakes the one it is used on if it is down: passed out (over-exerted) it wakes as with the *wake* action; hurt but above the down threshold, it gets up; still at or below it, the log says it is too badly hurt. |
| `deals` | `[{ "dice": "{dice}", "type": "{type}" }]`: **damage parts**. Each one is its own damage roll with its own damage type (`"1d8"`, or a static `"3"`), checked on its own against the target's immunity, resistance and weakness to that type. The type may be a word (`cold`) or the name of a damage-type effect (`damage-cold`). An ability whose own effect is `none` and that has parts does damage. See *Damage effects* below. |
| `disarm` | `true`: the one hit drops what is in its primary hand (counting hands). |
| `knockdown` | `true`: the one hit falls into the rules' `postures.knockdown` posture. |
| `temporary` | formula (rounds) and `temporaryEnd` (`vanish` · `die`): the combatant with it (a summon's sheet: the *Summoned* trait) is gone after that many rounds: vanish = desummoned (leaves the fight), die = dead. With a summon's own `turns` too, the shorter one counts. |
| `blink` | formula (yards): after using it, the user moves that far away from its nearest enemy (a teleport, a blink). |
| `reachBonus` | formula (yards): added to the reach of the melee attack it is written on (a long weapon, a whip). |
| `rof`, `recoil`, `acc` | formulas: shots per attack, recoil and accuracy, when the item text doesn't say. |
| `scale` | `{ max, cost, dice, add, turns }`: extra energy. When used, an ability can take 0 to `max` ({LEVEL} {COST}) steps of extra power ({N}); each formula ({N} {COST} {CAST} {LEVEL}) adds that much cost, damage dice (or heal / FP dice), flat damage and cast turns. You pick the power on the fight screen; the LLM writes "power 2" in the step. |
| `damageMargin` | formula: as the rules' `damageMargin`, for this attack only (it replaces the rules' one). |
| `track` | a resource name: this attack's damage comes off that resource instead of HP (a second damage track). The first resource (FP, by its name or `"FP"`) also gets the rules' `fatigue` (going down, HP past 0 with `hpPerFp`); another resource stops at 0. Shock, wound rolls, bleeding and hit-location wounds are for HP damage only. If the target has no resource by that name, the hit does HP damage and the log says so. |
| `condition` | a name or a list of names from the rules' `conditions`: put on what it hits, after its damage or effect. Not when the hit is resisted, a save is made, or the one hit is immune. |
| `ends` / `endsMax` | names of conditions it **ends** on what it is used on, before any `condition` is put on (so `ends` + `condition` changes one into another). A name ending in `*` ends every name that starts so (`"Bleeding*"`: Bleeding 1, Bleeding 2…). `endsMax`: at most that many, the latest first (`0` = all). On a First Aid ability (fx `none`, aimed at an ally) or an item's ability (bandages, a tourniquet), its roll must succeed first; with `hits: auto` it always works. Example: `{ "name": "first-aid", "ends": ["Bleeding*"] }`, `{ "name": "cure", "params": ["what"], "ends": ["{what}"] }` (`cure Blinded`). |
| `deliver` | `{ skill, use, turns, defenses }`: a two-step ability. The first use is the cast (its own skill, paid then): it is held ready. The next use delivers it with `skill` (a skill or attribute name) as a `ranged` or `melee` attack the target can defend against (`defenses`, else the ability's own), then its effect or damage. `turns`: how many of the user's turns it stays held (0 = until used). |
| `maintain` | `{ cost, every, resource }`: as in `abilityRules`, for this ability. |
| `asDefense` | `{ against, perTurn, action }` (or `true`): the ability can be used as a defense when attacked (`against`: `melee`, `ranged`; `[]` = both), at most `perTurn` times between its turns, paying its cost; `action: true` uses up one of its actions on its next turn. |
| `reaches` | phases this attack reaches (`["insubstantial"]`). |
| `resistCap` | as in `abilityRules`, for this ability. |
| `ready` | `{ cost, roll, onFailure }`: quick draw (fast-draw). Readying this weapon costs `cost` (an `economy` cost; default `"free"`) instead of the usual. `roll`: `{ stat, mod }` (a skill or attribute name, and a formula), rolled first; failing it costs `onFailure` (default `"turn"`: what is left of the turn) and the weapon is not readied. No `roll`: always works. |
| `reload` | `{ cost, roll, onFailure }`: quick reload (fast-reload), the same for reloading: a made roll loads it fully at once. |
| `zone` | `{ radius, turns, dice }` (formulas; `dice` a damage text): with `area`, the spot stays a zone for `turns` rounds. At the end of each round everyone within `radius` yards of it takes `dice` (the ability's damage type) and the attack's `condition`s; then it goes down by one. The LLM sees the zones (`[Zones]`). |
| `animate` | `[{ state, name }]`: raises the corpse it is used on (a dead combatant; with no target, the nearest one it can raise) as the Bestiary creature named for the corpse's state, on the user's side, until it is killed (no time limit). One at a time from a corpse; once its risen one is killed it can rise again. A corpse whose state has no entry (`destroyed`) can't rise. |
| `corpse` | a state word: what it hits that is dead (or dies of it) leaves that corpse (`destroyed`, `decayed`…). |

Formulas use the combat formula language above, with the params plus `{HPMAX}` `{HP}` `{FPMAX}` `{FP}` (values when the fight starts). A param written as something that isn't a number is its default's number in formulas, else 0. **Name fields take the param's text instead:** `deliver.skill`, `deliver.use`, `track`, `condition`, every `defenses`, `match`, `against` and `resource` list, `area.center` / `hits` / `defended`, `push.dir` / `who` / `onFailure` / `when`, `push.roll.stat`, and `ready` / `reload` `cost`, `onFailure` and `roll.stat`, and `ends`. So `{ "deliver": { "skill": "{skill}" } }` with `{{thrown Hurl}}` delivers with the skill named Hurl. A broken formula is reported when you Save, and that field is off. In attack fields the params are filled in first, so give params names that aren't one of the variables a field uses (`{YARDS}`, `{N}`…): a param named `yards` would replace the distance.

**An attack's keywords** are: the effects written on it, its item or its ability (each macro's name and its arguments: Effects `fire-damage` and `flaming` give the keywords `fire-damage` and `flaming`), its damage types (`3d6 cold`, and extra damage dice types), how it reaches (`ranged` or `melee`; for abilities their use: `ranged`, `melee` or `utility`), `off-hand` and `unarmed`, and for abilities their kind (`spell`…) and effect (`poison`, `stun`…). **Its name and the plain words of its notes are not keywords**: a "Longsword of Fire" is not fire unless an effect says so. In `only` lists a whole name also matches (`"only": ["dagger"]` for an attack named Dagger). A keyword matches whole words, case ignored, and can be several words (`"cold iron"`).

**More arguments than params** applies the macro once per group, so with one param `{{immunity cold fire}}` is immune to both.

Macros are read once, when the fight starts.

```json
"macros": [
  { "name": "haste", "params": ["times"], "defaults": { "times": "2" }, "text": "actions x{times}", "actionsTimes": "{TIMES}" },
  { "name": "immunity", "aliases": ["immune"], "params": ["keyword"], "text": "immune to {keyword}", "immune": ["{keyword}"] },
  { "name": "resist", "params": ["keyword", "mult"], "defaults": { "mult": "0.5" }, "text": "{keyword} x{mult}", "damageTaken": [{ "match": "{keyword}", "mult": "{MULT}" }] },
  { "name": "tough", "params": ["n"], "defaults": { "n": "1" }, "text": "+{n} DR", "mods": { "dr": "{N}" } }
]
```
→ `{{haste}}` doubles a combatant's actions a turn (`{{haste 3}}` triples them). `{{immunity cold}}` makes frost attacks do nothing. `{{resist fire}}` halves fire injury, `{{resist fire 2}}` doubles it. `{{tough 2}}` gives +2 DR.

Some attack-field examples (the numbers are only examples):
```json
"macros": [
  { "name": "blast", "params": ["r"], "text": "explodes, {r} yd", "area": { "radius": "{R}", "falloff": "if({YARDS} < 1, 1, 1 / (2 * {YARDS}))", "scatter": "{MARGIN}" } },
  { "name": "shrapnel", "params": ["r"], "frag": { "damage": "1d6 cut", "radius": "{R}", "skill": "12 - {YARDS}", "hits": "1 + floor({MARGIN} / 4)" } },
  { "name": "shove", "params": ["n"], "push": { "yards": "{N}", "roll": { "stat": "agility" }, "onFailure": "knockdown" } },
  { "name": "charged", "params": ["most"], "scale": { "max": "{MOST}", "cost": "{N}", "dice": "{N}" } },
  { "name": "thrown", "params": ["skill"], "deliver": { "skill": "{skill}", "use": "ranged" } },
  { "name": "ghost", "phase": "insubstantial" },
  { "name": "blessed", "reaches": ["insubstantial"] },
  { "name": "talent", "params": ["n"], "only": ["spell"], "mods": { "skill": "{N}" } }
]
```
An item's attack that does extra fire damage, on the item's Effects field (the sheet) and in the rules:
```json
{ "name": "fire-damage", "params": ["dice"], "defaults": { "dice": "1d6" }, "text": "+{dice} fire", "mods": { "damage": "{dice}" } }
```
→ *Longsword* with the Effects `fire-damage 1d6`: its attacks do +1d6 and have the keyword `fire-damage` (a `{{resist fire-damage}}` creature halves it). *Longsword of Fire* with no Effects: an ordinary longsword.

→ An item "Bomb" with `{{blast 3}}` hits everyone within 3 yd of where it lands. `{{shrapnel 5}}` adds fragments that each land at a random location. `{{charged 3}}` on an ability lets it spend up to 3 more for 3 more dice. `{{thrown Throwing}}` makes an ability a cast-then-throw. `{{ghost}}` on a trait puts a creature out of reach of solid attacks (and solid targets out of its reach); `{{blessed}}` on a weapon lets that weapon hit it. `{{talent 2}}` adds 2 to spells only.

Quick draw, written once and used per weapon:

```json
{ "name": "quick-ready", "params": ["weapon"], "only": ["{weapon}"],
  "ready": { "cost": "free", "roll": { "stat": "Fast-Draw ({weapon})", "mod": "0" }, "onFailure": "turn" } }
```
→ A trait *Quick-Draw (Dagger)* with `{{quick-ready Dagger}}`, and `{{extra-attack}}` (`"actions": "1"`). Holding a shortsword and a shield, the dagger not in hand: attack with the shortsword (action 1), then attack with the dagger: the Fast-Draw (Dagger) roll is made, so the dagger is readied for free and the second attack is made with it. Failed: the dagger stays put and the rest of the turn is lost.

---

## Fixed in the code (not in the pack)

- **Without `economy`: one attack, ability, skill or maneuver use per turn, for LLM-controlled combatants**: further steps in its plan are skipped (readying a weapon also counts when `held.weapons` is on; a posture change counts what `postures.moves` says). Your own characters aren't stopped; the turn panel only notes that they already acted. Moving is free. With `economy`, what it says. Extra actions come from `{{extra-turn}}` / `{{extra-turn:N}}` in a trait or item, from *haste* abilities, from your own `macros` (`actions`, `actionsTimes`), or from a maneuver's `self.actions`.
- **Stun** loses the stunned one's actions; its defense modifier and how it ends come from `stun`. **"all"** buffs and debuffs cover attack, defense, skill and resist (not `dice`, `damage`, `dr` or `move`).
- **Which weapon or ability a step means**, case ignored: the exact name, else a name written whole in the step (the longest one wins), else a name that holds what the step wrote (the shortest one wins), else a name sharing the most words with it. The order on the sheet only breaks ties. So "Rolling Ember" and "Ember" on one sheet are never mixed up, and writing "with Rolling" finds Rolling Ember.
- **How a defense is rolled** comes from the Roll Dice pack's `defense.model`: `active` (against its own value), `passive` (no roll: in roll-over packs the attack must reach the number; in roll-under packs the number comes off the value rolled under, e.g. skill 50 against Defense 10 needs 40 or less) or `opposed` (compared with the attack's roll; see RollDice/RULES.md → Opposed defense). Bonus and penalty dice are rolled on attacks, defenses, ability and skill rolls, saves, resist rolls, condition `recover` / `resist` rolls, wound rolls, low-HP rolls with a stat, and area placement rolls: `dice` on all of them, `dice_<kind>` on its kind (see *Modifier keys*), and the target's `dice_attacked` on attacks.
- **The roll math in the log lists every modifier by name**: the attack's or defense's own value, then each posture, condition, situation, effect, fatigue band, aim, range, rapid fire, the target's `attacked` modifiers and a step's `mod`, and the passive defense number with its own modifiers: `6 + 1 + 1 = 8 vs 10 (Punch) + 1 (Blessed) - 4 (lying down) = 7 · failure by 1`.
- **Positions** are one line in yards (cinematic): distance is the gap between two combatants, with no front, back or sides.
- **Reaction tables** (per NPC card, edited on its Reactions tab or in the setup's Reactions step; the LLM no longer writes them each turn): rows of trigger → action. Triggers: `if_attacked`, `if_retreats`, `if_approached`, `if_ally_down`, `if_hp_below <n>`. Actions: the pack's defenses (only with `if_attacked`), `none`, or the rules' actions, with an optional argument (a weapon or ability name). Rules reactions (spells and abilities used in reply to an event) are *Triggers*, which the ruleset defines.
- **Target anywhere** (an ability's `anywhere: true`, sent when the sheet's rules have `targetAnywhere`): it can be aimed at a **spot**, a number of yards from its user toward a combatant (past them when farther; toward itself or nobody: toward its nearest opponent). The player picks **Anywhere (a spot)** in the Target list (offered only for such an ability) and fills in *Spot (yd)*: that many yards from the user, toward its nearest foe. Picking a combatant instead aims at them as usual. The LLM writes `cast X 8 yd` (toward its nearest foe) or `cast X 8 yd toward goblin`. Range is checked at the spot. An area effect (`area` / `frag`) is centred on the spot (a placement roll's `scatter` moves it from there); with none, whoever stands within half a yard of the spot is the target, else nothing happens. A spot cast makes one charge (charges per cast need targets). A cast time of 2+ turns keeps the spot.
- **Charges per cast** (an ability's `targets`: a number or formula with `{LEVEL}` and `{N}`): one use makes that many charges, each rolled and resolved on its own, at its own target. The player picks a target per charge; the LLM writes `cast X at id, id, …` (fewer targets: the last one takes the rest).
- **Material costs** (an ability's `materials: [{ item, qty, left }]`, sent when the sheet's rules have `materialCosts`): the item becomes a resource like ammo; each use spends `qty`, too few blocks the ability, and what is left is written back to the sheet's inventory at the end.
- **Combatants can join a running fight**: by a summon (trigger effect `summon`, a countdown's `summon`) or by hand (*Add combatant* on the fight screen). They get a unique id (`wolf`, `wolf#2`) and act after the one who brought them in (with a turn order), or at the end of the order. A summon with `turns` leaves when its time is up.
- **Characters that don't fight are not in the fight**: the setup's *Not fighting* lane leaves them out entirely (combat doesn't know about them). The story LLM still has them in the main chat.
- **A skill rolled by name** (a trigger's or condition's `stat` that is a skill on the sheet, not an attribute) is rolled at its own level: the pack's `statMod` is for attributes only.
- Free-form actions use the pack's roles: `strength`, `agility`, `mind`, `health`, `will` and `perception`. These only find your attributes if the Roll Dice pack lists your sheet keys under `stats`. If they don't, a skill with that exact name is used, else the role rolls against 10.
- Shots and reload come from the weapon's text: `shots 1(2)`. Reach and range also come from the text: `Reach 1`, `Range 150/200`.

## What it reads from a sheet (via Roll Dice)

Combat reads `combat` entries (attacks, damage entries with `n/sides/add/type/mult/more`, and defenses named like the pack's defense names), `rollables`, `hp`, `fp`, `move`, `speed`, `dr`, `ac`, `attrs`, `resources`, `macros` (the `{{…}}` found in traits and items), `macroDefs` (the sheet rules' macro definitions), `posture` (its live posture in NPC Book's scene: the fight starts in it, see `postures`), `held` (`{ primary, off }`: what its Equipment tab has in each hand), `hands` (`{ primary, off }`: what the hands are called) and `holdable` (`[{ name, hands }]`: what it could hold, and how many hands each takes) and `stowed` (`[item names]`: what its sheet's `equipFlag` has put away; readying one costs `economy.costs.ready_stowed`). Attacks and defenses bring their `item`; abilities the skill they are rolled with (`skillName`: `costSkill` matches it); defenses their kind (`def`: `parry`, `block`, `dodge`); unarmed attacks `unarmed: true`. Each macro says where it is written: `from` (the trait, item, ability or attack name) and `row` (`trait` · `item` · `ability` · `attack`). For mixed dice pools a row can bring its own dice counts (`pool: { "ability": 2, "proficiency": 1 }`) and variables for the pack's count formulas (`poolVars: { "SKILL": 2 }`). Damage entries are linked to attacks by name. If something is missing, the fight setup uses the defaults above.

**Inventory items (character sheet item blocks).** Item attacks bring their `item`, `use` (melee / ranged), `range` / `reach`, the damage `type` (the sheet's *Damage type* field) and `hits` (`roll` = the target can defend · `direct` = rolled, but no defense roll, defense reaction or armor class Defense · `auto` = always hits, no roll or defense). Abilities bring `hits` the same way (an older sheet's delivery `utility` counts as `direct`). Modifier blocks are already in the numbers the sheet sends. Worn armor comes in `armor` with its slots (`covers`); a piece on `all` (or with no slots) counts everywhere. Combat Mode spends what items use up itself, during the fight:

- **Ammo**: an attack's `ammo` (`[{ item, per, left }]`, from a Consumes block on an item such as Arrows) becomes a resource named like that item, shared by every weapon that uses it. Each attack uses `per`; with too little left the step is skipped ("out of Arrows").
- **Resource pools**: an attack's `costs` (Consumes blocks on FP, Mana, HP…) are paid on each attack, like an ability's cost. A pool named HP or Health takes HP (never down to 0).
- **Charges**: an item ability's `charges` (`{ pool, left, max }`) becomes a resource named like its `resource` ("Charges (Magic wand)") and pays the ability's cost. Unlimited charges are not tracked, and an item's charges are never taken from FP.

Ammo and charges show in the roster next to FP, and the end-of-combat summary says what was used ("Arrows 12 left (used 8)"), so the sheet can be brought up to date. The sheet itself is not changed.

## Built-in templates

- **Core rules (default)**: the rules the extension comes with, for anyone not making their own system. It plays with Roll Dice's *Core d100* pack and the character sheet's *Core rules*:
  - a turn is one **primary** and one **minor** action (a primary can be spent as a second minor; a minor moves 5 yards; standing up and reloading are minors; **Swap held** (taking another weapon in hand) is a primary; only what is in hand attacks, and an empty bow or crossbow must be reloaded with **Reload** before it shoots);
  - the side with the highest single Body + Mind (the sheet's Initiative) goes first, then the sides take turns;
  - an attack rolls d100 at or under its skill minus the target's **Defense** (from its armor: 0, 10, 15, 20); 01 is a critical (double damage dice, and an aimed limb is severed), 100 a fumble (the *Fumbled* condition: no minor action next turn);
  - hit locations: torso by default; an arm or leg aimed at −20 (its injury adds up against Limb Health = Health ÷ 3, and counts against Health too), the head at −40 (double damage). A crippled arm drops what it holds, a crippled leg can't move; one hit of twice the limb's Health severs it: *Severed limb* (bleeds 2 a turn, stacking, until a tourniquet or a spell). Dead at 0 Health or less;
  - Fatigue is the sheet's first resource and counts up (`countUp`): paying for a spell or a reaction gains Fatigue. Spending past it is over-exerting: the effect happens, then the character passes out. An ally within 1 yard wakes it with a primary (the *wake* action); a hit wakes it with *Woken* (−20 to all rolls for a turn). It wakes fully tired;
  - conditions: Bound, Rooted, Crippled leg, Blinded (−40), Stunned (loses the next primary), Fumbled, Silenced (no spells), Woken, Bleeding 1 / 2 / 3 (stacking, until First Aid: the `first-aid` effect), Severed limb. Prone is a posture (and the knockdown posture): +20 to attacks against it, standing up is a minor;
  - damage types: cut, pierce, blunt, fire, cold, shock, poison, arcane, necrotic, holy (the sheet's *Damage type* field on an attack or ability). The rules give them no extra effect yet; the core effects `resist`, `weak` and `immune` name them;
  - reactions are asked in a pop-up and come from the **core effects** in the effects library (a critical can't be stopped). One reaction per hit or cast (`reactions.perEvent: 1`), for the LLM's side too. The core effects:
    - reactions: `block` (on a shield: a Shield roll, untrained Body, stops a melee or ranged hit, 2 Fatigue, 3 a round), `parry` (the melee weapon skills Blades, Axes and Maces and Polearms grant it: a roll with the melee weapon in hand stops a melee hit, 1 Fatigue, once a round; no melee weapon in hand, no parry), `dodge` (the Athletics skill grants it: an Athletics roll stops a hit, 1 Fatigue, once a round), `counter-spell` (on a spell: its own roll cancels an enemy spell, 3 Fatigue, once a round);
    - actions (traits, items): `extra-primary` (an additional primary action each turn), `minor-to-primary` (the minor action is a primary), `extra-minor` (an additional minor action);
    - on a weapon or spell (what a hit does): `blast <yd>`, `armor-pierce <amount>` (default 10 Defense), `sunder` (−5 Defense for the rest of the fight), `knockdown`, `push <yd>`, `drain` (heals the attacker by the damage), `cleave` (taking an enemy down: a free attack on the next, once a turn), `reach <yd>`, `disarm`, `bleed <n>`, `bind` (alias `root`), `stun`, `blind`, `silence`, `tie-up`;
    - ongoing damage: `burn` (*Burning*: 1d3 a turn, 2 turns), `chill` (*Chilled*: no minor action or move next turn), `poison` (*Poisoned*: 1 damage and 1 Fatigue a turn, 3 turns), `rot` (*Rotting*: 1 a turn and −5 to all rolls, 3 turns), `smite` (*Smitten*: 1d3 a turn, 2 turns);
    - control (most resisted with Personality, Mind or Body): `fear` (*Frightened* of the user: only gets away), `charm` (*Charmed*: won't harm the user), `taunt` (*Taunted*: must attack the user), `sleep` (*Asleep* until hurt), `paralyze`, `grapple` (*Grappled*: can't move, −20 to attacks), `confuse` (*Confused*: attacks at random);
    - protection and support (on the one a spell or item ability is used on): `shield` (blocks the next 1 incoming hit, then dissipates; up to 3 turns), `armor-buff` (+10 Defense), `haste` (an extra primary action, 3 turns), `slow`, `bless` (+10 to all rolls), `curse` (−10), `invisible` (−40 to attacks against it), `reveal`, `darkness <yd>` (an area: −20 to attacks and skills), `heal <dice>`, `rest <amount>` (Fatigue off), `revive`, `dispel` (ends magic effects), `cleanse` (ends harmful conditions), `summon <what>, <count>, <rounds>` (from the Bestiary; rounds 0 = until the fight ends; commas because a name can have spaces), `teleport <yd>`;
    - traits: `resist <type>` (×0.5), `weak <type>` (×2), `immune <type>` (a skeleton: `immune necrotic`), `no-condition: <condition>`, `bloodless`, `berserk`, `regeneration <amount>` (heals at the start of each turn), `reflect` (whoever hurts it takes half back), `aura` (allies within 2 yards are *Inspired*: +5 to all rolls), `temporary <rounds> <vanish|die>` (a summoned creature: gone after that many rounds);
    - ending conditions: `first-aid` (ends every Bleeding), `tourniquet` (ends one Severed limb), `cure: <condition>`;
    - guard and lasting areas: `break-guard` (*Guard Broken*: its next reaction fails, 1 turn), `zone <yd> <rounds> <dice>` (with `blast`: the spot keeps hurting whoever is inside at the end of each round, with the spell's conditions);
    - corpses: every combatant who dies leaves a `fresh` corpse (`corpseState`). `animate-corpse <fresh> <decayed>` raises a corpse as that Bestiary creature (default Zombie, Skeleton) until it is killed; `corpse <state>` changes the corpse it hits (default `destroyed`: can't rise);
    - more traits: `guardian` (attacks at allies behind it go at it), `duelist <bonus>` (+5 Defense while the off-hand is empty), `quick-draw` (Swap held is a minor), `marksman <amount>` (aimed attacks lose that much less, default 10), `focus: <school skill>` (spells of that school cost 1 Fatigue less, never below 1), `second-wind <amount>` (Fatigue off at the start of each turn, when it has any), `silver-oil` / `holy-oil` / `fire-oil` (the weapon in hand does +1d4 arcane / holy / fire, 3 turns).

    The conditions these effects put on come with the effects (their `conditions`), not with the rules. Limb Health is the sheet's own (a trait's stats can change it), else Health ÷ 3 (`attrDefaults`).

  The core effects are added to the effects library once; a newer version's new core effects are added the first time it runs (one you deleted isn't brought back, and an effect of your own with the same name stays yours). Edit or delete them like your own. **Restore defaults** in the library makes it exactly the template's effects again (your own effects are deleted).
- **None (no rules)**: the engine defaults listed above: make your own template from it, or import one. (The old *Generic (default)* template was removed; a stored copy of it stays as your own template.)

---

## Example

Here is a small pack:

```json
{
  "name": "My table",
  "actions": [
    { "id": "all_out_attack", "effect": "maneuver", "aliases": ["all-out attack"], "self": { "attack": 4, "uses": 1, "noDefense": true }, "then": "attack" }
  ],
  "aimBonus": 1, "retreatBonus": 3, "minDamage": 0,
  "downAtHp": "0", "deathAtHp": "-{HPMAX}",
  "initiative": { "mode": "stat", "stat": "speed" }
}
```

## On the fight screen

- **Countdowns**: shown under the header ("the hostage is shot · 3"; red when it ends the fight). At the fight setup they are listed under *Countdowns*: change the text, the rounds, what happens (it happens · the fight ends · someone joins, by name and count), add or remove one. What the story LLM wrote is filled in; the rules' own are added at the start.
- **Add combatant**: someone joins now (a summon, reinforcements): pick a character from the scene, the Bestiary or the NPC library, its side and how many.
- **Actions left**: the turn panel shows one badge per kind of action in the rules (`economy.kinds`, or one *action* without it), green while some is left and red and crossed out once spent. The action menu marks actions whose resource is spent, and the action's button turns grey and says what is spent. **Override resource** (shown only then) lets you do it anyway, for this turn only. *In hand* shows what each hand holds.
- **The action form**: *Action | its fields | [+] | Do it*. Which fields each action shows, and what [+] offers, come from `actionForms`.
- **In hand** (with `held`): the fight setup has one dropdown per hand in each card's *Stats* (two-handed items empty the off-hand).
- **Posture** (with `postures`): pick the *posture* action, then the posture (each with what it costs from the current one). The roster shows a posture dropdown on every combatant to set it by hand. The fight setup has a *Posture* field in each card's *Stats*.
- **Power**: shown for an ability with `scale`; the extra energy steps to spend, with the cost and cast time it comes to.
- **Aim at**: the target's own hit locations.
- **Let time pass** (with `skipTurnsMax`): while someone casts over several turns.
- **Situation** buttons (with `situations`): switch them on and off.
- **Your choice** (with `reactions.ask`, a trigger's `ask`, or `spend`): a pop-up over the fight screen when one of your characters may react (each reaction with its cost and what it does, or *Don't react*), or when its roll has symbols to spend (− / + for each option, then *Done*). The step waits for it, and then runs with the same dice.
- After the enemy turn: **Run the turn again** runs the same plan again from where the turn started, with new rolls (the same rules and action limits apply), and **Plan it again** asks the LLM for a new plan from there. Undo goes back to the first run. Both are your choice, e.g. while testing rules.

## Buttons

All rules templates live in their own settings panel: **Extensions → TTRPG Rules**. It has a tab for each loaded TTRPG extension (Roll Dice, Character Sheet, Combat Mode, Progression); an extension that isn't loaded has no tab. The block in each tab works the same:

- **Dropdown**: your templates and the built-in ones. Picking one puts it in use at once.
- **New** / **Duplicate** / **Rename** / **Delete** (the icons next to it): New and Duplicate ask for a name and make the new template the one in use. The name is never read from the JSON. Built-in templates can't be renamed, deleted or edited: use **Duplicate to edit**.
- **The box**: the rules of the picked template. Problems are listed under it.
- **Every key** (under the box, in Roll Dice and Combat Mode): the template as it is used, with every key its base or the defaults fill in. Read-only; it follows what you type.
- **Save** (bottom right) writes the box back into the picked template and puts it in use. **Revert** throws your changes away. Switching to another template with unsaved changes asks first.
- **Import** makes a new template from a `.json` file (named after the file). **Export** downloads the box as `.json`.

Saving lists broken formulas in `downAtHp`, `deathAtHp`, `hpRolls` and `macros` (see *How saving works* for what each falls back to). Picking **None (no rules)** goes back to the defaults.

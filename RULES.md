# Rules pack (NPC Book - Combat Mode)

Go to **Extensions → NPC Book - Combat Mode → Rules templates**, pick or create a template (built-ins are read-only: **Duplicate to edit**), write a JSON object into the box and click **Save**.

This file describes exactly what the code reads (`src/core/rules.js`, `src/core/constants.js` and the engine in `src/engine/`). Character sheet numbers come from **NPC Book - Character Sheet** (see its RULES.md). How dice are rolled and read comes from the **Roll Dice game system pack** (see RollDice/RULES.md). This pack covers only the combat procedure.

---

## How saving works

1. The box must be valid JSON.
2. **Missing keys are filled from the defaults** in the copy fights use. The box and the template keep exactly what you wrote. Unknown keys are kept but ignored.
3. `downAtHp`, `deathAtHp` and every `hpRolls[].below / every / mod / dc / wakeHp` are checked when you save. If one doesn't parse, you get a warning and the fight uses the **default** for it (`downAtHp` → `"0"`, `deathAtHp` → `""`, the others → `""`).
4. Every other formula is not reported. If one doesn't parse, it silently becomes its default: `"1"` for `shock.per` and `bleeding.damage`, `""` (off) for all others: `hitLocations[]` / `bodies` `cap`, `cripple`, `sever`, `onCripple`/`onSever` `mods` and `roll.mod`; `castBreak.mod`; `stun.recover.mod`; `injuryRolls[].minInjury` / `mod`; `bleeding.minInjury` / `mod` / `critDamage`; `knockback[].roll.mod`; `fatigue.min`, `fatigue.effects[].mods` / `roll.mod`; `abilityRules[].cost` / `castTime` / `resistCap`; `rangeMods[].mod`; `aiming.bonus`; `rapidFire.*`; `situations[].mods` / `cost`; maneuver `self` / `target` / `count` / `state.mods`; `damageMargin`; `conditions[]` `mods` / `recover.mod` / `recover.dc` / `while`. Entries that need one are dropped when it is broken: a `knockback` entry without `yards`, a `fatigue.effects` band without `below`, an `abilityRules` `maintain` without `cost`. A broken `critSuccessMax` / `critFailureMin` counts as `null`.
5. A fight takes a copy of the rules when it starts. Changes apply to **new fights** only.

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

## Key reference (with defaults)

### `name` (text, `"Generic (no book data)"`)

### `actions` (list, `[]`)
Your own actions. Each one is `{ id, effect, skill, aliases, …maneuver fields }`.

- `id` is lower-cased, and spaces become `_`. **An id equal to a built-in action does not replace it:** that entry's `effect`, `skill` and maneuver fields are ignored, but its `aliases` still match and run the built-in action. The built-in ids are attack, cast, move, retreat, aim, ready, hold, flee and surrender.
- `effect` is one of `attack`, `ability`, `skill`, `maneuver`, `move_toward`, `move_away`, `aim`, `ready`, `flee`, `surrender` or `none`. Anything else becomes `none`.
- `aliases` are words the LLM's text is matched against, as word prefixes. Your actions are matched **before** the built-in ones.
- **Names come first.** An action word that is only part of a weapon or ability name in the step ("…Bolt", "…Strike", "Hold…") is not read as an action. A word that is the *whole* name still counts (a custom action whose alias is the ability's name). When the only action words in a step are inside a name, the step uses that name: an ability is cast, a weapon attacks.
- `effect: "attack"` with `skill`: rolls that skill (found by name) as a melee attack that the target can defend against. **It has no damage**, so the log says to adjust HP by hand. If the sheet doesn't have the skill, the step is skipped.
- `effect: "skill"`: rolls `skill`, or the weapon/skill named in the step. A check only, with no target effect.
- **`effect: "maneuver"`** (an action mode) also reads:

| Field | Meaning |
|---|---|
| `self` / `target` | Modifiers on the one doing it / on its target. The keys are `attack`, `defense`, `damage`, `skill`, `resist`, `move`, `dr` and `dice` (bonus dice when positive, penalty dice when negative, on its rolls: see RollDice/RULES.md), each a number or formula (`{MARGIN}` allowed). Any other key is the name of one defense (`dodge`, `parry`, `block`… as the game system pack names them) and changes that defense only, e.g. `"self": { "dodge": 2 }`. `noDefense: true` means no defenses at all. `uses: n` means the modifiers are gone after n rolls. |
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
Modifiers for distance. Each entry: `{ match, table, mod }`. `table` is `[{ upTo: yards, mod }]`: the first row whose `upTo` is at or above the distance counts (past the last row, the last row). `mod` is a formula on `{YARDS}`. An entry with an empty `match` applies to every **ranged** attack; one with `match` words applies to every attack or ability whose keywords match (so `"match": ["spell"], "mod": "-{YARDS}"` gives −1 a yard to spells, ranged or not). All matching entries add up. Positions are one line, so the distance is the gap between the two.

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

### `escapeDistance` (number, `50`)
*flee* succeeds once the combatant is this many yards from every opponent.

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
- `side`: your side, then theirs.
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
  - `holds`: how many things it holds (a hand: 1). Crippled or severed, those are lost: what it held is dropped when `onCripple`/`onSever` says `drop`, at most what the working hands can hold stays in hand (with `held.weapons`), and with no working hand left only attacks named in `held.free` can be used.
  - `onCripple` / `onSever`: `{ drop, mods, stun, down, dead, roll, text }`. `drop: true` drops what it holds; `mods` are lasting modifiers (formulas, e.g. `{ "move": "-floor({MOVE} / 2)" }`) for the rest of the fight; `stun`: turns stunned; `down` / `dead`: true; `roll`: `{ stat, mod, onFailure }` (outcomes as in `injuryRolls`); `text`: shown in the log.
- Wounds are listed to the LLM and kept for the fight.

### `bodies` (object, `{}`)
More hit-location tables, by name: `{ "quadruped": { random, default, list, armor, uncovered } }`, each like `hitLocations`. A combatant uses one when one of its macros has `body` (see macros), e.g. a trait `{{body quadruped}}` on a Bestiary card or NPC sheet. Others use `hitLocations`. Aiming, random rolls, armor and wounds all follow the target's own table.

### `held` (`{ weapons, free }`, `{ "weapons": 0, "free": [] }`)
`weapons` > 0 turns on hands. Each combatant starts holding its best `weapons` inventory weapons. Using another weapon readies it instead of attacking, which takes the action and puts away the oldest. A parry needs its weapon in hand. Attacks whose name contains a `free` word are always ready. Abilities are always ready.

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

### `fatigue` (`{ min, hpPerFp, effects }`, `{ "min": "", "hpPerFp": 0, "effects": [] }`)
For the first resource (FP), however it goes down: spent, or damaged by an attack with `track` set to it. `min` (formula): how low FP can be spent (`""` = 0, so an ability costing more than is left can't be used; `"-{FPMAX}"` lets it go below 0). `hpPerFp`: HP lost for each FP spent below 0. `effects`: `[{ below, mods, status, roll, text }]` bands: while FP is at or below `below` (formula), `mods` apply (formulas, e.g. `{ "move": "-floor({MOVE} / 2)", "dodge": "-2" }`); `status: "down"` puts it down; `roll` (`{ stat, mod }`) is rolled each time FP is spent in that band, and a failure puts it down. `text` is shown once when the band starts.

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
Named states of your own: being held fast, asleep, prone, shaken, wounded… An attack puts one on with the macro attack field `condition`, an injury roll with `injuryRolls[].condition`, or it is on by itself with `while`.

| Key | Default | Meaning |
|---|---|---|
| `name` | required | Shown in the log and to the LLM. Matched case-insensitively. |
| `text` | `""` | Shown in the log when it is put on. |
| `mods` | `{}` | Modifiers on the one who has it, keys as in maneuvers (`attack`, `defense`, `damage`, `skill`, `resist`, `move`, `dr`, `dice`, `all`, or a defense name). Formulas, worked out when it is put on (with `while`: all the time). |
| `noActions` / `noDefense` / `stuck` | `false` | It can't act · can't defend · can't move away (or flee). |
| `turns` | `1` | How many of its own turns it lasts. `0`: until it is shaken off with `recover`, or for the rest of the fight when there is no `recover`. With both `turns` and `recover`, whichever comes first ends it. |
| `stacks` | `false` | `false`: putting it on again refreshes it, whoever does it. `true`: one per source (each counts). |
| `recover` | none | `{ stat, mod, dc }`: at the end of each of its turns it rolls `stat` + `mod` (+ its `resist` modifiers), and it ends on a success. `dc` (formula) is the number to reach in roll-over packs; in roll-under packs it is added to the roll as a modifier. With no `dc`, the pack's normal difficulty. |
| `while` | `""` | A formula on the one who has it: the condition is on by itself whenever the formula is not 0, and its `mods` follow the formula as values change (e.g. a penalty that grows with lost HP). It is never put on or taken off, so `turns`, `stacks` and `recover` don't apply. |

Formula variables: `{HP}`, `{A_x}`… are the one who has it; the one who put it on is `{T_HP}`, `{T_x}`… (`{T_WILL}` for its attribute `Will`). Also `{MARGIN}` (what the attack won by), `{INJURY}` (injury rolls) and the roll variables `{S_x}` / `{L_x}` of the attack roll. These are worked out once, when the condition is put on, so a `dc` of `"10 + {T_WILL}"` keeps the DC of whoever put it on.

```json
"conditions": [
  { "name": "Held fast", "mods": { "defense": "-3" }, "stuck": true, "noActions": true, "turns": 0, "recover": { "stat": "Will", "dc": "10 + {T_WILL}" } },
  { "name": "Reeling", "mods": { "all": "-2" }, "turns": 2 },
  { "name": "Hurt", "while": "{HP} < {HPMAX}", "mods": { "all": "-floor(({HPMAX} - {HP}) / 3)" } }
]
```

### `skipTurnsMax` (number, `0`)
More than 0: during your turn, while someone is concentrating on a cast over several turns, **Let time pass** moves up to this many turns on at once: only casts go on (and conditions, bleeding and low-HP rolls), nobody else acts, and it stops as soon as a cast goes off. A cast of 3600 turns can be started and finished in two clicks.

### `defaultRangedRange` (`100`), `defaultMove` (`5`), `defaultHp` (`10`)
Used when a sheet gives no range, Move or HP.

### `macros` (list, `[]`): home-brew macros
What a macro written in a sheet's trait or item text does. On the sheet you write `{{name}}`, `{{name arg}}`, `{{name arg1 arg2}}`, `{{name:arg}}` or `{{name a, b}}` (arguments are split on commas when there are any, else on spaces). Here you say what `name` does. Nothing is hard-coded: a macro with no definition does nothing.

Definitions come from two places. On the same name, the later one wins:
1. The character sheet rules' own `macros` (NPC Book - Character Sheet → Rules), sent with each character.
2. This pack's `macros`.

| Field | Default | Meaning |
|---|---|---|
| `name` | required | Lower-cased. A letter first, then letters, digits and `-`. Anything else drops the entry. |
| `aliases` | `[]` | Other names for the same macro. |
| `params` | `[]` | Names for the arguments, in order (letters and `_`). In formulas a param is a variable in braces, `{TIMES}` (case ignored); in text fields `{times}` is replaced by what was written. |
| `defaults` | `{}` | `{ param: value }` used when the macro is written without that argument. |
| `text` | `""` | A short description, shown to the LLM next to the combatant (`{param}` filled in). |
| `actions` | `""` | Formula: extra actions a turn. |
| `actionsTimes` | `""` | Formula: actions a turn are multiplied by this (rounded down, at least 1). Several multiply together. |
| `immune` | `[]` | Keywords (`"{keyword}"` or a fixed word, `"*"` for everything). A hit from the other side whose keywords contain one has no effect at all: no damage, and no ability effect (stun, poison…). |
| `damageTaken` | `[]` | `[{ "match": "{keyword}", "mult": formula }]`: injury from a matching hit from the other side is multiplied by `mult` (`0.5` resistance, `2` weakness, `0` none). Applied after armor and the wound multiplier; a hit that gets through still does at least 1 unless `mult` is 0. |
| `mods` | `{}` | Always-on modifiers, each a formula: `attack`, `defense`, `damage`, `skill`, `resist`, `move`, `dr`, `dice` (bonus or penalty dice on its rolls), and `all` (attack, defense, skill and resist). They add up with conditions. `damage` may hold dice, `"1d6"`, `"{N}d6 + 2"`: they are rolled with every damage roll (doubled / maxed on a critical like the rest; dice can only be added). Any other key is the name of one defense, `"block": "{N}"`, and changes only that defense. |

| `only` | `[]` | Keywords: `mods` (and dice in `mods.damage`) only count for attacks and abilities whose keywords match, e.g. `["spell"]` for a bonus to spells only. For attack, skill and damage it is the user's own attack; for defense, resist and dr it is the incoming attack (`"only": ["spell"], "mods": { "resist": "{N}" }` resists spells better). Also chooses which attacks get the attack fields below. |
| `immuneExcept` | `[]` | Keywords of attacks that get through this combatant's `immune` anyway. |
| `phase` | `""` | A named state (`"insubstantial"`). Attacks and abilities between combatants in different phases do nothing, both ways. |
| `affects` | `[]` | Phases this combatant can still affect (`"normal"` = combatants with no phase, `"*"` = any). |
| `body` | `""` | The name of one of the rules' `bodies`: this combatant's hit-location table. |
| `woundMult` | `{}` | `{ type: formula }`: this combatant's own wound multiplier for those damage types, replacing the attack's. |
| `woundMultAt` | `"base"` | `base`: a location's own multiplier still wins · `all`: `woundMult` wins at every location too. |
| `injuryCap` | `""` | Formula (params and combatant variables, no `{INJURY}`): the most injury one hit can do to it. |
| `noWounds` | `false` | `true`: no crippling or severing at its locations. |
| `pools` | `{}` | `{ resource name: formula }`: added to that resource (now and its maximum) when the fight starts (a blessing or ritual done before the fight). `"FP"` or the first resource's name for FP. |

**Attack fields** (written directly in the definition, or inside an `attack` object). These apply to the attack or ability the macro is written on (the same item or ability, matched by name), or, with `only`, to the combatant's attacks whose keywords match. NPC Book - Character Sheet reads macros in trait, item and ability text (name, stat and effect fields).

| Field | Meaning |
|---|---|
| `area` | `{ radius, falloff, center, hits, defenses, defended, scatter }`. The attack is rolled at a spot (no defense): the target's position, or the user's with `center: "self"`. Everyone within `radius` yards of it is hit (`hits`: `all` · `enemies` · `others`); because positions are one line, two combatants "2 yd away" are both 2 yd from the spot. `falloff` ({YARDS} from the spot, {RADIUS}) multiplies the damage before armor (`"1"` = full damage everywhere); 0 or less: no effect. `defenses`: defenses the ones caught may roll (`["dodge"]`); a made one avoids it, or halves it with `defended: "half"`. `scatter` ({MARGIN} = by how much it missed): a miss lands that many yards short or past instead (`""` = a miss does nothing). An ability with an area affects everyone caught (damage, or its effect, each resisting on their own). **An area ability with a `dc` and `resist`** (a save) is read like a one-target one: the user doesn't roll, and everyone caught except the user saves against the DC on their own (half damage on a made save with `save: half`; a made save stops an effect and its conditions). Helpful effects (heal, buffs) don't call for a save. With `defense.model: "opposed"`, the `defenses` of those caught are compared with the placement roll. |
| `frag` | `{ damage, radius, skill, hits, defenses }`: fragments. Everyone within `radius` of the spot is attacked at `skill` ({YARDS} from the spot; default `10`); a success hits `hits` times ({MARGIN}; default `1`); each hit does `damage` (`"1d6 cut"`, `"3 cut"`) at its own random hit location. `defenses`: as for `area`. Works with or without `area`. |
| `push` | one push or a list, as in the rules' `knockback`, for this attack only. |
| `armorDivisor` | formula: divides armor (when `armorDivisors` is on). |
| `rof`, `recoil`, `acc` | formulas: shots per attack, recoil and accuracy, when the item text doesn't say. |
| `scale` | `{ max, cost, dice, add, turns }`: extra energy. When used, an ability can take 0 to `max` ({LEVEL} {COST}) steps of extra power ({N}); each formula ({N} {COST} {CAST} {LEVEL}) adds that much cost, damage dice (or heal / FP dice), flat damage and cast turns. You pick the power on the fight screen; the LLM writes "power 2" in the step. |
| `damageMargin` | formula: as the rules' `damageMargin`, for this attack only (it replaces the rules' one). |
| `track` | a resource name: this attack's damage comes off that resource instead of HP (a second damage track). The first resource (FP, by its name or `"FP"`) also gets the rules' `fatigue` (going down, HP past 0 with `hpPerFp`); another resource stops at 0. Shock, wound rolls, bleeding and hit-location wounds are for HP damage only. If the target has no resource by that name, the hit does HP damage and the log says so. |
| `condition` | a name or a list of names from the rules' `conditions`: put on what it hits, after its damage or effect. Not when the hit is resisted, a save is made, or the one hit is immune. |
| `deliver` | `{ skill, use, turns, defenses }`: a two-step ability. The first use is the cast (its own skill, paid then): it is held ready. The next use delivers it with `skill` (a skill or attribute name) as a `ranged` or `melee` attack the target can defend against (`defenses`, else the ability's own), then its effect or damage. `turns`: how many of the user's turns it stays held (0 = until used). |
| `maintain` | `{ cost, every, resource }`: as in `abilityRules`, for this ability. |
| `asDefense` | `{ against, perTurn, action }` (or `true`): the ability can be used as a defense when attacked (`against`: `melee`, `ranged`; `[]` = both), at most `perTurn` times between its turns, paying its cost; `action: true` uses up one of its actions on its next turn. |
| `reaches` | phases this attack reaches (`["insubstantial"]`). |
| `resistCap` | as in `abilityRules`, for this ability. |

Formulas use the combat formula language above, with the params plus `{HPMAX}` `{HP}` `{FPMAX}` `{FP}` (values when the fight starts). A param written as something that isn't a number is its default's number in formulas, else 0. **Name fields take the param's text instead:** `deliver.skill`, `deliver.use`, `track`, `condition`, every `defenses`, `match`, `against` and `resource` list, `area.center` / `hits` / `defended`, `push.dir` / `who` / `onFailure` / `when` and `push.roll.stat`. So `{ "deliver": { "skill": "{skill}" } }` with `{{thrown Hurl}}` delivers with the skill named Hurl. A broken formula is reported when you Save, and that field is off. In attack fields the params are filled in first, so give params names that aren't one of the variables a field uses (`{YARDS}`, `{N}`…): a param named `yards` would replace the distance.

**An attack's keywords** are the words of its name, the sheet's text for it (the weapon's *stat* text, e.g. `flaming`), its damage type (`3d6 cold`), and for abilities its kind (`spell`…) and effect (`poison`, `stun`…). A keyword matches whole words, case ignored, and can be several words (`"cold iron"`).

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
→ An item "Bomb" with `{{blast 3}}` hits everyone within 3 yd of where it lands. `{{shrapnel 5}}` adds fragments that each land at a random location. `{{charged 3}}` on an ability lets it spend up to 3 more for 3 more dice. `{{thrown Throwing}}` makes an ability a cast-then-throw. `{{ghost}}` on a trait puts a creature out of reach of solid attacks (and solid targets out of its reach); `{{blessed}}` on a weapon lets that weapon hit it. `{{talent 2}}` adds 2 to spells only.

---

## Fixed in the code (not in the pack)

- **One attack, ability, skill or maneuver use per turn, for LLM-controlled combatants**: further steps in its plan are skipped (readying a weapon also counts when `held.weapons` is on). Your own characters aren't stopped; the turn panel only notes that they already acted. Moving is free. Extra actions come from `{{extra-turn}}` / `{{extra-turn:N}}` in a trait or item, from *haste* abilities, from your own `macros` (`actions`, `actionsTimes`), or from a maneuver's `self.actions`.
- **Stun** loses the stunned one's actions; its defense modifier and how it ends come from `stun`. **"all"** buffs and debuffs cover attack, defense, skill and resist (not `dice`, `damage`, `dr` or `move`).
- **Which weapon or ability a step means**, case ignored: the exact name, else a name written whole in the step (the longest one wins), else a name that holds what the step wrote (the shortest one wins), else a name sharing the most words with it. The order on the sheet only breaks ties. So "Rolling Ember" and "Ember" on one sheet are never mixed up, and writing "with Rolling" finds Rolling Ember.
- **How a defense is rolled** comes from the Roll Dice pack's `defense.model`: `active` (against its own value), `passive` (no roll, the attack must reach a number) or `opposed` (compared with the attack's roll; see RollDice/RULES.md → Opposed defense). Bonus and penalty dice (`dice` modifiers) are rolled on attacks, defenses, ability rolls, saves, resist rolls and area placement rolls.
- **Positions** are one line in yards (cinematic): distance is the gap between two combatants, with no front, back or sides.
- Reaction triggers: `if_attacked`, `if_retreats`, `if_approached`, `if_ally_down`, `if_hp_below <n>`.
- Free-form actions use the pack's roles: `strength`, `agility`, `mind`, `health`, `will` and `perception`. These only find your attributes if the Roll Dice pack lists your sheet keys under `stats`. If they don't, a skill with that exact name is used, else the role rolls against 10.
- Shots and reload come from the weapon's text: `shots 1(2)`. Reach and range also come from the text: `Reach 1`, `Range 150/200`.

## What it reads from a sheet (via Roll Dice)

Combat reads `combat` entries (attacks, damage entries with `n/sides/add/type/mult/more`, and defenses named like the pack's defense names), `rollables`, `hp`, `fp`, `move`, `speed`, `dr`, `ac`, `attrs`, `resources`, `macros` (the `{{…}}` found in traits and items) and `macroDefs` (the sheet rules' macro definitions). Damage entries are linked to attacks by name. If something is missing, the fight setup uses the defaults above.

**Inventory items (character sheet item blocks).** Item attacks bring their `item`, `use`, `range` / `reach` and `hits` (`auto` = always hits, no roll or defense). Modifier blocks are already in the numbers the sheet sends. Worn armor comes in `armor` with its slots (`covers`); a piece on `all` (or with no slots) counts everywhere. Combat Mode spends what items use up itself, during the fight:

- **Ammo**: an attack's `ammo` (`[{ item, per, left }]`, from a Consumes block on an item such as Arrows) becomes a resource named like that item, shared by every weapon that uses it. Each attack uses `per`; with too little left the step is skipped ("out of Arrows").
- **Resource pools**: an attack's `costs` (Consumes blocks on FP, Mana, HP…) are paid on each attack, like an ability's cost. A pool named HP or Health takes HP (never down to 0).
- **Charges**: an item ability's `charges` (`{ pool, left, max }`) becomes a resource named like its `resource` ("Charges (Magic wand)") and pays the ability's cost. Unlimited charges are not tracked, and an item's charges are never taken from FP.

Ammo and charges show in the roster next to FP, and the end-of-combat summary says what was used ("Arrows 12 left (used 8)"), so the sheet can be brought up to date. The sheet itself is not changed.

## Built-in templates

- **Generic (default)** (`src/core/generic.js`): the default for new installs. It goes with the character sheet's *Generic (default)* rules and Roll Dice's *Generic (default)* pack: down at 0 HP, dead at `-{HPMAX}`, turn order by Speed, hit locations on 1d10 named like the sheet's armor slots (head, shoulders, torso, arms, hands, legs, feet; armor counts where it is worn), a Will roll at minus the injury to keep casting when hurt, stun at -2 defense ended by a Body roll, a Body roll against being stunned by one hit of more than half HP, range penalties, and +1 per turn of aiming (up to 3). Generic numbers, not from any published game; duplicate it to change them.
- **None (no rules)**: the engine defaults listed above (the old *Generic (no book data)* template).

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

- **Power**: shown for an ability with `scale`; the extra energy steps to spend, with the cost and cast time it comes to.
- **Aim at**: the target's own hit locations.
- **Let time pass** (with `skipTurnsMax`): while someone casts over several turns.
- **Situation** buttons (with `situations`): switch them on and off.
- After the enemy turn: **Run the turn again** runs the same plan again from where the turn started, with new rolls (the same rules and action limits apply), and **Plan it again** asks the LLM for a new plan from there. Undo goes back to the first run. Both are your choice, e.g. while testing rules.

## Buttons

The **Rules templates** block works the same in Roll Dice, NPC Book - Character Sheet and NPC Book - Combat Mode:

- **Dropdown**: your templates and the built-in ones. Picking one puts it in use at once.
- **New** / **Duplicate** / **Rename** / **Delete** (the icons next to it): New and Duplicate ask for a name and make the new template the one in use. The name is never read from the JSON. Built-in templates can't be renamed, deleted or edited: use **Duplicate to edit**.
- **The box**: the rules of the picked template. Problems are listed under it.
- **Save** (bottom right) writes the box back into the picked template and puts it in use. **Revert** throws your changes away. Switching to another template with unsaved changes asks first.
- **Import** makes a new template from a `.json` file (named after the file). **Export** downloads the box as `.json`.

Saving lists broken formulas in `downAtHp`, `deathAtHp`, `hpRolls` and `macros` (see *How saving works* for what each falls back to). Picking **None (no rules)** goes back to the defaults.

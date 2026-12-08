# Building on Combat Mode

Combat Mode runs the fight: the rules, every roll, effects and conditions, the action economy, the turn loop and the LLM's plans. It does **not** decide what the battlefield looks like or how it is drawn. Another extension can take those over and still use everything Combat Mode does, the same way Roll Dice handles all dice rolling for other extensions.

Example: a tactical 2D grid extension. It tells Combat Mode where everyone stands and how far apart they are (a **space**), adds cover and line of sight (**asks**), draws the map (a **panel** or its own window), and moves tokens by submitting ordinary actions (**act**). Combat Mode keeps resolving the attacks, damage, effects and turns.

What stays with Combat Mode, and what an extension owns:

| Combat Mode owns | An extension may own |
|---|---|
| Rules, rolls (through Roll Dice), effects, conditions, triggers | Where combatants are and what a position is |
| Turn loop, action economy, LLM prompts and plans | Distance, movement, line of sight, scatter |
| The fight's saved state | Extra modifiers (cover, flanking, high ground) |
| The combat screen | Vetoing steps (walls, occupied squares) |
| | Its own views (a map panel, a separate window) |
| | Its own fight data (in its own key, see "Keeping your own data") |

## Getting the API

`window.CombatMode.api` (Combat Mode `version` 4 and up). Combat Mode fires `combatmode:ready` on `document` once it has loaded. Your extension may load before or after it, so handle both cases:

```js
function withCombat(fn) {
    if (window.CombatMode?.api) return fn(window.CombatMode.api);
    document.addEventListener('combatmode:ready', (e) => fn(e.detail.api), { once: true });
}

withCombat((api) => {
    api.setSpace(MY_GRID);
    api.on('attackMods', coverMods);
    api.addPanel({ id: 'my-grid', title: 'Map', render: drawMap });
});
```

| Member | What it is |
|---|---|
| `api.version` | `1`. Raised when something here changes. |
| `api.on(name, fn)` | Listen to an event or answer an ask (see below). Returns a function that removes the listener. |
| `api.setSpace(provider)` | Replace the built-in line with your own space. `null` switches back to the line. |
| `api.space()` | The active space. |
| `api.line` | The built-in line space, to copy from or wrap. |
| `api.fight()` | The open fight's state, or `null` when the combat screen is closed. |
| `api.act(step)` | A player-controlled combatant acts, exactly as if the turn form had been used. |
| `api.edit(id, field, value)` | Change a combatant's field by hand, as the roster does. |
| `api.refresh()` | Redraw the combat screen and every panel. |
| `api.addPanel(panel)` | Add a box to the combat screen. Returns a function that removes it. |
| `api.query` | The engine's own answers, measured through the active space: `dist(a, b)`, `distTo(c, pos)`, `opponents(st, c)`, `allies(st, c)`, `nearestOpponent(st, c)`, `inReach(c, weapon, t)`, `byId(st, id)`, `active(c)`, `helpless(c)`. |

A listener or panel that throws is logged to the console and skipped. One broken extension does not stop a fight.

## Spaces: where the fight happens

By default a fight takes place on **one line**: `combatant.pos` is a number of yards, and distance is the gap between two numbers. A space replaces all of that. Once a space is set, the engine never reads a position itself. It only asks the space.

The rules:

- **Positions are yours.** `combatant.pos` and spots (where an area ability lands) hold whatever your space uses, such as `{ x: 3, y: 5 }` or a hex id. They must be plain JSON, because the fight is saved in the chat's metadata and copied for undo.
- **Distances are always in yards.** Ranges, reach, Move, area radius, knockback, `escapeDistance` and every rules formula are in yards. Convert from your units in `distance` / `distanceTo` (for example, one square = 1 yd, or one square = 2 yd).
- **Change only the combatant you are given.** The plan review runs moves on copies of the combatants to warn about range. Never look combatants up yourself inside a space function.
- **Set it before the fight starts.** `place` is called when a fight is created and when someone joins. A space set halfway through a fight will find line numbers in `pos`.

### The space contract

```js
const MY_GRID = {
    id: 'my-grid',                 // required
    label: 'Grid',                 // shown on the roster's position field

    // required
    distance(a, b) {},             // yards between two combatants
    distanceTo(c, pos) {},         // yards from a combatant to a position (a spot, an area's center)
    moveToward(c, t, yards) {},    // move c toward combatant t, stopping 1 yd from it; set c.pos; return yards moved
    moveAway(c, from, yards) {},   // move c directly away from `from`; set c.pos; return yards moved
    spot(c, ref, yards) {},        // a position `yards` from c toward combatant `ref` (ref may be null); return it

    // optional
    moveTo(c, pos, yards) {},      // move c toward a position, at most `yards`; set c.pos; return yards moved
    teleport(c, pos, yards) {},    // Blink / Teleport directly to `pos` (ignoring obstacles) within `yards`; return yards moved or null
    scatter(pos, yards) {},        // an area attack missed its spot by `yards`: return { pos, text }
    place(st, c, by) {},           // c enters the fight: set c.pos (by = the combatant who summoned it, or null)
    inWall(c, center, wall) {},    // is c inside a wall standing at `center`? wall = { thick, span, from, dir?, end? }
    inCone(a, targetPos, cone, c) {}, // is c inside a cone ({ radius, angle }) from `a` toward `targetPos`? (Fire Breath)
    inGuardCone(a, g, t) {},       // does guardian `g` protect `t` from `a`? (default 2D: 90° cone behind `g` away from `a`)
    firstInPath(st, a, t, far) {}, // first opponent on the ray from `a` toward `t` within `far` yards (Arcane Wave)
    minDistOnPath(from, to, other) {}, // closest distance `other` came along a move from `from` to `to` (2D pass-through OA / Bridge-cover)
    canFlee(st, c) {},             // can `c` escape the fight here? (for bounded 2D maps with exit edges)
    blocked(a, t, weapon) {},      // '' = a can use `weapon` on t; any text = why not ("a wall is in the way")
    posText(pos) {},               // a position as text, for the log and the roster
    parsePos(text) {},             // the roster's text back into a position
};
```

| Function | Called when |
|---|---|
| `distance` | Every range and reach check, nearest-opponent choice, the prompt's distance lines, auras, retreats. |
| `distanceTo` | An area's victims, the combatant standing on a targeted spot. |
| `moveToward` / `moveAway` | Move, retreat and flee steps, the LLM's moves, knockback and pull effects, the plan review's simulation. `from` can be a pseudo-combatant `{ id, pos }`, such as the blast of an area attack pushing people away. |
| `moveTo` | A step that carries `to` (see "Acting"). Without `moveTo`, such a step is logged as impossible. |
| `teleport` | `Blink` / `Teleport` when the step carries a destination tile `to`. Without `teleport`, sets `c.pos = pos` if `distanceTo(c, pos) <= yards`. |
| `spot` | An ability aimed at a scalar spot distance. For 2D tile targeting, `step.spot` (or `step.spotPos`) may also be a raw space position object (e.g. `{ x: 4, y: 2 }`). |
| `scatter` | An area attack with `scatter` misses. `text` completes "lands N yd ___ the spot" (the line uses "short of" / "past"). |
| `place` | `createCombat` (each combatant) and `addCombatant` (summons, joiners). On entry, `c.pos` holds the setup's line yards, and `c.size` holds its tile footprint (`1`, `2`, `3`, unused in 1D). A creature an ability places at a spot (`place`) already has `c.pos` = that spot, and a wall one (`wallLine`) has `c.wall = { thick, span, from, dir?, end? }`. |
| `inWall` | A wall spell (attack field `wallLine`): who its area and zone catch. `thick` yards thick, `span` yards long, `from` where it was cast from (optional `dir` / `end` from `step.wallDir` / `step.wallEnd`). |
| `inCone` | A cone ability (`Fire Breath`, effect `cone`): who inside `{ radius, angle }` from `a` toward `targetPos` is hit. Default 2D `{ x, y }` uses an angular cone. |
| `inGuardCone` | `Guardian` trait: whether guardian `g` intercepts an attack from `a` to `t`. Default 2D `{ x, y }` uses a 90° cone (±45°) behind `g` away from `a`. |
| `firstInPath` | `Arcane Wave` (`firstInPath`): first active opponent on the ray from `a` toward `t` within `far` yards. Default 2D `{ x, y }` raycasts a 1-tile-wide beam. |
| `minDistOnPath` | `moved` triggers (`Bridge-cover`): closest distance to `other` during a move from `from` to `to`, so moving *through* reach triggers in 2D. |
| `canFlee` | `flee` action: lets bounded 2D maps allow escaping at map edges/exit tiles instead of requiring `escapeDistance` (30 yd). |
| `blocked` | Every `inReach` check. A non-empty answer makes the target out of reach, and the text appears in the log ("out of range (…, a wall is in the way)"). |
| `posText` / `parsePos` | The log ("bo position → 7,2", "moves 4 yd · 0,0 → 4,1") and the roster's position field. Without them, positions are shown and read as JSON. |

The built-in line is a complete example (`src/engine/space.js`, also available as `api.line`). `tests/extensions-api.test.mjs` contains a small working grid.

## Events: what happened

Listen with `api.on(name, fn)`. Return values are ignored.

| Event | Arguments | When |
|---|---|---|
| `open` | `(fight)` | The combat screen opens, for a new fight or a resumed one. |
| `change` | `(fight)` | After every change is saved: each action, plan run, turn, edit and undo. This is the one to redraw on. |
| `line` | `(fight, text)` | Each line the engine writes to the turn log. |
| `roll` | `(roll)` | Each success roll: `{ total, value, target, success, crit, margin, dice, parts, dcParts, … }`. `parts` lists every named modifier. |
| `step` | `(fight, step, source)` | A queued step has run. `source`: `player`, `plan`, `reaction`. |
| `stage` | `(fight, stage, ctx)` | A decision point (see below). You can also change `ctx`. |
| `over` | `(fight)` | The fight is decided (one side is out, a countdown or trigger ended it). |
| `close` | `(fight)` | The combat screen closes (the fight stays saved in its chat unless it was ended). |
| `end` | `(fight, { summary })` | The user ends the fight. `summary` is the text sent to the chat, or `null` when ended without one. |

**Undo and resume.** After an undo the screen holds a different state object. Always read `api.fight()` (or the argument you were given) and do not keep a reference to an old fight.

### `stage`: the decision points

The same points the rules' triggers use (`RULES.md` → triggers): `turnStart`, `turnEnd`, `declare`, `cast`, `roll`, `hit`, `defense`, `defended`, `damage`, `damaged`, `condition`, `move`, `moved`, `down`, `countdown`, `resolved` (an area attack is done: `vars.KILLS`, `vars.KILLS_LIVING`), `summoned` (subject = the summoner, `other` = what came in, `ctx.race`), `fled` (it got away). Your listener runs **before** the combatants' own triggers. `ctx` holds:

- `subject` and `other`: the combatants involved. For example, at `hit` the subject is the one hit and `other` is the attacker. At `move`, `other` is who the mover moves toward or away from (`null` for a move to a position).
- `w`: the weapon or ability, where there is one.
- `vars`: the stage's variables (`ROLL`, `MARGIN`, `DAMAGE`, `YARDS` …).

You can set what a trigger effect sets there, with the same meaning as the table in `RULES.md`: `ctx.mod` (add to it), `ctx.cancel = true`, and at `damage` also `ctx.damage` and `ctx.armor`. A cancel set by you skips the combatants' triggers for that stage.

Example (difficult terrain): `api.on('stage', (st, stage, ctx) => { if (stage === 'move' && inMud(ctx.subject)) ctx.cancel = true; })`.

## Asks: what you add

The engine asks every listener and uses the answers. Empty answers (`null`, `undefined`, `''`, `[]`) count as "nothing to add".

| Ask | Arguments | Answer | Used for |
|---|---|---|---|
| `attackMods` | `(fight, attacker, target, weapon)` | `{ label, n }` or a list of them | Added to attack rolls and to rolls of abilities aimed at an opponent (not on allies). Each modifier is named in the roll's math and the log, e.g. cover −2, flanking +1. |
| `gate` | `(fight, step, source)` | `''`, or a reason | The first reason refuses the step before anything is paid. The log says `"<actor> <action>: <reason> · step skipped"`. Covers every step: the player's, the LLM's plan, reactions. |
| `consent` | `(fight, actor, target, ability)` | `boolean` or `{ yes: boolean }` | Asked when an ability with `consent: true` targets someone other than its user. The first boolean answer decides whether `target` agrees (otherwise falls back to user/LLM prompt). |
| `signal` | `(fight, { name, subject, npcId, vars })` | `{ conditions: [names], text }` | A trigger's effect `signal`. `npcId` is the subject's scene key (`'user'` or an NPC id). Returned `conditions` (rules conditions) are applied to the subject and `text` is logged. |
| `prompt` | `(fight)` | A line or a list of lines | Added to the LLM's turn prompt, after the situation lines, e.g. `[Map] goblin#2 is behind the barricade (cover −2)`. Use it so the LLM plans with your map in mind. |

```js
api.on('attackMods', (st, a, t, w) => (behindCover(t, a) ? { label: 'cover', n: -2 } : null));
api.on('gate', (st, step) => (step.to && occupied(step.to) ? 'that square is taken' : ''));
api.on('consent', (st, a, t, w) => (isTrustedAlly(t, a) ? true : null));
api.on('prompt', (st) => `[Map] ${describeMap(st)}`);
api.on('signal', (st, s) => (s.name === 'awakening' ? { conditions: ['Ascended'] } : null));
```

## Acting

`api.act(step)` runs a step for a **user-controlled** combatant during the player's turn (`fight.phase === 'player'`), exactly as the turn form does. It pays the action costs, runs reactions, saves, records undo and redraws. Outside the player's turn, or for a combatant that isn't the user's or isn't in this turn, it does nothing.

```js
{ actor: 'bob', action: 'attack', target: 'goblin', weapon: 'Axe', mod: 0 }
{ actor: 'bob', action: 'move', to: { x: 4, y: 7 }, yards: 5 }   // a move to a position (needs space.moveTo)
{ actor: 'bob', action: 'move', target: 'goblin', yards: 3 }      // toward a combatant, as before
```

- `to`: any position of your space. A step with `to` whose action moves (`effect` `move_toward` / `move_away`, e.g. the built-in `move`) goes to that position through `space.moveTo`. It moves at most `yards`, and never more than the mover's Move. Being stuck, the `move` stage, approach reactions and retreat reactions (opponents who no longer have the mover in reach) all apply as for any move.
- Other fields are the turn form's: `target`, `weapon`, `yards`, `mod`, `location`, `spot`, `power`, `posture`, `ammo`, `targets`.
- The LLM's side still plans with targets and yards. Your space turns those into positions (`moveToward` / `moveAway`). Use the `prompt` ask to tell the LLM about the map.

`api.edit(id, field, value)` changes a field by hand, like the roster (`hp`, `fp`, `pos`, `posture`, …), with an undo point. For `pos` the value goes through `space.parsePos` and is logged with `posText`. Use it for free repositioning ("drag a token"), not for movement that should cost an action.

## Panels

```js
const remove = api.addPanel({
    id: 'my-grid',           // one panel per id: adding the same id again replaces it
    title: 'Map',            // optional heading
    render(el, fight) {},    // draw into el
});
```

`render` runs after every redraw of the combat screen, with a **new** empty element each time. Draw into it, or move your own long-lived element (such as a canvas) into it. The panel sits under the roster in the phone layout and above the transcript in the desktop layout. Clicks, changes and input inside a panel stay inside it, so the screen's own handlers never see them. Use `api.act` / `api.edit` to change the fight, and `api.refresh()` when only your own view changed.

A large map can also live in your own window instead. Listen to `open` / `change` / `close` and draw it there.

## Keeping your own data

The fight is a plain JSON object saved to the chat's metadata after every change, and copied for undo. Keep data that belongs to one fight (walls, terrain, token art) under your own key, for example `fight.myGrid = { … }`, set in an `open` listener or a space's `place`. It is then saved, undone and restored with the fight. Never change Combat Mode's own fields directly. Go through `act` / `edit`.

## Example: the bones of a grid extension

```js
withCombat((api) => {
    const sq = (p) => p;                 // 1 square = 1 yd
    api.setSpace({
        id: 'grid', label: 'Grid',
        distance: (a, b) => sq(Math.max(Math.abs(a.pos.x - b.pos.x), Math.abs(a.pos.y - b.pos.y))),
        distanceTo: (c, p) => sq(Math.max(Math.abs(c.pos.x - p.x), Math.abs(c.pos.y - p.y))),
        moveToward: (c, t, yards) => pathToward(c, t.pos, yards, 1),   // your pathfinding; set c.pos, return yards
        moveAway: (c, from, yards) => pathAway(c, from.pos, yards),
        moveTo: (c, p, yards) => pathToward(c, p, yards, 0),
        spot: (c, ref, yards) => lineFrom(c.pos, ref?.pos, yards),
        scatter: (p, yards) => ({ pos: randomNear(p, yards), text: 'off' }),
        place: (st, c, by) => { c.pos = by ? freeSquareNear(st, by.pos) : startSquare(st, c); },
        blocked: (a, t, w) => (w.ranged && !lineOfSight(a.pos, t.pos) ? 'no line of sight' : ''),
        posText: (p) => `${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[p.x]}${p.y + 1}`,
        parsePos: (s) => ({ x: s.toUpperCase().charCodeAt(0) - 65, y: Number(s.slice(1)) - 1 }),
    });
    api.on('attackMods', (st, a, t) => (coverBetween(a.pos, t.pos) ? { label: 'cover', n: -2 } : null));
    api.on('gate', (st, step) => (step.to && takenSquare(st, step.to) ? 'that square is taken' : ''));
    api.on('prompt', (st) => `[Map] ${mapText(st)}`);
    api.addPanel({ id: 'grid', title: 'Map', render: (el, st) => drawGrid(el, st, (actor, to) => api.act({ actor, action: 'move', to })) });
});
```

## Top-level `window.CombatMode`

In addition to `window.CombatMode.api`, the global exposes:

| Member | Signature / Value | Description |
|---|---|---|
| `version` | `4` | Extension API version (`3` added `effects`; `4` added `api`). |
| `open()` | `() → void` | Starts or resumes the combat screen for the current chat. |
| `setup()` | `() → void` | Opens the fight setup dialog. |
| `openBestiary()` | `() → void` | Opens the Bestiary window. |
| `api` | `ExtensionAPI` | Spaces, events, asks, panels, and engine queries (documented above). |
| `effects` | `EffectsAPI` | Read-only Effects Library API (see below). |
| `debug` | `{ entries(), last(), clear(), rolls(), rollStats(), clearRolls() }` | Diagnostic logs and roll statistics. |

### Effects Library API (`window.CombatMode.effects`)

| Member | Signature / Value | Description |
|---|---|---|
| `version` | `2` | Effects API version. |
| `event` | `'combatmode:effects'` | Document event name dispatched whenever the effects library changes. |
| `list()` | `() → EffectSummary[]` | Sorted summaries `[{ name, text, params, aliases, defaults, kind, damageType, ui }]`. |
| `get(name)` | `(name: string) → EffectSummary \| null` | Summary by name or alias, or `null`. |
| `has(name)` | `(name: string) → boolean` | Whether `name` (or alias) exists in the active template's effects library. |
| `definition(name)` | `(name: string) → EffectDef \| null` | Deep copy of the full effect definition, or `null`. |
| `open()` | `() → Promise` | Opens the Effects Library editor modal. |

## Document Events

| Event | `e.detail` | When |
|---|---|---|
| `combatmode:ready` | `window.CombatMode` | Dispatched once when Combat Mode finishes initializing. |
| `combatmode:effects` | `EffectSummary[]` | Dispatched on startup and whenever the effects library changes or switches templates. |
| `combatmode:bestiary` | `null` | Dispatched when the Bestiary is flushed or updated from settings. |
| `combatmode:bestiary-library` | `null` | Dispatched when the Bestiary library changes. |
| `gc-debug-changed` | `null` | Dispatched when the debug logging toggle changes in settings. |


# NPC Book Combat System (SillyTavern extension)
A sister extension for [NPC Book](https://github.com/lalzy/ST-NPC-Book) and [NPC Book - character sheets](https://github.com/lalzy/ST-NPCBook-Character-Sheets)

Combat System is an heavily modifiable combat-system through definining rules (see [RULES.md](RULES.md)). It comes with a default d100 system which pairs with the character-sheet system see [CORE-RULES.md](CORE-RULES.md).

it has been loosely tested with D&D 5e and Gurps rulesets (not included, you'll need to define them yourself) and works fairly well with them.

A generic combat screen. Game systems are rule packs you write or import in Roll Dice (only a Blank pack is built in). Combat as its own mode. The main chat is the story; a fight runs on a separate screen with its own transcript and its own LLM calls. You press **Next turn** every time, so you can check and correct anything before it goes further.

## Requirements
- [NPC Book](https://github.com/lalzy/ST-NPC-Book)
- [NPC Book - Character Sheet](https://github.com/lalzy/ST-NPCBook-Character-Sheets)
- [Dice Roller](https://github.com/lalzy/ST-DiceRoller)

# Install
In SillyTavern, open **Extensions** (the stacked-cubes icon) → **Install extension**, paste this link and install:

```
https://github.com/lalzy/ST-NPCBook-Combat-mode
```

Or install it manually: download this repository and put the files in `SillyTavern/data/<your-user>/extensions/ST-NPCBook-Combat-mode/`, then reload SillyTavern.

# Settings
Most of the plugins settings can be found under: TopBar->Extension->NPC Book - Combat Mode

However Rules, and Effects are found under TTRPG Rules>Combat Mode



## Using the plugin
Firstly the plugin comes with a bestiary/enemy-book system that utilizes the NPC-Book system to create a 'sister' version for enemies. You can access it by pressing ![Bestiary icon](https://github.com/lalzy/ST-NPCBook-Combat-mode/blob/main/icon.svg?raw=true) button in the NPC-Book (top-right next to import/export)

The LLM can create new enemies just as it can create NPCs and you'll get a similar pop-up after it's created a new enemy as you would with NPC (Best-match selection).

To access combat select the Combat-mode ![Combat-mode in wand menu](https://github.com/lalzy/ST-NPCBook-Combat-mode/blob/main/image2.png?raw=true) from wand-menu and you'll get taken to the setup screen below:

![combat setup image](https://github.com/lalzy/ST-NPCBook-Combat-mode/blob/main/image3.png?raw=true)
Here you select which characters or enemies are figthing and the overall conditions. Most of this will be pre-set by the LLM but since it can hallucinate you should double-check it.

**Note:** you can define reactions before combat by going into the Bestiary book, or the NPCbook/NPC-card and set the reaction table in advance, or have the LLM generate it for you.

Enemies are shown to the right of the NPC listing:
![image of the changed NPC Bar](https://github.com/lalzy/ST-NPCBook-Combat-mode/blob/main/image1.png?raw=true)


![image of: combat turn - setup](https://github.com/lalzy/ST-NPCBook-Combat-mode/blob/main/image4.png?raw=true)
Next is the reaction setup. This uses the pre-defined setup of the NPC/enemies defined on creation (or post-creation). If any are missing you can define them here or have the LLM define them. Reactions are what the character(s) will do when certain situations occur (if the combat system allow for it, and they have the capability to do so, i.e; they hold a shield and have enough fatigue they will block).

## The combat loop
**For this example we will assume this order player->enemy->ally.  Where the ally is controlled by the LLM.**

![image of: combat turn - player-turn](https://github.com/lalzy/ST-NPCBook-Combat-mode/blob/main/image5.png?raw=true)
1. Player's turn. You pick the action you want to make then press do it. For the default ruleset you have a primary action (attack, use ability) and a minor action (move, change posture). You can use a minor action in-exchange for a primary one, which means you can move twice.

![image of: combat turn - enemy-turn](https://github.com/lalzy/ST-NPCBook-Combat-mode/blob/main/image6.png?raw=true)
2. The LLM decides what it wants to do for it's turn (for enemies and allies) and then executes it, shown as a combat-log:
![image of: combat turn - enemy-turn result](https://github.com/lalzy/ST-NPCBook-Combat-mode/blob/main/image7.png?raw=true)

**note that if user is controlling allies it'll work same as with user-turn**

![image of: combat turn - enemy-turn result](https://github.com/lalzy/ST-NPCBook-Combat-mode/blob/main/image8.png?raw=true)
3. End of combat - Once all combatants have been incapacitated (on either-side) the end of combat screen wil open and an end-state will be narrated. Once closed this summary will be sent to the LLM as a user-message and it'll continue the narrative from there.

### Starting combat as greeting
Same as NPC Book (see it for details), the Json parameter to add is:

```json
"combat": {"enemies": [{"id": "goblin_1", "count": 3, "at": 10}], "ambush": "enemy",
           "countdowns": [{"in": 5, "text": "the bridge falls", "end": true}]},

"enemies": [{"id": "goblin_1", "name": "Goblin", "traits": {"race": "goblin"},
  "ext": {"NPC_Book_character_sheet": {"enabled": true,
    "attrs": {"Body": 6, "Mind": 4, "Personality": 3},
    "skills": [{"name": "Short blade", "level": 40}, {"name": "Bow", "level": 30}],
    "equipment": [
      {"name": "Rusty shortsword", "category": "weapon", "blocks": [{"type": "attack", "skill": "Short blade", "damage": "1d6 cut"}]},
      {"name": "Shortbow", "category": "ranged", "blocks": [{"type": "attack", "skill": "Bow", "damage": "1d6 pierce", "use": "ranged", "range": 40}]},
      {"name": "Leather scraps", "category": "armor", "blocks": [{"type": "defense", "kind": "armor", "value": 1}]}]}}}]
```


As can be seen, defining enemies is very similar to defining NPCs.

**NOTE: order is not required. you can define the "enemies" block after "combat" block** 

To attach allies, simply add the Allies entry to the combat json (below as example). **NOTE THAT ENEMIES AND NPCs MUST ALL HAVE VALID CHARACTER SHEETS TO DO COMBAT**.

``` json
"combat":{"allies":["NPC_ID1", "NPC_ID2"]}
```

### Data
The data, such as what enemies are currently available is all stored in the current-message's meta-data, meaning reverting/swiping/regenerating will change what enemies are available (if any).

## Sister extensions
[NPC Book Progression](https://github.com/lalzy/ST-NPCBook-Progression) gives a leveling system to the character sheet which pairs well with the combat system.


# Creating new extensions
This extension is extendible see [extensions.md](extensions.md) for creating things, such as Grid-battle modes or whatever.
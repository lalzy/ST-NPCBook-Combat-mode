# Default Ruleset (Combat)

## Core Rules:
The ruleset is an d100 skill system with short and lethal fights. It is designed to work with and pairs with the core-rule/default-rule of Character Sheets and uses those sheets for it's combat system.

Through Automated AI-testing (claude and gemini emulating or running ST-headless simulations) the average fight seems to hit about 2-4rnds with Duels (between specific archetypes like shield figthers) lasting upwards of ~12-13 rnds.


## Action Economy:
Everyone is given 2 actions. A primary action and a minor action. Primary action is things like consuming item, figthing, using abilities. While minor action is things like moving, or changing posture (standing/crouching).

Some traits/abilities may grant additional actions or change the nature of certain actions (Such as the trait double-spells which makes abilities into minor actions).

## Power scaling
Power scaling comes primarily from a mixture of skills and Traits (and the synergy between them). Lv1 is relatively brutal by design and you start to truly come 'online' around Lv4-6 (depending on build). Consider Lv4-6 to be the D&D 5E equivellent of hitting Lv 12. In general playstest have shown that most builds even out at Lv10 so biggest divise is the initial Lv1-6 band (Some builds are extremely strong Lv1 while others are effectively useless but the average build does ok).

## Damage
The combat systems holds 10 damage types: Arcane, Blunt, Cold, Cut, Fire, Holy, Necrotic, Pierce, Poison and Shock.
There are various effects including immunity to damage types (I won't list all of them here).

# Combat formulas
| action | formula | note |
| -- | -- | -- |
| (physical) attack  | d100 <= skill-level - armor | This is if your attack will hit. Opponent still can do an active defense reaction |
| (spell) attack | d100 <= 2 x T  | t = tier1: (SL + 10) Tier2: (SL - 50) Tier3: (SL-99) |
| aimed | -20 for limbs, -40 for head | head takes x2 damage |
| block/parry/dodge |  d100 <= 0.9 × skill × (1 + bonus / 100) + penalty | It's a scaling formula, each level maters high in the early to mid, and ween of slightly later. 99-skill gives you 89 block chance, +10 grants you 98 block chance and an +20 bonus will give you 107 which gurantee blocks (with no penalties). |
| (spell) resistance | d100 <= 50 + 10 x (caster-attribute - target-attribute) |  |

## Fatigue penalties	
They only apply to non-spells.
| threshold | roll penalty | Example (10 fatigue max) |
| -- | -- | -- |
| 0% | none | 0 |
| 50% | -15 | 5 |
| 75% | -30 | 8 |
| 90% | -50 | 9 |
| > 100% | unconcious | 11+ |


## resurrection / permanent-wounds/conditions
Wounds and ressurection is a bit hard to come-by. It exist but isn't a gurantee stay-off death (failed resurrection attempt such as spell failure will NOT ALLOW YOU TO RESSURECT EVER!), some effects may cause your body to simply be irrecoverable (shattered to pieces, exploded, etc). Do not go into a battle thinking you have a way to be saved simply because you have a priest with you.

## Flight
Some monsters or forms unlock flight. In flight can not be hit by melee, and immune to ground effects.

## Monsters
The core set comes with a complete set of monsters(such as goblins, bandits) and some (nasty) boss encounters (like an lv25 dragon). As a general rule monsters and players work the same way. lvs are defined much the same (skill points, traits, etc) often with a monster having a unique trait (like Dragon) that grants additional effects/immunities over what normally is available. But as a general rule, monsters and players operate on the same-field.

See the MONSTERS.md document for a list of the core bestiary (it also include details on the unique traits).
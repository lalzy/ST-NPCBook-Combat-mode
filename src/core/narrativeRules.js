// The free-form ("narrative") action rules of the default template: rule data, not engine data. A rules template
// sets its own under `narrative` (same shape). Patterns are regular-expression sources, matched case-insensitively.
//   intents: [{ id, label, effect, mode, match, skills, stat, resist: [roles: best of], melee, weaponSkill, situation }]
//     (checked in order; the first whose `match` fits the words; one with no match is the fallback)
//   situation kinds: targetHurt (the bands below) · compare { role, div, max } · actorHurt { below, mod, text } ·
//     outnumbered { max } · fallen { max } · stunned { mod } · nearDeath { below, mod } · words { match, mod, text }
//   effects: { id: { text, condition } } (ids the engine applies: damage, surrender, bind, knockdown, disarm, distract, kill, none)
//   improvised: the improvised-weapon attack (sizes, damage types, strength bonus formula on {ST}, skills, long throws)
//   supernatural / immovable / liftVerbs: what a character without powers can't attempt, what nobody can lift
export const NARRATIVE = {
  "intents": [
    {
      "id": "finish",
      "label": "Finish off a helpless foe",
      "effect": "kill",
      "mode": "check",
      "match": "\\b(finish (?:it|him|her|them|the \\w+) off|coup de gr[a\u00e2]ce|slit (?:its|his|her|their) throat|behead|execute|kill (?:it|him|her|them|the \\w+)|final blow|put (?:it|him|her|them) out of (?:its|his|her|their) misery|stab (?:the |its |his |her )?(?:downed|unconscious|fallen|helpless|bound))",
      "skills": [],
      "stat": "agility",
      "resist": [],
      "melee": true,
      "situation": [
        {
          "kind": "stunned",
          "mod": 2
        }
      ]
    },
    {
      "id": "improvised",
      "label": "Attack with something at hand (throw a rock, swing a chair\u2026)",
      "effect": "damage",
      "mode": "attack",
      "match": "\\b(throw|hurl|toss|fling|pelt|lob|smash (?:a|the|my) |swing (?:a|the|my) |hit (?:it|him|her|them) with|club|bash (?:it|him|her|them) with|pick up (?:a|the|some) )",
      "skills": [],
      "stat": "agility",
      "resist": [],
      "melee": false,
      "situation": []
    },
    {
      "id": "surrender",
      "label": "Demand surrender / intimidate",
      "effect": "surrender",
      "mode": "contest",
      "match": "\\b(surrender|yield|give up|lay down|drop (?:your|its|his|her|their) (?:weapon|arms)|intimidat|threaten|menac|scare|frighten|cow|demand)",
      "skills": [
        "Intimidation",
        "Intimidate",
        "Leadership"
      ],
      "stat": "will",
      "resist": [
        "will"
      ],
      "melee": false,
      "situation": [
        {
          "kind": "targetHurt"
        },
        {
          "kind": "compare",
          "role": "strength",
          "div": 2,
          "max": 3
        },
        {
          "kind": "actorHurt",
          "below": 0.5,
          "mod": -1,
          "text": "is hurt and less frightening"
        },
        {
          "kind": "outnumbered",
          "max": 3
        },
        {
          "kind": "fallen",
          "max": 2
        },
        {
          "kind": "stunned",
          "mod": 1
        }
      ]
    },
    {
      "id": "persuade",
      "label": "Talk down / persuade",
      "effect": "surrender",
      "mode": "contest",
      "match": "\\b(persuad|convince|talk (?:it|him|her|them) down|negotiat|reason with|bargain|bribe|calm|plead|parley|offer)",
      "skills": [
        "Persuasion",
        "Diplomacy",
        "Negotiation",
        "Deception"
      ],
      "stat": "mind",
      "resist": [
        "will"
      ],
      "melee": false,
      "situation": [
        {
          "kind": "targetHurt"
        },
        {
          "kind": "outnumbered",
          "max": 3
        },
        {
          "kind": "fallen",
          "max": 2
        },
        {
          "kind": "stunned",
          "mod": 1
        }
      ]
    },
    {
      "id": "restrain",
      "label": "Restrain / tie up",
      "effect": "bind",
      "mode": "contest",
      "match": "\\b(tie|bind|rope|restrain|shackle|manacle|cuff|pin|hold (?:it|him|her|them) down|grapple|wrestle|subdue|capture)",
      "skills": [
        "Grappling",
        "Wrestling",
        "Ropes",
        "Binding"
      ],
      "stat": "agility",
      "resist": [
        "strength",
        "agility"
      ],
      "melee": true,
      "situation": [
        {
          "kind": "stunned",
          "mod": 3
        },
        {
          "kind": "nearDeath",
          "below": 0.25,
          "mod": 2
        },
        {
          "kind": "words",
          "match": "\\b(rope|cord|chain|manacle|shackle|net)",
          "mod": 1,
          "text": "Has something to tie with"
        }
      ]
    },
    {
      "id": "shove",
      "label": "Shove / trip / knock down",
      "effect": "knockdown",
      "mode": "contest",
      "match": "\\b(shove|push|trip|knock (?:it|him|her|them)? ?(?:down|over)|tackle|slam|kick (?:its|his|her|their) legs|sweep)",
      "skills": [
        "Athletics",
        "Grappling",
        "Wrestling",
        "Brawling"
      ],
      "stat": "strength",
      "resist": [
        "strength",
        "agility"
      ],
      "melee": true,
      "situation": [
        {
          "kind": "stunned",
          "mod": 2
        },
        {
          "kind": "compare",
          "role": "strength",
          "div": 2,
          "max": 3
        }
      ]
    },
    {
      "id": "disarm",
      "label": "Disarm / snatch a weapon",
      "effect": "disarm",
      "mode": "contest",
      "match": "\\b(disarm|knock (?:the|its|his|her|their) (?:weapon|sword|blade|axe|bow|spear)|snatch|wrest|grab (?:the|its|his|her|their) (?:weapon|sword|blade|axe|bow|spear))",
      "skills": [],
      "stat": "agility",
      "resist": [
        "strength",
        "agility"
      ],
      "melee": true,
      "weaponSkill": true,
      "situation": [
        {
          "kind": "stunned",
          "mod": 2
        }
      ]
    },
    {
      "id": "feint",
      "label": "Distract / feint / taunt",
      "effect": "distract",
      "mode": "contest",
      "match": "\\b(feint|distract|taunt|trick|fool|bluff|throw (?:sand|dirt|dust)|blind|confuse|mock|goad)",
      "skills": [
        "Deception",
        "Tactics",
        "Performance",
        "Sleight of Hand"
      ],
      "stat": "mind",
      "resist": [
        "mind"
      ],
      "melee": false,
      "situation": [
        {
          "kind": "stunned",
          "mod": 2
        }
      ]
    },
    {
      "id": "other",
      "label": "Something else (the LLM narrates the result)",
      "effect": "none",
      "mode": "check",
      "match": "",
      "skills": [],
      "stat": "agility",
      "resist": [],
      "melee": false,
      "situation": [
        {
          "kind": "stunned",
          "mod": 2
        }
      ]
    }
  ],
  "effects": {
    "damage": {
      "text": "the target takes damage"
    },
    "surrender": {
      "text": "the target surrenders"
    },
    "bind": {
      "text": "the target is tied up / restrained (out of the fight)"
    },
    "knockdown": {
      "text": "the target is knocked down (loses its next action)",
      "condition": {
        "name": "knocked down",
        "kind": "stun",
        "turns": 1
      }
    },
    "disarm": {
      "text": "the target drops its weapon"
    },
    "distract": {
      "text": "the target is distracted (-2 to defend for 1 turn)",
      "condition": {
        "name": "distracted",
        "kind": "debuff",
        "stat": "defense",
        "mod": -2,
        "turns": 1
      }
    },
    "kill": {
      "text": "the target is killed"
    },
    "none": {
      "text": "no automatic effect: the LLM narrates what happens"
    }
  },
  "targetHurt": [
    {
      "atLeast": 0.75,
      "mod": -3,
      "text": "is barely hurt"
    },
    {
      "atLeast": 0.5,
      "mod": -1,
      "text": "is lightly hurt"
    },
    {
      "atLeast": 0.25,
      "mod": 1,
      "text": "is badly hurt"
    },
    {
      "atLeast": 0,
      "mod": 3,
      "text": "is near death"
    }
  ],
  "improvised": {
    "intent": "improvised",
    "objects": "\\b(rock|stone|pebble|brick|bottle|mug|cup|tankard|plate|jar|pot|stick|branch|torch|club|chair|stool|plank|board|bench|table|barrel|crate|log|shard|glass|knife|candlestick|lantern|shovel|pitchfork|stake|rope|sand|dirt)\\b",
    "hitWords": "\\b(throw|hurl|toss|fling|swing|smash|hit|bash|strike|club|brain)",
    "throwWords": "\\b(throw|hurl|toss|fling|pelt|lob)",
    "sizes": {
      "small": {
        "label": "small (rock, bottle, mug)",
        "n": 1,
        "add": -2,
        "throwRange": 2,
        "penalty": -2,
        "match": "\\b(rock|stone|pebble|brick|bottle|mug|cup|tankard|plate|jar|pot|shard|glass|knife|dagger|coin)\\b"
      },
      "medium": {
        "label": "medium (stick, torch, chair leg)",
        "n": 1,
        "add": 0,
        "throwRange": 1,
        "penalty": -2,
        "match": "\\b(stick|branch|torch|club|chair leg|candlestick|lantern|poker|pipe)\\b"
      },
      "large": {
        "label": "large (chair, plank, stool)",
        "n": 1,
        "add": 2,
        "throwRange": 0.5,
        "penalty": -3,
        "match": "\\b(chair|stool|plank|board|shovel|pitchfork|door)\\b"
      },
      "heavy": {
        "label": "heavy (table, barrel, log)",
        "n": 2,
        "add": 0,
        "throwRange": 0.25,
        "penalty": -4,
        "match": "\\b(table|barrel|crate|log|anvil|bench|boulder)\\b"
      }
    },
    "sizeOrder": [
      "heavy",
      "large",
      "medium",
      "small"
    ],
    "defaultSize": "small",
    "types": {
      "sharp": "\\b(shard|glass|knife|dagger|blade|broken bottle)\\b",
      "piercing": "\\b(stake|pitchfork|spike|nail)\\b",
      "fire": "\\b(torch|fire|burning|lantern)\\b",
      "blunt": ""
    },
    "defaultType": "blunt",
    "strength": "strength",
    "bonus": "({ST} - 10) / 2",
    "bonusMin": -2,
    "bonusMax": 3,
    "maxDice": 3,
    "addMin": -4,
    "addMax": 4,
    "minRange": 2,
    "skills": {
      "thrown": [
        "Throwing",
        "Thrown"
      ],
      "swung": [
        "Improvised",
        "Brawling",
        "Unarmed",
        "Melee"
      ]
    },
    "stat": "agility",
    "longThrow": {
      "from": 10,
      "per": 5,
      "max": 4
    }
  },
  "supernatural": "\\b(spells?|magic\\w*|cast(?:s|ing)?|conjur\\w*|summon\\w*|teleport\\w*|portal|black[- ]?hole|wormhole|telekine\\w*|psychic\\w*|psionic\\w*|curses?|hex(?:es)?|enchant\\w*|fireball|lightning bolt|stop(?:s|ping)? time|time stop|disintegrat\\w*|resurrect\\w*|wish(?:es)?|levitat\\w*|mind control\\w*|transform(?:s|ing)? into|shapeshift\\w*|annihilat\\w*|vaporiz\\w*|obliterat\\w*)\\b",
  "immovable": "\\b(mountain|hill|cliff|house|building|castle|tower|wall|fortress|ship|boat|wagon|cart|carriage|tree|statue|monolith|boulder|planet|moon|sun|star|island|city|bridge|horse)s?\\b",
  "liftVerbs": "\\b(?:throw|throws|hurl|hurls|toss|tosses|fling|flings|lift|lifts|pick up|picks up|swing|swings|heave|heaves|grab|grabs|rip|rips|tear|tears)\\s+(?:up\\s+)?(?:a|an|the|that|this|some|my|his|her|its|their)?\\s*(?:\\w+\\s+){0,2}?"
};

// The "combat" key: how a greeting or the story LLM starts a fight. Pure (no DOM, no SillyTavern): testable in Node.
//
// It sits in a JSON block of the message, next to other extensions' keys (NPC Book's "characters", the Phone's "phone"):
//   ```json
//   {
//     "characters": [{"id": "tom"}, {"id": "goblin"}],
//     "combat": {
//       "scene": "Goblins leap from the bushes",
//       "ambush": "enemy",               ("enemy-hidden": a hidden ambush, the ambushers roll to start hidden)
//       "terrain": "outside",
//       "enemies": [{"id": "goblin", "count": 3, "at": 15}, "Goblin archer"],
//       "allies": ["tom"],
//       "countdowns": [{"in": 3, "text": "guards arrive", "summon": "Guard", "count": 2}, {"in": 5, "text": "the bridge falls", "end": true}]
//     }
//   }
//   ```
// Only "combat" is removed (with NPC Book's util.extractJsonKey); the braces and the code fence go when nothing is left in
// them, whichever extension runs last. `"combat": true` starts a fight with nothing preset.
// "combat" only names who fights: the characters themselves come from NPC Book ("characters") and, in a greeting, the
// Bestiary's own "enemies" key (src/bestiary/enemiesBlock.js), which is read first.

import { takeKey } from './lenientKey.js';

export const START_KEY = 'combat';

/** The fight-setup lanes a list key fills. */
const LISTS = {
    enemy: ['enemies', 'enemy', 'foes', 'hostiles'],
    ally: ['allies', 'ally', 'friends'],
    party: ['party', 'players'],
    neutral: ['out', 'neutral', 'bystanders', 'not_fighting'],
};
const AMBUSH = {
    enemy: ['enemy', 'enemies', 'foes', 'them', 'hostiles'],
    player: ['player', 'players', 'party', 'user', 'us', 'we', 'allies'],
};

const key = (k) => String(k).trim().toLowerCase().replace(/[\s-]+/g, '_');
const pick = (obj, names) => { for (const [k, v] of Object.entries(obj)) if (names.includes(key(k))) return v; return undefined; };
const int = (v, min, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null; };

/** One combatant entry: "id or name", or { id | name, count, at | pos | yards }. null when it names nobody. */
function entryOf(x) {
    if (typeof x === 'string') return x.trim() ? { ref: x.trim(), count: 1, pos: null } : null;
    if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
    const ref = String(x.id ?? x.name ?? '').trim();
    if (!ref) return null;
    return { ref, count: int(x.count ?? x.n, 1, 20) ?? 1, pos: int(pick(x, ['at', 'pos', 'yards', 'distance', 'range']), 0, 999) };
}

/** One countdown: { in | turns | rounds, text, end, summon, count }. null without a number of rounds. */
function countdownOf(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
    const turns = int(pick(x, ['in', 'turns', 'rounds']), 1, 99);
    if (!turns) return null;
    const who = typeof x.summon === 'string' ? x.summon.trim() : String(x.summon?.name ?? x.summon?.id ?? '').trim();
    return {
        text: String(x.text ?? x.what ?? '').trim(),
        turns,
        end: x.end === true,
        summon: !x.end && who ? { name: who, count: int(x.count ?? x.summon?.count, 1, 20) ?? 1 } : null,
    };
}

/**
 * The fight a "combat" value asks for: { scene, ambush: 'enemy'|'player'|'enemy-hidden'|'player-hidden'|'', terrain (a rules terrain's name, as written;
 * the setup matches it), sides: [{ side, ref, count, pos }], countdowns }.
 * null when the value is neither true nor an object.
 */
export function readStart(value) {
    if (value === true) return { scene: '', ambush: '', terrain: '', sides: [], countdowns: [] };
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const sides = [];
    for (const [side, names] of Object.entries(LISTS)) {
        const list = pick(value, names);
        for (const x of Array.isArray(list) ? list : list ? [list] : []) {
            const e = entryOf(x);
            if (e) sides.push({ side, ...e });
        }
    }
    const a0 = key(pick(value, ['ambush', 'first', 'surprise']) ?? '');
    // a hidden ambush: "ambush": "enemy-hidden" (or "hidden": true): the ambushers roll to start hidden
    const hidden = /(^|_)hidden($|_)/.test(a0) || pick(value, ['hidden']) === true;
    const a = a0.replace(/(^|_)hidden($|_)/, '');
    const side = Object.keys(AMBUSH).find(k => AMBUSH[k].includes(a)) || '';
    const cds = pick(value, ['countdowns', 'countdown', 'timers']);
    return {
        scene: String(value.scene ?? '').trim(),
        ambush: side && hidden ? `${side}-hidden` : side,
        terrain: String(pick(value, ['terrain', 'ground', 'place', 'location']) ?? '').trim(),
        sides,
        countdowns: (Array.isArray(cds) ? cds : cds ? [cds] : []).map(countdownOf).filter(Boolean),
    };
}

/**
 * Find the "combat" key in a message, read leniently (src/chat/lenientKey.js). `util` is NPC Book's util.
 * { found, start, cleaned, error }: `cleaned` is the text without the key (the text unchanged when it could not be read).
 */
export function extractStart(text, util) {
    const src = String(text ?? '');
    const ex = takeKey(src, START_KEY, util);
    if (!ex.found) return { found: false, start: null, cleaned: src, error: null };
    if (ex.value === undefined) return { found: true, start: null, cleaned: src, error: ex.error || 'could not be read' };
    const start = readStart(ex.value === 'true' || ex.value === 'yes' ? true : ex.value);
    if (!start) return { found: true, start: null, cleaned: src, error: '"combat" must be true or an object' };
    return { found: true, start, cleaned: ex.cleaned, error: null };
}

/** The instruction for the story LLM: write a "combat" block when a fight breaks out. */
export function startInstruction(user = 'the user', terrains = []) {
    const T = (Array.isArray(terrains) ? terrains : []).filter(Boolean);
    return `[Combat mode: fights are played out on a separate combat screen, not in this chat. When a fight breaks out in your reply (someone attacks or is attacked, an ambush springs, hostile creatures charge, or ${user} starts violence), stop at the moment the fighting begins and write this JSON block at the end of your reply (before any <npcs> block):
\`\`\`json
{"combat": {"enemies": [{"id": "goblin", "count": 2}], "allies": ["tom"], "ambush": "enemy"${T.length ? `, "terrain": "${T[T.length - 1]}"` : ''}, "countdowns": [{"in": 3, "text": "guards arrive", "summon": "Guard", "count": 2}]}}
\`\`\`
"enemies": who fights against ${user}, by id (or by name for a character new in this reply), with "count" for several of the same kind. "allies": characters who fight on ${user}'s side. "ambush": "enemy" when the enemies strike first by surprise, "player" when ${user}'s side does; leave it out otherwise.${T.length ? ` "terrain": where the fight is, one of ${T.map(x => `"${x}"`).join(', ')}.` : ''} "countdowns": only when the scene sets a time limit: "in" rounds, then "text" happens; add "end": true when the fight ends then, or "summon" and "count" when someone joins. Do not write the block for threats, standoffs or arguments that have not turned violent, nor while a fight is already running.]`;
}

// Is a tracker entry an enemy? The LLM decides: every NEW character gets "enemy": true or false.
// When the LLM leaves the flag out, a guess from its race / role / kind fills in (can be turned off).
// Pure (no DOM), testable in Node.

const YES = new Set(['true', 'yes', 'y', '1', 'enemy', 'hostile', 'monster', 'foe']);
const NO = new Set(['false', 'no', 'n', '0', 'npc', 'friendly', 'ally', 'neutral']);
const ENEMY_KIND = /\b(enemy|enemies|monster|monsters|foe|foes|hostile|creature|beast)\b/i;

/** Words in a race / role / kind that mark an enemy when the LLM forgot the flag. */
const ENEMY_WORDS = [
    // what they do
    'enemy', 'foe', 'hostile', 'attacker', 'assailant', 'raider', 'marauder', 'invader', 'bandit', 'brigand', 'highwayman',
    'thug', 'ruffian', 'cutthroat', 'assassin', 'cultist', 'minion', 'henchman', 'mercenary attacker', 'ambusher', 'predator',
    'monster', 'creature', 'beast', 'abomination', 'horror', 'fiend',
    // what they are
    'goblin', 'hobgoblin', 'bugbear', 'orc', 'ogre', 'troll', 'kobold', 'gnoll', 'skeleton', 'zombie', 'ghoul', 'wight',
    'wraith', 'specter', 'spectre', 'ghost', 'lich', 'vampire', 'werewolf', 'undead', 'demon', 'devil', 'imp', 'wolf',
    'dire wolf', 'warg', 'wyvern', 'drake', 'basilisk', 'harpy', 'giant spider', 'spider', 'slime', 'ooze', 'golem',
    'shadowfang', 'shadowfangs',
];
const ENEMY_RE = new RegExp(`\\b(?:${ENEMY_WORDS.map(w => w.replace(/\s+/g, '\\s+')).join('|')})s?\\b`, 'i');

/** The value of a trait / field, from entry.traits or the entry itself, by key (case-insensitive). */
function field(entry, key) {
    for (const src of [entry?.traits, entry]) {
        if (!src || typeof src !== 'object') continue;
        const hit = Object.entries(src).find(([k, v]) => k.toLowerCase() === key && v !== null && typeof v !== 'object');
        if (hit && String(hit[1]).trim()) return String(hit[1]);
    }
    return '';
}

/** true / false when the LLM said so, null when it did not. */
export function enemyFlag(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const v = entry.enemy ?? entry.is_enemy ?? entry.isEnemy ?? entry.hostile;
    if (typeof v === 'boolean') return v;
    if (v !== undefined && v !== null) {
        const s = String(v).trim().toLowerCase();
        if (YES.has(s)) return true;
        if (NO.has(s)) return false;
    }
    const kind = entry.kind ?? entry.type ?? entry.category;
    if (typeof kind === 'string' && ENEMY_KIND.test(kind)) return true;
    return null;
}

/** A guess for an entry without the flag: its race, role, occupation or kind names an enemy or a monster. */
export function looksLikeEnemy(entry) {
    const text = ['race', 'role', 'occupation', 'species', 'kind', 'type', 'faction'].map(k => field(entry, k)).join(' | ');
    return ENEMY_RE.test(text);
}

/** Should this new character go to the Bestiary? The LLM's flag wins; without one, the guess (when `guess` is on). */
export function isEnemyEntry(entry, { guess = true } = {}) {
    const f = enemyFlag(entry);
    if (f !== null) return f;
    return guess ? looksLikeEnemy(entry) : false;
}

/** Section added to NPC Book's tracking prompt (before its example) while the Bestiary is on. */
export const ENEMY_SECTION = `Enemies (required for every NEW character):
- Every entry with "new": true MUST include "enemy": true or "enemy": false.
- "enemy": true = an enemy or monster: a hostile creature or foe the story sets up as an opponent to fight (raiders, bandits, goblins, beasts, undead, cultists attacking [[USER]]…). They are kept in the Bestiary, not the NPC Book.
- "enemy": false = everyone else (friends, neutrals, merchants, guards doing their job, rivals you talk to).
- Enemies are written like any other character: their speaker block is <npc id="..."> with the id they were given, and later entries use that id.`;

/** Example entry for an enemy, added to NPC Book's example block. */
export const ENEMY_EXAMPLE = `{"id": "to_be_allocated_2", "name": "Goblin Raider", "new": true, "enemy": true, "traits": {"race": "goblin", "role": "raider"}, "posture": "Standing", "state": "Angry", "feelings": "Shiny things! Mine!", "description": "Snarling goblin with a rusty knife.", "details": "Small, green-skinned, yellow tusks, ragged tunic. Cowardly when hurt."}`;

/**
 * Put the enemy section and example into NPC Book's built tracking prompt.
 * The section goes right before "Example:" (else before the closing tag, else at the end);
 * the example goes after the first entry with "new": true in the example block, and Mara-style
 * non-enemy examples get "enemy": false so the model sees both.
 */
export function addEnemyRules(text, userName = 'the user') {
    let out = String(text ?? '');
    if (!out || out.includes('"enemy": true or "enemy": false')) return out;
    const section = ENEMY_SECTION.replaceAll('[[USER]]', userName || 'the user');
    const ex = out.search(/\n\s*Example:\s*\n/);
    if (ex >= 0) out = `${out.slice(0, ex)}\n\n${section}\n${out.slice(ex)}`;
    else {
        const close = out.search(/<\/npc_tracking_switch\s*>/);
        out = close >= 0 ? `${out.slice(0, close)}${section}\n${out.slice(close)}` : `${out}\n\n${section}`;
    }
    // Example block: mark the friendly new character "enemy": false, and add an enemy right after it.
    const exStart = out.search(/\n\s*Example:\s*\n/);
    if (exStart >= 0) {
        const head = out.slice(0, exStart), tail = out.slice(exStart);
        const m = tail.match(/\{"id":\s*"to_be_allocated"[^\n]*?"new":\s*true/);
        if (m) {
            const at = tail.indexOf(m[0]);
            const lineEnd = tail.indexOf('\n', at);
            let line = tail.slice(at, lineEnd < 0 ? undefined : lineEnd);
            line = line.replace(/"new":\s*true/, '"new": true, "enemy": false');
            // the entry ends at its last "}" on the line (anything after, e.g. a user example, stays after the enemy)
            const end = line.lastIndexOf('}}') >= 0 ? line.lastIndexOf('}}') + 2 : line.lastIndexOf('}') + 1;
            const rebuilt = `${line.slice(0, end)},\n  ${ENEMY_EXAMPLE}${line.slice(end)}`;
            out = head + tail.slice(0, at) + rebuilt + (lineEnd < 0 ? '' : tail.slice(lineEnd));
        }
    }
    return out;
}

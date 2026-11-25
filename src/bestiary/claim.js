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

const TEMP_ID = /^(to_be_allocated|generated)(_\d+)?$/i;
const title = (v) => String(v ?? '').replace(/[_-]+/g, ' ').trim().replace(/\s+/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase());

/**
 * A new enemy written without a "name" ({"id": "goblin", "new": true, "enemy": true, …}) skips NPC Book's
 * "is this someone you know?" picker, so a fresh card was made every time. Give it a name from its id
 * (or its race / role when the id is a placeholder), so the picker can offer the goblins you already have.
 * Returns the fixed entry, or undefined to keep it as it is.
 */
export function nameNewEnemy(entry, { guess = true } = {}) {
    if (!entry || typeof entry !== 'object' || String(entry.name ?? '').trim()) return undefined;
    const isNew = entry.new === true || String(entry.new).toLowerCase() === 'true';
    if (!isNew || !isEnemyEntry(entry, { guess })) return undefined;
    const id = String(entry.id ?? '').trim();
    const t = entry.traits && typeof entry.traits === 'object' ? entry.traits : {};
    const name = id && !TEMP_ID.test(id) ? title(id) : title(t.race || entry.race || t.role || entry.role || '');
    return name ? { ...entry, name } : undefined;
}

// ── matching a new enemy to the ones you have ────────────────────────────────────────────────
// Monsters are not people: "Goblin Scout", "Grunt the Goblin" and "Gob" are all goblins, "Bandit #23" and
// "Bandit Leader" are both bandits. A new enemy matches a card when any word of what it is (name, id, race,
// species, kind) shares its start with a word of the card's: "gob" ~ "goblin", "kob" ~ "kobold" / "kobbla".
const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'de', 'von', 'van', 'le', 'la']);
const MIN_PREFIX = 3;

function kindWords(x) {
    const t = x?.traits && typeof x.traits === 'object' ? x.traits : {};
    const parts = [x?.name, x?.id, t.race, t.species, t.kind, t.type, x?.race, x?.species];
    return [...new Set(parts.filter(v => typeof v === 'string').join(' ').toLowerCase()
        .normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .split(/[^a-z0-9]+/).filter(w => w.length >= 2 && !STOP.has(w) && !/^\d+$/.test(w)))];
}

/** How alike two words are by their shared start (0–1): "gob" / "goblin" = 0.5, "goblin" / "goblin" = 1. */
function wordMatch(a, b) {
    if (a === b) return 1;
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    if (n < Math.min(MIN_PREFIX, a.length, b.length)) return 0;
    return n / Math.max(a.length, b.length);
}

/** Score of a card against an entry: the best word pair (0–1). */
export function kindScore(entry, card) {
    const ew = kindWords(entry), cw = kindWords(card);
    let best = 0;
    for (const a of ew) for (const b of cw) best = Math.max(best, wordMatch(a, b));
    return best;
}

/** Candidates for NPC Book's pick dialog: [{ id, score, name, role }], best first, score >= min (20%). */
export function kindCandidates(entry, pool, { min = 0.2, limit = 5 } = {}) {
    const out = [];
    for (const t of Object.values(pool || {})) {
        if (!t?.id || t.dead) continue; // a dead one is not coming back
        const score = kindScore(entry, t);
        if (score >= min) out.push({ id: t.id, score, name: score, role: 0 });
    }
    out.sort((a, b) => b.score - a.score || String(pool[a.id]?.name ?? '').localeCompare(String(pool[b.id]?.name ?? '')));
    return out.slice(0, limit);
}

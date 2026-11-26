// Moves data saved by earlier versions under the old keys to the current ones:
//   settings / chat metadata 'gurps_combat' → MODULE, 'gurps_combat_dead' → `${MODULE}_dead`, message extra the same;
//   the character sheet's old id 'gurps' (Roll Dice source id, NPC Book extension id) → SHEET_ID in remembered sides,
//   Bestiary cards and saved fights. Data already under a new key is never overwritten.
import { MODULE, LEGACY_MODULE, SHEET_ID, LEGACY_SHEET_ID } from './constants.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const OLD_PREFIX = `${LEGACY_SHEET_ID}:`;
const newKey = (k) => (typeof k === 'string' && k.startsWith(OLD_PREFIX) ? `${SHEET_ID}:${k.slice(OLD_PREFIX.length)}` : k);

function moveKey(obj, from, to) {
    if (!isObj(obj) || !(from in obj)) return false;
    if (obj[to] === undefined) obj[to] = obj[from];
    delete obj[from];
    return true;
}

/** Roll Dice character keys / source ids of the sheet inside one saved combatant or setup row. */
function fixChar(x) {
    if (!isObj(x)) return false;
    let moved = false;
    for (const k of ['key', 'rdKey', 'sheetKey']) { const v = newKey(x[k]); if (v !== x[k]) { x[k] = v; moved = true; } }
    if (x.sourceId === LEGACY_SHEET_ID) { x.sourceId = SHEET_ID; moved = true; }
    return moved;
}

/** This extension's settings (inside SillyTavern's extensionSettings). True when something moved. */
export function migrateSettings(es) {
    if (!isObj(es)) return false;
    let moved = moveKey(es, LEGACY_MODULE, MODULE);
    const s = es[MODULE];
    if (!isObj(s)) return moved;
    if (isObj(s.sideMemory)) {
        for (const k of Object.keys(s.sideMemory)) {
            const nk = newKey(k);
            if (nk !== k) { if (s.sideMemory[nk] === undefined) s.sideMemory[nk] = s.sideMemory[k]; delete s.sideMemory[k]; moved = true; }
        }
    }
    if (isObj(s.bestiary)) for (const card of Object.values(s.bestiary)) if (moveKey(card?.ext, LEGACY_SHEET_ID, SHEET_ID)) moved = true;
    return moved;
}

/** A chat's metadata: the saved fight and the deaths waiting for the summary. True when something moved. */
export function migrateChatMeta(meta) {
    if (!isObj(meta)) return false;
    let moved = moveKey(meta, LEGACY_MODULE, MODULE);
    if (moveKey(meta, `${LEGACY_MODULE}_dead`, `${MODULE}_dead`)) moved = true;
    const st = meta[MODULE];
    if (isObj(st)) for (const c of Array.isArray(st.combatants) ? st.combatants : []) if (fixChar(c)) moved = true;
    return moved;
}

/** A chat message's `extra`: the deaths stored on a combat summary. */
export const messageData = (msg) => msg?.extra?.[MODULE] ?? msg?.extra?.[LEGACY_MODULE];

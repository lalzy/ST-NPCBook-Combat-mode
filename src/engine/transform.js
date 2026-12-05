/**
 * Transformations: a rules condition with `race` (Core: Bear form, Crow form, Shade form) makes whoever has it that race
 * while it lasts. The character sheet gives the character as it is in that race's form (hooks.form: its own attributes
 * and skills, the race's traits, skills and natural attacks; none of its own traits, abilities or items), and the
 * combatant's body becomes that one. Who it is stays: its place, side, posture, wounds and every condition on it (a
 * spell cast on it before keeps going, its turns not renewed).
 * Health and the first resource (Fatigue) carry over as a share of the max: 5/10 HP becomes 10/20 in a 20 HP bear;
 * back at 5/20 (25%) it is 2/10 again (rounded down, at least 1 when the form ends; a form that goes down goes back
 * as it is, with no minimum).
 * Rules without `race` on any condition never transform anyone (GURPS, D&D: their shapechanges are other conditions).
 */
import { hooks } from './hooks.js';
import { buildCombatant } from './combatants.js';
import { log } from './state.js';
import { conditions } from './effects.js';
import { fatigueCheck } from './resolve.js';
import { fpText } from './lookup.js';

/** What makes up a combatant's body (from its sheet): swapped for the form's, and back. */
const BODY = ['maxHp', 'hpName', 'missingStat', 'move', 'speed', 'dr', 'maxFp', 'fpName', 'pools', 'extraTurns', 'actionsTimes',
    'macros', 'homebrew', 'ac', 'attrs', 'stats', 'statNames', 'weapons', 'defenses', 'skills', 'powers', 'armor', 'autoConditions',
    'itemHands', 'itemNames', 'handLabels', 'stowed', 'held', 'inHand', 'startHand'];

const lc = (s) => String(s ?? '').trim().toLowerCase();

/** The newest condition with a race `c` has (what it should be now), or null (its own race). */
const formNow = (c) => conditions(c).filter(x => x.race).at(-1) || null;
const raceNow = (c) => formNow(c)?.race || '';

/** `value` of `max` as the same share of `newMax`, rounded down; `min` when given. */
function share(value, max, newMax, min = null) {
    const v = Math.floor((Number(max) > 0 ? Number(value) / Number(max) : 1) * Number(newMax));
    return min === null ? v : Math.max(min, v);
}

function swapBody(c, body) {
    for (const k of BODY) { if (body[k] === undefined) delete c[k]; else c[k] = body[k]; }
}

/**
 * Make `c` race `race`. False when the sheet can't give that form (no sheet, no such race). The condition's keepOwn: it
 * keeps its own traits, abilities and items (only the race changes); refresh: full Health and Fatigue, wounds gone
 * (keepWounds: they stay).
 */
function become(st, c, race, { keepOwn = false, refresh = false, keepWounds = false } = {}) {
    const ch = hooks.form?.(c, race, { keepOwn }) || null;
    if (!ch) return false;
    const f = buildCombatant(ch, { id: c.id, side: c.side, controller: c.controller, role: c.role, pos: c.pos }, st.rules, st.pack);
    const own = c.shape?.own || Object.fromEntries(BODY.map(k => [k, c[k]]));
    const hp = share(c.hp, c.maxHp, f.maxHp, c.hp > 0 ? 1 : null);
    const fp = share(c.fp, c.maxFp, f.maxFp, c.fp > 0 ? 1 : null);
    swapBody(c, Object.fromEntries(BODY.map(k => [k, f[k]])));
    c.hp = hp; c.fp = fp;
    if (refresh) {
        c.hp = c.maxHp; c.fp = c.maxFp;
        // its wounds are gone (a limb it never had stays missing), unless the form keeps them
        if (!keepWounds) c.wounds = Object.fromEntries(Object.entries(c.wounds || {}).filter(([, w]) => w?.missing));
        // down or dead, it rises from it (a war god incarnate born of its own death)
        if (['down', 'dead'].includes(c.status)) { c.status = 'ok'; delete c.corpse; log(st, `${c.id} rises again`); }
    }
    c.shape = { race, own };
    log(st, `${c.id} becomes a ${race}: HP ${c.hp}/${c.maxHp}${c.maxFp ? `, ${fpText(st.rules, c)}` : ''}${refresh ? ', fully refreshed' : ''} (${keepOwn ? 'it keeps its own traits, abilities and items' : 'its own traits, abilities and items are gone until it changes back'})`);
    fatigueCheck(st, c);
    return true;
}

/** `c` back in its own body. `beaten`: the form went down (no minimum of 1). */
function revert(st, c, beaten = false) {
    const F = c.shape;
    if (!F) return;
    const min = beaten ? null : 1;
    const hp = share(c.hp, c.maxHp, F.own.maxHp, min);
    const fp = share(c.fp, c.maxFp, F.own.maxFp, F.own.maxFp > 0 ? min : null);
    swapBody(c, F.own);
    delete c.shape;
    c.hp = hp; c.fp = fp;
    log(st, `${c.id} is itself again: HP ${c.hp}/${c.maxHp}${c.maxFp ? `, ${fpText(st.rules, c)}` : ''}`);
    fatigueCheck(st, c);
}

/**
 * Keep `c`'s body in step with its conditions: the race of the newest one with a race, else its own. A form that has
 * gone down (HP 0 or less) ends: its conditions with a race end and it goes back as it is. A form the sheet can't
 * give: the condition ends at once.
 */
export function syncRaceForm(st, c) {
    if (!c) return;
    // a transformation for good (irreversible): a beaten form stays what it is
    if (c.shape && !(c.hp > 0) && !conditions(c).some(x => x.race && x.irreversible)) {
        const gone = conditions(c).filter(x => x.race);
        c.conditions = conditions(c).filter(x => !x.race);
        if (gone.length) log(st, `${c.id} is no longer ${[...new Set(gone.map(x => x.name))].join(', ')} (the form is beaten)`);
        revert(st, c, true);
        return;
    }
    const want = raceNow(c);
    const now = c.shape?.race || '';
    if (lc(want) === lc(now)) return;
    if (now) revert(st, c);
    const F = formNow(c);
    if (want && !become(st, c, want, { keepOwn: !!F?.keepOwn, refresh: !!F?.refresh, keepWounds: !!F?.keepWounds })) {
        c.conditions = conditions(c).filter(x => lc(x.race) !== lc(want));
        log(st, `${c.id} can't become a ${want} (no character sheet with that race) · nothing happens`);
        syncRaceForm(st, c);
    }
}

/** Cancel transformation (the rules' revert action): every condition with a race on `c` ends. False when it has none. */
/** The race `c` has become for good (an irreversible transformation), or ''. */
export const lastingRace = (c) => conditions(c).filter(x => x.race && x.irreversible).at(-1)?.race || '';

export function cancelForm(st, c) {
    // a transformation for good (irreversible) can't be cancelled
    const gone = conditions(c).filter(x => x.race && !x.irreversible);
    if (!gone.length) return false;
    c.conditions = conditions(c).filter(x => !x.race || x.irreversible);
    log(st, `${c.id} cancels ${[...new Set(gone.map(x => x.name))].join(', ')}`);
    syncRaceForm(st, c);
    return true;
}

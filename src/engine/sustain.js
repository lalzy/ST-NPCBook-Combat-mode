/**
 * Sustained effects: what a user keeps up (an ability's attack field `sustain`, a summon's `sustain`) lasts only while
 * that user is still there. A summoned or placed creature (sustainedBy) vanishes, a zone (sustainedBy) is gone and a
 * condition (sustainedBy) ends once its user is dead, or, with rules.sustain.ends 'down', out of the fight at all
 * (down, dead, fled). A lasting effect without sustain (a burning field, a blizzard) runs its time whoever falls.
 */
import { log, byId } from './state.js';

/** Is the one that keeps it up gone (rules.sustain.ends)? */
function gone(st, id) {
    const c = byId(st, id);
    if (!c) return true;
    return (st.rules?.sustain?.ends === 'down') ? c.status !== 'ok' : c.status === 'dead';
}

/** End everything whose sustainer is gone. Run after every action and before the round's ticks. */
export function endSustained(st) {
    for (const c of st.combatants || []) {
        if (c.sustainedBy && ['ok', 'down'].includes(c.status) && gone(st, c.sustainedBy)) {
            c.status = 'fled'; c.desummoned = true;
            log(st, `${c.id} vanishes: ${c.sustainedBy} no longer keeps it up (sustained)`);
        }
        const conds = Array.isArray(c.conditions) ? c.conditions : [];
        const ended = conds.filter(x => x.sustainedBy && gone(st, x.sustainedBy));
        if (ended.length) {
            c.conditions = conds.filter(x => !ended.includes(x));
            log(st, `${c.id}: ${ended.map(x => x.name).join(', ')} end${ended.length === 1 ? 's' : ''} (no longer kept up)`);
        }
    }
    const zones = st.zones || [];
    const lost = zones.filter(z => z.sustainedBy && gone(st, z.sustainedBy));
    if (lost.length) {
        for (const z of lost) log(st, `${z.name}: the zone is gone (${z.sustainedBy} no longer keeps it up)`);
        st.zones = zones.filter(z => !lost.includes(z));
    }
}

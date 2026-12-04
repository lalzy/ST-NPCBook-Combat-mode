// NPC Book Relationships (optional): when it is installed and its disposition mode is on, it answers consent questions
// (an ability that needs its target to agree: attack field consent). The rules set how warm the target must feel
// toward the one asking (rules.consent.disposition: more than that agrees, that or less refuses). Without the
// extension, its disposition mode, a relationship between the two, or the rules' number, it says nothing and the
// question goes on to whoever controls the target (engine/resolve.js consents).
import { on } from '../engine/hooks.js';

export function initRelationships() {
    on('consent', (st, a, t) => {
        const R = window.NPCBookRelationships;
        const min = st?.rules?.consent?.disposition;
        if (!R?.dispositionOn?.() || min === null || min === undefined) return null;
        const d = R.disposition(t?.npcId, a?.npcId || '');
        if (d === null || d === undefined) return null;
        return { yes: Number(d) > min, why: `disposition ${d} toward ${a.id}, needs more than ${min}` };
    });
}

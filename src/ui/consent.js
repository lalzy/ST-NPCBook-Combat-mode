// Consent: an ability that needs its target to agree (attack field consent: Discarding the body). When the target is a
// character the combat LLM plays, the screen asks the LLM to answer for it (engine/choices.js askConsent): one short
// isolated call, yes or no. The engine has already tried the target's reaction table and other extensions first.
import { byId } from '../engine/state.js';

export const CONSENT_SYSTEM_PROMPT = 'You decide, in character, whether a character agrees to what is asked of it in a fight. Most characters refuse anything that costs them dearly (a limb, their life, their freedom) unless they are fanatically loyal, desperate, or bound to the one asking. Reply with one word: YES or NO.';

/** The request for a waiting consent question (st.pending of type 'consent'). */
export function consentPrompt(st, p) {
    const t = byId(st, p.owner), a = byId(st, p.by);
    const who = (c, id) => (c ? `${c.name || c.id}${c.name && c.name !== c.id ? ` (${c.id})` : ''}` : id);
    const L = [
        `[Scene] ${st.scene || st.title || ''}`,
        `[Asked] ${who(a, p.by)} asks ${who(t, p.owner)} to agree to ${p.ability}${p.does ? `: ${p.does}` : ''}.`,
        t ? `[${who(t, p.owner)}] side ${t.side} · HP ${t.hp}/${t.maxHp}${t.description ? ` · ${String(t.description).slice(0, 400)}` : ''}` : '',
        a ? `[${who(a, p.by)}] side ${a.side}${a.side === t?.side ? ' (an ally)' : ' (an enemy)'}` : '',
        'Does it agree? Answer YES or NO.',
    ];
    return L.filter(Boolean).join('\n');
}

/** YES / NO in the reply (anything else: no). */
export const parseConsent = (text) => /^\W*(yes|y|agree|agrees|i agree)\b/i.test(String(text ?? '').trim());

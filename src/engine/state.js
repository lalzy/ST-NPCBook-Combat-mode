/** Combat state: plain JSON so it can live in chat metadata and be snapshotted for undo. */
import { evalFormula, formulaVars } from '../core/formula.js';
import { setupInitiative, sideStart } from './initiative.js';
import { applySituations } from './abilityRules.js';
import { fatigueCheck } from './resolve.js';
import { defaultPosture, postureText } from './posture.js';
import { noteLiveConditions } from './effects.js';
import { startCountdown } from './scenario.js';
import { space } from './space.js';

/**
 * A new fight. reactions: the LLM's combatants' reactions ([{ actor, trigger, value, action, arg, target, fired }],
 * src/reactions). first: who starts when turns go by side. ambush: 'player' | 'enemy' | '' — with a turn order
 * (rules.initiative), the ambushing side gets one turn before the order starts; by side, it simply goes first.
 */
export function createCombat({ title, scene, combatants, rules, first, ambush = '', countdowns = [], pack = null, situations = null, reactions = [] }) {
    const amb = ambush === 'player' || ambush === 'enemy' ? ambush : '';
    const st = {
        v: 1,
        title: title || 'Combat',
        scene: scene || '',
        round: 1,
        phase: 'thinking',          // thinking | review | player | running | enemyDone | over
        next: (amb || first) === 'enemy' ? 'enemy' : 'player',
        turnNo: 0,                  // counts turns (low-HP rolls made when acting: once a turn)
        turnIds: null,              // with a turn order: who acts this turn (null = everyone on the acting side)
        init: null,                 // with a turn order: { order, script, pos, ambush }
        combatants,
        countdowns: [],             // [{ id, text, left, effect }] (scenario.js): something happens after N rounds
        zones: [],                  // [{ name, by, center, radius, left, damage, conditions }] (area.js): lasting hazards on the ground
        endedBy: '',                // why the fight ended early (a countdown, a trigger), for the LLM to narrate
        transcript: [],             // [{ who: 'narrator'|'engine'|'plan'|'note', text }]
        turnLog: ['Combat begins.'],
        lastResults: [],            // engine lines from the previous turn, sent to the LLM
        queue: [],
        pending: null,              // { type: 'defend', attacker, target, weapon }
        reactions,                  // the LLM's combatants' reactions for the whole fight (their reaction tables)
        review: null,               // parsed LLM reply awaiting the user's check
        rules,
        pack,                       // the game system pack this fight plays by (Roll Dice); null = an old fight (see packOf)
        history: [],
        // fight-wide situations that are on (rules.situations names); null = the rules' own "on" flags
        situations: Array.isArray(situations) ? situations : (rules?.situations || []).filter(x => x.on).map(x => x.name),
    };
    // the active space puts everyone where it wants them (a grid: on squares); the line keeps the setup's yards
    for (const c of combatants) space().place?.(st, c, null);
    setupInitiative(st, amb);
    if (!amb) { const s = sideStart(st, first); if (s) st.next = s; }
    applySituations(st);
    for (const c of combatants) fatigueCheck(st, c);
    // rules.postures: who starts in another posture than the default (lying down, sitting…)
    const dflt = defaultPosture(rules);
    for (const c of combatants) if (c.posture && c.posture.name !== dflt?.name) st.turnLog.push(`${c.id} starts ${postureText(c)}`);
    noteLiveConditions(st, true);
    // countdowns: the rules' own, then the fight's (the LLM's [countdown …] line at setup, or yours)
    for (const x of [...(rules?.countdowns || []), ...(Array.isArray(countdowns) ? countdowns : [])]) startCountdown(st, x);
    return st;
}

export const byId = (st, id) => st.combatants.find(c => c.id === id);
import { emit } from './hooks.js';

export const log = (st, line) => {
    st.turnLog.push(line);
    emit('line', st, line);
};
export const active = (c) => c && c.status === 'ok';
/** Out of the fight but still alive and in reach of a finishing blow. */
export const helpless = (c) => !!c && ['down', 'bound', 'surrendered'].includes(c.status);
/** HP at or below which a combatant is down (the rules' downAtHp formula; 0 if it can't be worked out). */
export function downThreshold(rules, c) {
    const v = evalFormula(rules?.downAtHp ?? '0', formulaVars(c));
    return v === null ? 0 : Math.round(v);
}

/** HP at or below which a combatant dies (the rules' deathAtHp formula; null = no death by HP). */
export function deathThreshold(rules, c) {
    let src = rules?.deathAtHp;
    if (src === undefined) src = '-{HPMAX}';
    const v = evalFormula(src, formulaVars(c));
    return v === null ? null : Math.round(v);
}

export const sideOut = (st, side) => !st.combatants.some(c => c.side === side && active(c));

/** Save the current state for undo (keeps the last 25). */
export function snapshot(st) {
    const { history, ...rest } = st;
    st.history = [...(history || []).slice(-24), JSON.stringify(rest)];
}

export function undo(st) {
    const h = st.history || [];
    if (!h.length) return st;
    const prev = JSON.parse(h[h.length - 1]);
    prev.history = h.slice(0, -1);
    return prev;
}

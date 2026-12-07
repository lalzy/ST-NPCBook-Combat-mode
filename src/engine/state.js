/** Combat state: plain JSON so it can live in chat metadata and be snapshotted for undo. */
import { evalFormula, formulaVars } from '../core/formula.js';
import { setupInitiative, sideStart } from './initiative.js';
import { applySituations } from './abilityRules.js';
import { fatigueCheck } from './resolve.js';
import { defaultPosture, postureText } from './posture.js';
import { noteLiveConditions, attrRoll, attrName, putCondition } from './effects.js';
import { check, describeRoll, packOf } from './system.js';
import { startCountdown } from './scenario.js';
import { space } from './space.js';
import { bindFight } from './vars.js';

/**
 * A new fight. reactions: the LLM's combatants' reactions ([{ actor, trigger, value, action, arg, target, fired }],
 * src/reactions). first: who starts when turns go by side. ambush: 'player' | 'enemy' | '' — with a turn order
 * (rules.initiative), the ambushing side gets one turn before the order starts; by side, it simply goes first.
 * 'player-hidden' / 'enemy-hidden': a hidden ambush, the same, and each ambusher rolls rules.ambushHidden (Core:
 * Stealth) to start with its condition (Hidden).
 */
export function createCombat({ title, scene, combatants, rules, first, ambush = '', countdowns = [], pack = null, situations = null, reactions = [], terrain = '' }) {
    const [ambSide, ambMode] = String(ambush || '').split('-');
    let amb = ambSide === 'player' || ambSide === 'enemy' ? ambSide : '';
    const hasKeikaku = combatants.some(c => c.side === 'player' && c.homebrew?.keikaku);
    const hasAwesomeEnemy = combatants.some(c => c.side === 'enemy' && (c.homebrew?.list || []).some(e => e.name === 'awesome-beast'));
    let keikakuState = null;
    const keikakuLogs = [];
    if (hasKeikaku) {
        if (hasAwesomeEnemy) {
            amb = 'player';
            keikakuLogs.push('Keikaku (Tactician): Awesome Beast detected — party is guaranteed Ambush!');
        } else {
            keikakuState = { active: true, dictated: false };
            keikakuLogs.push('Keikaku (Tactician): you may dictate where non-Awesome Beast enemies start the battle!');
        }
    }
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
        turnLog: ['Combat begins.', ...keikakuLogs],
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
        // rules.terrains: the ground it is fought on (inside / outside…), picked in the setup or by the story LLM
        terrain: terrainOf(rules, terrain),
        ...(keikakuState ? { keikaku: keikakuState } : {}),
    };
    bindFight(st);
    // the active space puts everyone where it wants them (a grid: on squares); the line keeps the setup's yards
    for (const c of combatants) space().place?.(st, c, null);
    setupInitiative(st, amb);
    if (amb && ambMode === 'hidden') hideAmbushers(st, amb);
    if (!amb) { const s = sideStart(st, first); if (s) st.next = s; }
    // turns by side: the side that starts each round (a round is over once the other side has had its turn)
    st.firstSide = st.next;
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

/** Keikaku (Tactician): dictate the starting position of a non-Awesome Beast enemy at battle start (round 1). */
export function keikakuPlace(st, targetId, pos) {
    if (!st?.keikaku?.active || st.round > 1) return false;
    const t = st.combatants.find(c => c.id === targetId && c.side === 'enemy');
    if (!t) return false;
    if ((t.homebrew?.list || []).some(e => e.name === 'awesome-beast')) return false;
    const n = Number(pos);
    if (!Number.isFinite(n)) return false;
    t.pos = n;
    st.keikaku.dictated = true;
    log(st, `Keikaku: ${t.id} is positioned at ${n} yd`);
    return true;
}

/** The terrain a fight is on: `name` when the rules' terrains list it (matched case-insensitively), else their default ('' without terrains). */
export function terrainOf(rules, name) {
    const list = Array.isArray(rules?.terrains?.list) ? rules.terrains.list : [];
    if (!list.length) return '';
    const n = String(name || '').trim().toLowerCase();
    const hit = list.find(x => x.name.toLowerCase() === n || (x.words || []).some(w => w.toLowerCase() === n));
    return (hit || list.find(x => x.name.toLowerCase() === String(rules.terrains.default || '').toLowerCase()) || list[0]).name;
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

/** Is `side` out of the fight: nobody of it still fighting (turned ones, a charmed animal, don't hold a side up alone). */
// (a wall doesn't keep its side in the fight: effect `wall`)
export const sideOut = (st, side) => !st.combatants.some(c => c.side === side && active(c) && !c.homeSide && !c.homebrew?.wall);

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

/** A hidden ambush: each ambusher of `side` rolls rules.ambushHidden's roll; made, it starts with its condition (Hidden). */
function hideAmbushers(st, side) {
    const H = st.rules?.ambushHidden;
    if (!H) { st.turnLog.push('Hidden ambush: these rules have no ambushHidden roll · a plain ambush'); return; }
    for (const c of st.combatants.filter(x => x.side === side && !x.homebrew?.noAmbush)) {
        const r = check(st, attrRoll(st, c, H.roll.stat) + (H.roll.mod || 0));
        const name = attrName(c, H.roll.stat, packOf(st));
        if (!r.success) { st.turnLog.push(`${c.id} tries to stay hidden: ${name} ${describeRoll(r)} → seen`); continue; }
        st.turnLog.push(`${c.id} tries to stay hidden: ${name} ${describeRoll(r)} → ${H.condition}`);
        putCondition(st, null, c, H.condition, { quiet: true });
    }
}

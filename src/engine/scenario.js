/**
 * What happens to the fight as a whole: countdowns (something happens after N rounds: reinforcements, a hostage is
 * shot, the roof caves in), ending the fight, and combatants joining after the setup (summons, reinforcements, you
 * adding one by hand).
 *
 * st.countdowns = [{ id, text, left, effect }]: `left` rounds to go (it goes down at the end of each round), then
 * `effect` happens (a trigger effect, see triggers.js: endFight, summon, condition, text…) and the 'countdown' stage
 * runs. Countdowns come from the rules (rules.countdowns, every fight), the fight setup (the story's "combat" block,
 * or yours), the combat LLM's [countdown …] lines and trigger effects (`countdown`).
 */
import { log, byId } from './state.js';
import { runTriggers } from './triggers.js';
import { hooks, emit } from './hooks.js';
import { space } from './space.js';
import { evalFormula, formulaVars } from '../core/formula.js';
import { buildCombatant, slug } from './combatants.js';
import { putCondition } from './effects.js';
import { reactionsFor } from '../reactions/table.js';

let nextId = 1;
const cid = (st) => { const used = new Set((st.countdowns || []).map(x => x.id)); while (used.has(`cd${nextId}`)) nextId++; return `cd${nextId++}`; };

/** A countdown in the shape the engine keeps; null when it has no turns. */
export function countdownOf(x) {
    const raw = x?.turns ?? x?.left;
    const left = Math.floor(Number.isFinite(Number(raw)) ? Number(raw) : (evalFormula(String(raw ?? ''), {}) ?? 0)); // a number, or a formula (a macro param)
    if (!(left > 0)) return null;
    const E = x.effect && typeof x.effect === 'object' ? x.effect : {};
    const effect = { ...E };
    // shorthand: what: 'end' | 'event' | 'summon'
    if (x.what === 'end' || x.end === true) effect.endFight = effect.endFight || String(x.text || 'Time is up');
    if (x.summon && !effect.summon) effect.summon = typeof x.summon === 'string' ? { name: x.summon, count: 1 } : x.summon;
    return { text: String(x.text || x.name || 'Countdown').trim(), left, effect };
}

/** Start a countdown (by a trigger effect, the setup or the rules). */
export function startCountdown(st, x, by = null) {
    const c = countdownOf(x);
    if (!c) return null;
    c.id = cid(st);
    if (by) c.by = by.id; // who started it: a summon joins that one's side
    st.countdowns = [...(st.countdowns || []), c];
    log(st, `Countdown: ${c.text} in ${c.left} round${c.left === 1 ? '' : 's'}${by ? ` (${by.id})` : ''}`);
    return c;
}

/** The end of a round: every countdown goes down by one; at 0 its effect happens. */
export function tickCountdowns(st) {
    const list = st.countdowns || [];
    if (!list.length) return;
    const due = [];
    for (const c of list) { c.left -= 1; if (c.left <= 0) due.push(c); }
    st.countdowns = list.filter(c => c.left > 0);
    for (const c of due) {
        if (st.phase === 'over') break;
        log(st, `Countdown over: ${c.text}`);
        countdownEffect(st, c);
        runTriggers(st, 'countdown', { subject: null, vars: {}, name: c.text });
    }
}

function countdownEffect(st, c) {
    const E = c.effect || {};
    if (E.text) log(st, String(E.text));
    if (E.summon) summon(st, E.summon, c.by ? byId(st, c.by) || null : null);
    for (const name of Array.isArray(E.condition) ? E.condition : E.condition ? [E.condition] : []) {
        const who = E.conditionOn === 'enemy' ? st.combatants.filter(x => x.side === 'enemy') : E.conditionOn === 'player' ? st.combatants.filter(x => x.side === 'player') : st.combatants;
        for (const t of who.filter(x => x.status === 'ok')) putCondition(st, null, t, name);
    }
    if (E.endFight) endFight(st, typeof E.endFight === 'string' ? E.endFight : c.text);
}

/** The fight ends now (a countdown, a trigger): the LLM narrates what happened. */
export function endFight(st, why) {
    if (st.phase === 'over') return;
    st.phase = 'over';
    st.queue = [];
    st.pending = null;
    st.endedBy = String(why || 'the fight ends');
    log(st, `Combat over: ${st.endedBy}`);
    emit('over', st);
}

/** Countdowns as text, for the LLM and the screen: "the hostage is shot in 3 rounds (ends the fight)". */
export function countdownTexts(st) {
    return (st.countdowns || []).map(c => `${c.text} in ${c.left} round${c.left === 1 ? '' : 's'}${c.effect?.endFight ? ' (the fight ends then)' : c.effect?.summon ? ` (${c.effect.summon.count || 1} × ${c.effect.summon.name} join)` : ''}`);
}

/**
 * Add a combatant after the setup: `ch` is a Roll Dice character (a Bestiary card, a scene NPC). opts: { side,
 * controller, role, pos, count, by (the summoner: its side, controller and place), turns (rounds it stays; 0 = to the end) }.
 * Returns the new combatants.
 */
export function addCombatant(st, ch, opts = {}) {
    const by = opts.by || null;
    const side = opts.side || by?.side || 'enemy';
    const controller = opts.controller || by?.controller || (side === 'enemy' ? 'llm' : 'user');
    const n = Math.max(1, Math.min(20, Math.floor(Number(opts.count) || 1)));
    const out = [];
    const base = slug(ch.name || 'combatant');
    for (let i = 0; i < n; i++) {
        let k = 1, id = base;
        while (byId(st, id)) id = `${base}#${++k}`;
        const c = buildCombatant(ch, { name: ch.name, id, side, controller, role: opts.role || (side === 'enemy' ? 'enemy' : 'ally'), pos: Number(opts.pos ?? by?.pos ?? (side === 'enemy' ? 10 : 0)) || 0 }, st.rules, st.pack);
        c.id = id;
        // the summon's own turns, unless its sheet's temporary effect is shorter
        if (Number(opts.turns) > 0 && !(c.leavesIn > 0 && c.leavesIn <= Number(opts.turns))) c.leavesIn = Math.floor(Number(opts.turns));
        if (by) c.summonedBy = by.id;
        st.combatants.push(c);
        space().place?.(st, c, by);
        // an LLM combatant brings its reaction table (its card's, through the UI's hook)
        if (c.controller === 'llm' && hooks.reactions) st.reactions.push(...reactionsFor(hooks.reactions(c), c.id));
        // a turn order: it acts after the one who brought it in (or at the end)
        const I = st.init;
        if (I) {
            const at = by ? I.order.indexOf(by.id) : -1;
            I.order.splice(at >= 0 ? at + 1 : I.order.length, 0, id);
            const sat = by ? I.script.indexOf(by.id) : -1;
            I.script.splice(sat >= 0 ? sat + 1 : I.script.length, 0, id);
        }
        out.push(c);
    }
    log(st, `${out.map(c => c.id).join(', ')} join${out.length === 1 ? 's' : ''} the fight${by ? ` (brought by ${by.id})` : ''} on the ${side === 'enemy' ? 'enemy' : 'player'} side`);
    return out;
}

/**
 * A summon (trigger / countdown effect, macro attack field): { name, count, turns, side: 'own' | 'enemy' }. The
 * character comes from hooks.summon(name) (the Bestiary / scene, set by the UI). Count and turns are formulas.
 */
export function summon(st, S, by) {
    const name = String(S?.name || '').trim();
    if (!name) return [];
    const ch = hooks.summon?.(name) || null;
    if (!ch) { log(st, `${name}: no such character to bring in (add it to the Bestiary) · nothing happens`); return []; }
    const vars = by ? formulaVars(by) : {};
    const count = Math.max(1, Math.floor(evalFormula(String(S.count ?? '1'), vars) ?? 1));
    const turns = Math.max(0, Math.floor(evalFormula(String(S.turns ?? '0'), vars) ?? 0));
    const side = S.side === 'enemy' ? (by?.side === 'enemy' ? 'player' : 'enemy') : S.side === 'player' || S.side === 'enemy-side' ? (S.side === 'player' ? 'player' : 'enemy') : by?.side || 'enemy';
    return addCombatant(st, ch, { by, side, count, turns, controller: by && side === by.side ? by.controller : (side === 'enemy' ? 'llm' : 'user') });
}

/** The end of a round: summoned / temporary combatants whose time is up vanish (or die: the temporary effect's 'die'). */
export function tickSummons(st) {
    for (const c of st.combatants) {
        if (!(c.leavesIn > 0) || c.status !== 'ok' && c.status !== 'down') continue;
        c.leavesIn -= 1;
        if (c.leavesIn > 0) continue;
        if (c.leaveAs === 'die') { c.status = 'dead'; c.hp = Math.min(c.hp, 0); log(st, `${c.id} dies: its time is up`); }
        else if (c.leaveAs === 'vanish' || c.summonedBy) { c.status = 'fled'; c.desummoned = true; log(st, `${c.id} vanishes: its time is up (desummoned)`); }
        else { c.status = 'fled'; log(st, `${c.id} leaves the fight (its time is up)`); }
    }
}

export const CD_RX = /\[\s*countdown\s+(\d+)\s*(?:rounds?|turns?)?\s*:\s*([^\]|]*?)\s*(?:\|\s*([^\]]*?)\s*)?\]/gi;

/**
 * The countdowns in an LLM message (the combat LLM writes them during the fight): "[countdown 5: the hostage is shot | end]" →
 * [{ text: 'the hostage is shot', turns: 5, end: true }]; "| summon Guard 2" → summon: { name: 'Guard', count: 2 }.
 */
export function parseCountdowns(text) {
    const out = [];
    for (const m of String(text ?? '').matchAll(CD_RX)) {
        const turns = Number(m[1]);
        if (!(turns > 0)) continue;
        const x = { text: m[2].trim() || 'Countdown', turns };
        const what = String(m[3] || '').trim();
        if (/^(end|ends?\s+the\s+fight|end\s+fight|over)$/i.test(what)) x.end = true;
        const sm = /^summon\s+(.+?)(?:\s+(?:x\s*)?(\d+))?$/i.exec(what);
        if (sm) x.summon = { name: sm[1].trim(), count: Number(sm[2]) || 1 };
        out.push(x);
    }
    return out;
}

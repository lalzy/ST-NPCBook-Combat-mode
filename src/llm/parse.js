/**
 * Turn an LLM reply into { narration, steps, reactions }.
 * Accepts the requested NARRATION/PLAN/REACTIONS format, and also loose prose such as
 *   "I want to use goblin#2, it will shoot at Bob with its bow, then immediately move closer."
 *   "If Bob attacks, block with the shield."   "goblin#1: {defend: shield, player-retreat: grapple}"
 * Nothing here checks the sheets; validate.js does that.
 */
import { locationIn } from '../engine/locations.js';
import { TRIGGERS } from '../core/constants.js';
import { rx } from '../core/text.js';
import { findWeapon, effectOf, POSTURE_ACTION } from '../engine/lookup.js';
import { packOf } from '../engine/system.js';
import { posturesOn } from '../engine/posture.js';
import { aimOf } from '../engine/effects.js';
import { parseCountdowns, CD_RX } from '../engine/scenario.js';

const NOT_WEAPONS = new Set(['turn', 'way', 'ground', 'position', 'place', 'head', 'eyes', 'friend', 'ally', 'comrade', 'partner', 'target', 'foe', 'enemy', 'best', 'last', 'chance', 'move', 'side', 'back', 'feet', 'footing', 'breath']);
const BULLET = /^\s*(?:[-*•]|\d+[.)]|\d+\s+(?=[a-z]))\s*/i;

// ── vocabulary ─────────────────────────────────────────────────────────

/** Every combatant's weapon and ability names, for telling an action word apart from a word inside a name. */
function weaponNames(st) {
    const seen = new Map();
    for (const c of st.combatants || []) for (const w of c.weapons || []) {
        const k = String(w.name || '').toLowerCase().trim();
        if (k.length > 2 && !seen.has(k)) seen.set(k, { re: nameRx(k), ability: !!w.ability });
    }
    return [...seen.values()];
}

function actionVocab(rules) {
    const list = [];
    for (const a of rules.actions || []) list.push({ id: a.id, words: [a.id, a.id.replace(/_/g, ' '), ...a.aliases] });
    // postures (rules.postures): each posture's words ("crouch", "get up"…) are a posture change to it
    if (posturesOn(rules)) {
        const own = (rules.actions || []).some(a => a.id === POSTURE_ACTION);
        if (!own) list.push({ id: POSTURE_ACTION, words: [POSTURE_ACTION, 'change posture'] });
        for (const p of rules.postures.list) if (p.words.length) list.push({ id: POSTURE_ACTION, posture: p.name, words: p.words });
    }
    return list.map(x => ({ id: x.id, ...(x.posture ? { posture: x.posture } : {}), words: [...new Set(x.words.map(w => w.toLowerCase()))] }));
}

/** All action words in lowercase text, earliest first; at the same spot the longer phrase wins. */
function findActions(lc, vocab) {
    const hits = [];
    for (const v of vocab) {
        for (const w of v.words) {
            // posture words: the first word may take an ending ("gets up", "drops prone", "kneeling")
            const re = new RegExp(`(?<![a-z])${v.id === POSTURE_ACTION ? w.split(/\s+/).map(rx).join('[a-z]*\\s+') : rx(w)}`, 'g');
            let m;
            while ((m = re.exec(lc))) hits.push({ id: v.id, index: m.index, len: m[0].length, ...(v.posture ? { posture: v.posture } : {}) });
        }
    }
    hits.sort((a, b) => a.index - b.index || b.len - a.len);
    const out = [];
    for (const h of hits) {
        const last = out[out.length - 1];
        if (last && h.index < last.index + last.len) continue; // overlaps a longer/earlier hit
        out.push(h);
    }
    return out;
}

/**
 * The weapon or ability of `list` best named in lowercase text: a full name written there (longest first), else the one
 * sharing the most words with it. List order only breaks ties.
 */
function weaponInText(list, lc) {
    const words = (s) => String(s).toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length > 2);
    const full = list.filter(w => nameRx(w.name).test(lc)).sort((x, y) => y.name.length - x.name.length);
    if (full.length) return full[0];
    let best = null, score = 0;
    for (const w of list) {
        const t = words(w.name);
        const hit = t.filter(x => new RegExp(`(?<![a-z])${rx(x)}`).test(lc)).length;
        const s = hit ? hit * 100 - (t.length - hit) : 0;
        if (s > score) { best = w; score = s; }
    }
    return best;
}

/** A name written as whole words, case ignored, any spacing / punctuation between its words. */
const nameRx = (name) => new RegExp(`(?<![a-z0-9])${String(name).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(rx).join('[^a-z0-9]+')}(?![a-z0-9])`);

/** Where the names of weapons and abilities stand in lowercase text: [{ index, end, ability }], longest first at a spot. */
function findNames(lc, names) {
    const hits = [];
    for (const n of names) {
        const re = new RegExp(n.re.source, 'g');
        let m;
        while ((m = re.exec(lc))) hits.push({ index: m.index, end: m.index + m[0].length, ability: n.ability });
    }
    hits.sort((a, b) => a.index - b.index || (b.end - b.index) - (a.end - a.index));
    const out = [];
    for (const h of hits) { const last = out[out.length - 1]; if (last && h.index < last.end) continue; out.push(h); }
    return out;
}

/**
 * Action words that are only part of a weapon / ability name ("…bolt", "…strike") don't count as actions.
 * A word that is the whole name (a custom action whose alias is the name) still counts. With no action word left, a
 * named ability or weapon is the action itself (cast / attack) at the spot of its name.
 */
function actionsOutsideNames(lc, acts, env) {
    const spans = findNames(lc, env.names || []);
    if (!spans.length) return acts;
    const inside = (h) => spans.some(s => h.index >= s.index && h.index + h.len <= s.end && h.len < s.end - s.index);
    const kept = acts.filter(h => !inside(h));
    if (kept.length) return kept;
    const s = spans[0];
    return [{ id: s.ability ? 'cast' : 'attack', index: s.index, len: 0 }];
}

function combatantMatchers(st) {
    const counts = {};
    for (const c of st.combatants) { const n = c.name.toLowerCase().trim(); counts[n] = (counts[n] || 0) + 1; }
    const out = [];
    for (const c of st.combatants) {
        const pats = [];
        const m = /^(.*)#(\d+)$/.exec(c.id);
        if (m) pats.push(`${rx(m[1]).replace(/_/g, '[\\s_]*')}\\s*(?:#|no\\.?|number)?\\s*${m[2]}(?![0-9])`);
        else pats.push(rx(c.id).replace(/_/g, '[\\s_]*'));
        const name = c.name.toLowerCase().trim();
        if (name && counts[name] === 1) pats.push(rx(name).replace(/\s+/g, '\\s+'));
        out.push({ id: c.id, re: new RegExp(`(?<![a-z0-9])(?:${pats.join('|')})(?![a-z0-9])`, 'g') });
    }
    // "player", "user", "{{user}}"… mean the player's own character (the only user-controlled one, or the only party member)
    const users = st.combatants.filter(c => c.controller === 'user');
    const party = users.filter(c => c.role === 'party');
    const me = users.length === 1 ? users[0] : party.length === 1 ? party[0] : null;
    if (me) out.push({ id: me.id, re: /(?<![a-z])(?:the\s+)?(?:player|user|hero|pc)(?![a-z])/g });
    return out;
}

/** Combatants mentioned in lowercase text, non-overlapping, in order. */
function findCombatants(lc, matchers) {
    const hits = [];
    for (const mt of matchers) {
        mt.re.lastIndex = 0;
        let m;
        while ((m = mt.re.exec(lc))) hits.push({ id: mt.id, index: m.index, end: m.index + m[0].length });
    }
    hits.sort((a, b) => a.index - b.index || (b.end - b.index) - (a.end - a.index));
    const out = [];
    for (const h of hits) {
        const last = out[out.length - 1];
        if (last && h.index < last.end) continue;
        out.push(h);
    }
    return out;
}

function stripMentions(text, matchers) {
    let lc = text.toLowerCase();
    for (const h of findCombatants(lc, matchers).reverse()) lc = lc.slice(0, h.index) + ' ' + lc.slice(h.end);
    return lc;
}

/** Text after a matched word, skipping the rest of that word ("flee" in "flees"). */
const afterWord = (text, hit) => text.slice(hit.index + hit.len).replace(/^[a-z']*/i, '');

const cleanArg = (s) => s.replace(/\b(with|using|use|the|its|it's|his|her|their|a|an|at|him|them|on|to)\b/gi, ' ')
    .replace(/[^a-z0-9#' -]/gi, ' ').replace(/\s+/g, ' ').trim();

// ── text splitting ─────────────────────────────────────────────────────

function sentences(text) {
    return String(text).split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9"'(])/).map(s => s.trim()).filter(Boolean);
}

function clauses(sentence) {
    return sentence.replace(BULLET, '')
        .split(/\s*(?:,\s*(?:and\s+)?then\b|\band\s+then\b|;|\bthen\b)\s*/i)
        .map(s => s.trim().replace(/^[,.\s]+|[,.\s]+$/g, ''))
        .filter(Boolean);
}

// ── plan steps ─────────────────────────────────────────────────────────

/** Words that join a second action on in one clause. */
const JOIN_RX = /,|;|\b(?:and|or|then|while|before|after|also)\b/;

function parseStep(clause, env, prevActor, structured) {
    const lc = clause.toLowerCase();
    // action words inside a combatant's name don't count ("healer#1", "hexer")
    const names = findCombatants(lc, env.matchers);
    const acts = actionsOutsideNames(lc, findActions(lc, env.vocab).filter(h => !names.some(m => h.index >= m.index && h.index < m.end)), env);
    if (!acts.length) return [];
    // one clause may hold several actions: "shoots at Bob and moves closer"
    const cuts = [acts[0]];
    for (const a of acts.slice(1)) {
        const last = cuts[cuts.length - 1];
        // "posture crouching": the posture word names the posture of the change before it
        if (a.id === last.id && a.posture && !last.posture) { cuts[cuts.length - 1] = { ...last, posture: a.posture }; continue; }
        // a second action only when the text joins it on ("… and moves closer", "…, then retreats"): an action word
        // in what follows the first one ("with Trip Attack", "with the Sword of Attack") is part of a name, not an action
        const between = lc.slice(last.index + last.len, a.index);
        if (!JOIN_RX.test(between)) continue;
        if (a.id !== last.id || (a.posture && a.posture !== last.posture)) cuts.push(a);
    }
    const steps = [];
    let actor = prevActor;
    cuts.forEach((act, i) => {
        const start = i === 0 ? 0 : act.index;
        const end = i + 1 < cuts.length ? cuts[i + 1].index : clause.length;
        const piece = clause.slice(start, end);
        const offset = act.index - start;
        const step = parsePiece(piece, piece.toLowerCase(), { ...act, index: offset }, env, actor, structured);
        actor = step.actor || actor;
        steps.push(step);
    });
    return steps;
}

function parsePiece(piece, lc, act, env, prevActor, structured) {
    const mentions = findCombatants(lc, env.matchers);
    const llm = (id) => env.byId(id)?.controller === 'llm';
    const before = mentions.filter(m => m.index < act.index && llm(m.id));
    const actor = before.length ? before[before.length - 1].id : prevActor || null;
    const a = env.byId(actor);
    const others = mentions.filter(m => m.id !== actor && (!a || env.byId(m.id)?.side !== a.side));
    let target = (others.find(m => m.index > act.index) || others[0])?.id || null;

    let weapon = null;
    const withM = /\bwith\s+(?:(?:it'?s|its|his|her|their|a|an|the|my|our)\s+)?([a-z][a-z' -]{0,28}?)(?=\s*(?:$|[,.;!)]|\s(?:and|then|at|to|toward|towards|against|on|before|after|while|→)\b|\s*(?:->|→)))/i.exec(piece);
    if (withM) weapon = withM[1].trim();
    if (!weapon && a) {
        const w = weaponInText(a.weapons, lc);
        if (w) weapon = w.name;
    }
    const isAttack = env.effect(act.id) === 'attack';
    if (!weapon && isAttack) {
        const pm = /\b(?:it'?s|its|his|her|their)\s+([a-z][a-z-]{1,24})/i.exec(piece);
        if (pm && !NOT_WEAPONS.has(pm[1].toLowerCase())) weapon = pm[1];
    }
    if (!weapon && isAttack && structured) {
        const rest = cleanArg(stripMentions(afterWord(piece, act), env.matchers).replace(/->|→|=>/g, ' '))
            .replace(/\b\d+\s*(yd|yds|yards?)\b/g, '').replace(/\bpower\s*\d+\b/gi, '').replace(/\b(toward|towards|against|at|in|melee)\b/g, '').trim();
        if (rest && /^[a-z][a-z' -]*$/.test(rest)) weapon = rest;
    }
    // an ability meant for allies (heal, bless…) targets a combatant on the actor's own side
    const ab = a && weapon ? findWeapon(a, weapon) : null;
    if (ab?.ability && ['ally', 'self'].includes(aimOf(ab))) {
        const mates = mentions.filter(m => m.id !== actor && env.byId(m.id)?.side === a.side);
        target = aimOf(ab) === 'self' ? null : (mates.find(m => m.index > act.index) || mates[0])?.id || null;
    }
    const ym = /(\d+(?:\.\d+)?)\s*(?:yd|yds|yards?)\b/i.exec(piece);
    // a posture change: the posture its words named, else a posture name written in the step ("posture prone")
    const posture = env.effect(act.id) === 'posture' ? act.posture || postureInText(env.postures, lc) : null;
    if (posture) weapon = null;
    return { actor, action: act.id, target, weapon, yards: ym ? Number(ym[1]) : null, raw: piece.trim(), ...(posture ? { posture } : {}) };
}

/** The posture named in lowercase text (its name, else one of its words), longest first. */
function postureInText(list, lc) {
    const hits = [];
    for (const p of list || []) for (const w of [p.name, ...p.words]) if (nameRx(w).test(lc)) hits.push({ p, len: w.length });
    return hits.sort((a, b) => b.len - a.len)[0]?.p.name || null;
}

// ── reactions ──────────────────────────────────────────────────────────

/** The pack's defense names, or "no defense": the words a reaction defends with. */
const defWord = (names) => new RegExp(`(?<![a-z])(${[...names.map(rx), 'no defen[cs]e', 'none', 'nothing'].join('|')})(?![a-z])`);

function reactionAction(cons, env) {
    const lc = stripMentions(cons, env.matchers);
    const dm = defWord(env.defenses).exec(lc);
    const acts = actionsOutsideNames(lc, findActions(lc, env.vocab), env);
    if (dm && (!acts.length || dm.index <= acts[0].index)) {
        return { action: /^(no|none|nothing)/.test(dm[1]) ? 'none' : dm[1], arg: cleanArg(lc.slice(dm.index + dm[0].length)) };
    }
    if (acts.length) return { action: acts[0].id, arg: cleanArg(afterWord(lc, acts[0])) };
    const word = cleanArg(lc).split(' ')[0] || '';
    return { action: word.replace(/[^a-z_]/g, ''), arg: '' };
}

function findTrigger(lc) {
    for (const t of TRIGGERS) {
        for (const a of t.aliases) {
            const m = new RegExp(`(?<![a-z])${rx(a)}`).exec(lc);
            if (m) return { id: t.id, index: m.index };
        }
    }
    return null;
}

function pickReactionActor(cond, cons, trig, env) {
    const llm = (id) => env.byId(id)?.controller === 'llm';
    const lcCond = cond.toLowerCase();
    const ifAt = /(?<![a-z])(if|when|whenever|should)(?![a-z])/.exec(lcCond)?.index ?? trig.index;
    const mC = findCombatants(lcCond, env.matchers);
    const lead = mC.filter(m => m.index < ifAt && llm(m.id));
    if (lead.length) return lead[lead.length - 1].id;
    const inCons = findCombatants(cons.toLowerCase(), env.matchers).find(m => llm(m.id));
    if (inCons) return inCons.id;
    if (trig.id === 'if_ally_down') {
        const ally = mC.find(m => llm(m.id))?.id;
        const rest = env.llmSide.filter(c => c.id !== ally);
        if (rest.length === 1) return rest[0].id;
    }
    return env.prefixActor || env.defaultActor;
}

function parseReaction(text, env) {
    const line = text.replace(BULLET, '').trim();
    if (!line) return null;
    let cond, cons;
    const arrow = /\s*(?:->|→|=>|-&gt;|=&gt;)\s*/.exec(line);
    // no arrow, but a trigger id: "seraphina if_attacked [dodge]", "goblin if_hp_below 4 flee", "x if_attacked: block (shield)"
    const tid = arrow ? null : new RegExp(`(?<![a-z])(?:${TRIGGERS.map(t => t.id).join('|')})(?![a-z_])(?:\\s*[:=]?\\s*\\d+)?`, 'i').exec(line);
    if (arrow) { cond = line.slice(0, arrow.index); cons = line.slice(arrow.index + arrow[0].length); }
    else if (tid) { cond = line.slice(0, tid.index + tid[0].length); cons = line.slice(tid.index + tid[0].length); }
    else {
        const m = /^(.*?(?<![a-z])(?:if|when|whenever|should)(?![a-z])[^,:]*?)\s*[,:]\s*(.+)$/i.exec(line)
            || /^(.*?)\bthen\b\s*(.+)$/i.exec(line)
            || /^([^:]+):\s*(.+)$/.exec(line);
        if (!m) return null;
        cond = m[1]; cons = m[2];
    }
    // brackets / quotes the LLM copied from the format: "[dodge]", "(block shield)", "<flee>"
    cons = cons.replace(/[[\]()<>"`*]/g, ' ').replace(/^\s*[:=,;-]+\s*/, '').replace(/\s+/g, ' ').trim();
    if (!cons) return null;
    const lcCond = cond.toLowerCase();
    const trig = findTrigger(lcCond);
    if (!trig) return null;
    const value = trig.id === 'if_hp_below' ? Number((/(\d+)/.exec(lcCond.slice(trig.index)) || [])[1]) : null;
    const llm = (id) => env.byId(id)?.controller === 'llm';
    const mentions = findCombatants(lcCond, env.matchers);
    // "user if_attacked -> dodge": the line is about one of the player's own combatants (the validator sets it aside)
    const ifAt = /(?<![a-z])(if|when|whenever|should)(?![a-z])/.exec(lcCond)?.index ?? trig.index;
    const lead = mentions.filter(m => m.index < ifAt);
    const ownSide = lead.length && !lead.some(m => llm(m.id)) ? lead[lead.length - 1].id : null;
    const target = ownSide || trig.id === 'if_ally_down' ? null : mentions.find(m => !llm(m.id))?.id || null;
    const actor = ownSide || pickReactionActor(cond, cons, trig, env);
    const { action, arg } = reactionAction(cons, env);
    return { actor: actor || null, trigger: trig.id, value: Number.isFinite(value) ? value : null, action, arg, target, raw: line };
}

/** "{defend: shield, player-retreat: grapple}" */
function parseBraces(line, env) {
    const out = [];
    const re = /\{([^}]*)\}/g;
    let m;
    while ((m = re.exec(line))) {
        const head = line.slice(0, m.index).toLowerCase();
        const lead = findCombatants(head, env.matchers).filter(h => env.byId(h.id)?.controller === 'llm').pop();
        const prefixActor = lead ? lead.id : null;
        for (const pair of m[1].split(',')) {
            const [k, v] = pair.split(/[:=]/).map(s => (s || '').trim());
            if (!k || !v) continue;
            const r = parseReaction(`if ${k.replace(/[-_]/g, ' ')} -> ${v}`, { ...env, prefixActor });
            if (r) { r.raw = `${k}: ${v}`; out.push(r); }
        }
    }
    return out;
}

// ── sections ───────────────────────────────────────────────────────────

const HEADER = /^[\s#*_>-]*(narration|narrative|plan|reactions?)[\s*_]*(?::|$)[\s*_]*(.*)$/i;

function splitSections(text) {
    const sec = { narration: [], plan: [], reactions: [] };
    let cur = 'narration', found = false;
    for (const line of text.split('\n')) {
        const m = HEADER.exec(line);
        if (m) {
            found = true;
            const h = m[1].toLowerCase();
            cur = h.startsWith('narr') ? 'narration' : h.startsWith('plan') ? 'plan' : 'reactions';
            if (m[2].trim()) sec[cur].push(m[2]);
        } else sec[cur].push(line);
    }
    return found ? { narration: sec.narration.join('\n').trim(), plan: sec.plan, reactions: sec.reactions } : null;
}

const EMPTY_LINE = /^\s*(?:[-*•]\s*)?(?:\(?none\)?|n\/a|nothing|-+)?\s*\.?\s*$/i;

// ── entry point ────────────────────────────────────────────────────────

export function parseReply(text, st) {
    const raw = String(text || '').replace(/\r/g, '').trim();
    const byIdFn = (id) => st.combatants.find(c => c.id === id);
    const llmSide = st.combatants.filter(c => c.controller === 'llm' && c.status === 'ok' && (!Array.isArray(st.turnIds) || st.next !== 'enemy' || st.turnIds.includes(c.id)));
    const env = {
        vocab: actionVocab(st.rules),
        defenses: (packOf(st).defense.names || []).map(n => String(n).toLowerCase()),
        names: weaponNames(st),
        matchers: combatantMatchers(st),
        byId: byIdFn,
        llmSide,
        defaultActor: llmSide.length === 1 ? llmSide[0].id : null,
        prefixActor: null,
        effect: (id) => (effectOf(st.rules, id)?.effect || null),
        postures: st.rules.postures?.list || [],
    };
    const out = { narration: '', steps: [], reactions: [], unparsed: [], raw, next: st.next };
    // {{user}} (an unfilled macro) means the player; written as "user" so it isn't read as a {…} reaction block
    // [countdown N: text | end | summon Name N]: a deadline the story sets now (started when the reply is accepted)
    const cds = parseCountdowns(raw);
    if (cds.length) out.countdowns = cds;
    const work = raw.replace(CD_RX, '').replace(/\{\{\s*user\s*\}\}/gi, 'user');
    const sec = splitSections(work);
    out.format = sec ? 'sections' : 'prose'; // debug: NARRATION/PLAN/REACTIONS headers found, or loose prose

    const addReactionLine = (line, strict) => {
        if (/\{[^}]*\}/.test(line)) { out.reactions.push(...parseBraces(line, env)); return; }
        const r = parseReaction(line, env);
        if (r) out.reactions.push(r);
        else if (strict) out.unparsed.push(line.trim());
    };

    if (sec) {
        out.narration = sec.narration;
        for (const line of sec.plan) {
            if (EMPTY_LINE.test(line)) continue;
            let actor = null;
            const before = out.steps.length;
            for (const cl of clauses(line)) {
                for (const s of parseStep(cl, env, actor, true)) { out.steps.push(s); actor = s.actor || actor; }
            }
            if (out.steps.length === before) out.unparsed.push(line.trim());
        }
        for (const line of sec.reactions) {
            if (EMPTY_LINE.test(line)) continue;
            addReactionLine(line, true);
        }
    } else {
        out.narration = raw;
        for (const s of sentences(work)) {
            if (/\{[^}]*\}/.test(s) || /^\W*(if|when|whenever|should)\b/i.test(s)) { addReactionLine(s, false); continue; }
            let actor = null;
            for (const cl of clauses(s)) {
                for (const st2 of parseStep(cl, env, actor, false)) {
                    if (!st2.actor) continue; // loose prose: only steps we can pin on a combatant
                    out.steps.push(st2);
                    actor = st2.actor;
                }
            }
        }
    }
    // aimed blows: a hit location named in the step (only when the rules have hit locations)
    for (const s of out.steps) { const loc = locationIn(st, s.raw); if (loc) s.location = loc; }
    // reload with a kind of ammo ("reload the bow with fire arrows"): an ammo item of the actor's that the step names
    for (const s of out.steps) {
        const c = (st.combatants || []).find(x => x.id === s.actor);
        const items = [...new Set((c?.weapons || []).flatMap(w => (w.ammo?.choices || []).map(x => x.item)))].sort((a, b) => b.length - a.length);
        const hit = items.find(n => new RegExp(`\\b${rx(n)}\\b`, 'i').test(s.raw || ''));
        if (hit) s.ammo = hit;
    }
    // extra energy for abilities that scale ("cast Fireball at orc power 3")
    for (const s of out.steps) { const pm = /\bpower\s*:?\s*(\d+)/i.exec(s.raw || ''); if (pm) s.power = Number(pm[1]); }
    out.steps.forEach((s, i) => { s.uid = `s${i + 1}`; s.off = false; });
    out.reactions.forEach((r, i) => { r.uid = `r${i + 1}`; r.off = false; });
    return out;
}

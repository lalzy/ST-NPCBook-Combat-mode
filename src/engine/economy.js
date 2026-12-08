/**
 * Action economy (rules.economy): the kinds of action a combatant has each turn (e.g. one "main" and one "move"),
 * and what each action costs. Every name and number comes from the rules.
 *
 * Without rules.economy.kinds the engine keeps its old economy: one kind, "action"; attacks, abilities, skills and
 * maneuvers cost one (readying too while held weapons are tracked); moving and everything else is free.
 *
 * A cost (text): "free" · "turn" (the whole turn: only before anything else was used, and it uses everything) · "never"
 * (not allowed) · a kind's name ("move" = one of it) · "<n> <kind>" ("2 main") · "action" or a number (that many of the
 * first kind). Extra actions (haste, {{extra-turn}}, a maneuver's self.actions, one owed from last turn) are of the
 * `extra` kind (default: the first). `uses: { move: ["main"] }`: a cost of that kind may be paid with those kinds once
 * it has run out (a main action spent on moving).
 *
 * On a combatant: c.usedBy = { kind: n } this turn (n may go below 0 when it was given more), c.used = the total.
 */
import { actionsOf, heldOn, allActionIds, effectOf } from './lookup.js';
import { condMod } from './effects.js';
import { actionCostFor } from './homebrew.js';

const lc = (v) => String(v ?? '').trim().toLowerCase();

/** The economy in force: the rules' one, or the old single-action one. */
export function economyOf(rules) {
  const E = rules?.economy;
  if (E?.kinds?.length) return E;
  return {
    kinds: [{ name: 'action', per: 1 }], extra: 'action', uses: {}, legacy: true,
    costs: { attack: 'action', ability: 'action', skill: 'action', maneuver: 'action', ...(heldOn(rules) ? { ready: 'action' } : {}) },
  };
}

/**
 * A cost `steps` actions lower (fast reload): a kind's name moves down the economy's kinds list (Core: primary →
 * minor → free); past the last kind it is free. Only kinds every turn has (per > 0) are on the way down: a kind
 * granted only by something else (Core: a tail's action) is never what a cost lowers to. Costs that aren't one kind
 * ("2 primary", "turn") are kept.
 */
export function lowerCost(rules, cost, steps = 0) {
  const n = Math.max(0, Math.floor(Number(steps) || 0));
  if (!n) return cost;
  const m = /^\s*(?:1\s+)?([a-z][a-z0-9_-]*)\s*$/i.exec(String(cost ?? ''));
  if (!m) return cost;
  const kinds = economyOf(rules).kinds.filter(k => !(Number(k.per) <= 0)).map(k => lc(k.name));
  const i = kinds.indexOf(lc(m[1]));
  if (i < 0) return cost;
  return kinds[i + n] || 'free';
}

/** Is a cost text one the economy reads? (kind names are checked against `names`) */
export function costOk(v, names) {
  const s = lc(v);
  // a combined cost: "primary + minor" (each part must be one the economy reads)
  if (s.includes('+')) return s.split('+').every(x => x.trim() && costOk(x.trim(), names));
  if (['free', 'turn', 'never', 'action'].includes(s)) return true;
  if (/^\d+$/.test(s)) return true;
  const m = /^(\d+)\s+([a-z][a-z0-9_-]*)$/.exec(s);
  const kind = m ? m[2] : s;
  return names.includes(kind) || (kind === 'action' || kind === 'actions');
}

/** A cost read: { free } · { turn } · { never } · { kind, n }. Unknown text is { never }. */
export function readCost(rules, v) {
  const E = economyOf(rules);
  const names = E.kinds.map(k => k.name);
  if (v === null || v === undefined || v === '') return { free: true };
  if (typeof v === 'number') return v > 0 ? { kind: names[0], n: Math.floor(v) } : { free: true };
  const s = lc(v);
  if (s === 'free' || s === '0') return { free: true };
  if (s === 'turn') return { turn: true };
  if (s === 'never') return { never: true };
  if (/^\d+$/.test(s)) return { kind: names[0], n: Number(s) };
  // a combined cost ("primary + minor"): every part is paid
  if (s.includes('+')) {
    const parts = s.split('+').map(x => readCost(rules, x.trim()));
    if (parts.some(x => x.never || x.turn)) return { never: true };
    const all = parts.filter(x => !x.free);
    if (!all.length) return { free: true };
    return all.length === 1 ? all[0] : { kind: all[0].kind, n: all[0].n, all };
  }
  const m = /^(\d+)\s+([a-z][a-z0-9_-]*)$/.exec(s);
  const n = m ? Number(m[1]) : 1;
  const k = m ? m[2] : s;
  if (names.includes(k)) return n > 0 ? { kind: k, n } : { free: true };
  if (k === 'action' || k === 'actions') return { kind: names[0], n };
  return { never: true };
}

/** A cost in words: "free", "1 move", "the whole turn", "not allowed". */
export function costWords(rules, v) {
  const c = typeof v === 'object' && v ? v : readCost(rules, v);
  if (c.free) return 'free';
  if (c.turn) return 'the whole turn';
  if (c.never) return 'not allowed';
  if (c.all) return c.all.map(x => costWords(rules, x)).join(' + ');
  return economyOf(rules).legacy ? `${c.n} action${c.n === 1 ? '' : 's'}` : `${c.n} ${c.kind}`;
}

/** What an action (its effect, a rules action's own `cost`, or a character effect override) costs, as text. */
export function stepCost(rules, eff, actor = null, w = null) {
  if (eff?.cost !== undefined && eff.cost !== '') return eff.cost;
  const override = actionCostFor(actor, eff, w);
  if (override) return override;
  const E = economyOf(rules);
  return E.costs?.[eff?.effect] ?? 'free';
}

/** How many of each kind `c` has this turn: { kind: n } (extra actions added to the extra kind). */
export function capacity(rules, c) {
  const E = economyOf(rules);
  const extra = Math.max(0, actionsOf(c) - 1);
  // condition / effect modifiers `actions_<kind>` (e.g. "actions_minor": "-1": a fumble costs next turn's minor action)
  return Object.fromEntries(E.kinds.map(k => [k.name, Math.max(0, (Number(k.per) || 0) + (k.name === (E.extra || E.kinds[0].name) ? extra : 0) + condMod(c, `actions_${k.name}`))]));
}

const usedOf = (c) => (c.usedBy && typeof c.usedBy === 'object' ? c.usedBy : {});
/** What is left of each kind: { kind: n }. */
export function leftOf(rules, c) {
  const cap = capacity(rules, c);
  const u = usedOf(c);
  return Object.fromEntries(Object.entries(cap).map(([k, n]) => [k, n - (Number(u[k]) || 0)]));
}
/** "1 main, 0 move left" (hides special 0-capacity kinds like tail when the combatant does not have them) */
export const leftText = (rules, c) => {
  const cap = capacity(rules, c);
  return Object.entries(leftOf(rules, c)).filter(([k]) => (Number(cap[k]) || 0) > 0).map(([k, n]) => `${Math.max(0, n)} ${k}`).join(', ');
};

function add(c, kind, n) {
  const base = { ...usedOf(c) };
  // one kind: c.used may have been set by hand
  if (Object.keys(base).length <= 1 && Number.isFinite(Number(c.used)) && (!Object.keys(base).length || base[kind] !== undefined)) base[kind] = Number(c.used);
  c.usedBy = { ...base, [kind]: (Number(base[kind]) || 0) + n };
  c.used = Object.values(c.usedBy).reduce((s, x) => s + (Number(x) || 0), 0);
}

/**
 * Pay `cost` for `c`. enforce: refuse when it can't be paid (the LLM's plan); else it is only counted (your own
 * characters: the engine doesn't stop you). Returns { ok, paid: [[kind, n]…], why } — `paid` can be given back (refund).
 */
export function pay(rules, c, cost, { enforce = true } = {}) {
  const k = typeof cost === 'object' && cost ? cost : readCost(rules, cost);
  if (k.free) return { ok: true, paid: [] };
  if (k.never) return { ok: false, paid: [], why: 'not allowed' };
  const left = leftOf(rules, c);
  if (k.turn) {
    const cap = capacity(rules, c);
    const fresh = Object.entries(cap).every(([x, n]) => left[x] >= n);
    if (!fresh && enforce) return { ok: false, paid: [], why: 'it takes the whole turn' };
    const paid = Object.entries(left).filter(([, n]) => n > 0);
    for (const [x, n] of paid) add(c, x, n);
    return { ok: true, paid };
  }
  if (k.all) {
    // a combined cost: each part in turn; refused as a whole when one can't be paid
    const paid = [];
    let over = false;
    for (const part of k.all) {
      const r = pay(rules, c, part, { enforce });
      if (!r.ok) { refund(c, paid); return { ok: false, paid: [], why: r.why }; }
      paid.push(...r.paid); over = over || !!r.over;
    }
    return { ok: true, paid, over };
  }
  const E = economyOf(rules);
  const from = [k.kind, ...((E.uses || {})[k.kind] || [])];
  let need = k.n;
  const plan = [];
  for (const x of from) {
    const n = Math.min(need, Math.max(0, left[x] ?? 0));
    if (n > 0) { plan.push([x, n]); need -= n; }
    if (!need) break;
  }
  if (need > 0) {
    if (enforce) return { ok: false, paid: [], why: `no ${k.kind} left` };
    plan.push([k.kind, need]); // counted anyway
  }
  for (const [x, n] of plan) add(c, x, n);
  return { ok: true, paid: plan, over: need > 0 };
}

/** Give back what a pay() took (an action that turned into another one). */
export function refund(c, paid) {
  for (const [x, n] of paid || []) add(c, x, -n);
}

/** "no actions left this turn (2 a turn)" / "no main action left this turn (0 main, 1 move left)". */
export function noneLeftText(rules, c, cost) {
  const E = economyOf(rules);
  const k = typeof cost === 'object' && cost ? cost : readCost(rules, cost);
  if (E.legacy) return `no actions left this turn (${actionsOf(c)} action${actionsOf(c) === 1 ? '' : 's'} a turn)`;
  if (k.turn) return `not a whole turn left (${leftText(rules, c)} left)`;
  return `no ${k.kind || ''} action left this turn (${leftText(rules, c)} left)`.replace('no action', 'no action');
}

/** More of the extra kind this turn (a maneuver's self.actions). */
export function grant(rules, c, n) {
  const E = economyOf(rules);
  add(c, E.extra || E.kinds[0].name, -n);
}

/** A turn starts: nothing used, except what it owes from last turn (of the extra kind). */
export function resetUse(rules, c, owed = 0) {
  const E = economyOf(rules);
  c.usedBy = {};
  c.used = 0;
  delete c.overrideUse; // "override resource" is for one turn only
  delete c.costUses; // effects' per-turn action costs (a free bandage a turn) count again
  if (owed) add(c, E.extra || E.kinds[0].name, owed);
}

/** Can `c` still pay `cost` this turn? */
export function canPay(rules, c, cost) {
  // tried on `c` itself and put back as it was: a copy would lose what is bound to the real one (the fight its
  // variables come from: a hydra's {LOCS_HEAD} actions)
  const hadUsedBy = Object.prototype.hasOwnProperty.call(c, 'usedBy'), usedBy = c.usedBy;
  const hadUsed = Object.prototype.hasOwnProperty.call(c, 'used'), used = c.used;
  try {
    return pay(rules, c, cost, { enforce: true }).ok;
  } finally {
    if (hadUsedBy) c.usedBy = usedBy; else delete c.usedBy;
    if (hadUsed) c.used = used; else delete c.used;
  }
}

/** Every action id by what it costs, for the LLM: "attack, cast: 1 main; move, retreat, ready: 1 move; hold: free". */
export function economyCostsText(rules) {
  const by = new Map();
  for (const id of allActionIds(rules)) {
    const eff = effectOf(rules, id);
    if (!eff) continue;
    const w = eff.effect === 'posture' ? 'as each posture change says' : costWords(rules, stepCost(rules, eff));
    by.set(w, [...(by.get(w) || []), id]);
  }
  return [...by].map(([w, ids]) => `${ids.join(', ')}: ${w}`).join('; ');
}

/**
 * Can the player's `c` do an action costing `cost` now? { ok, free, spent: [kinds that ran out], why }.
 * The player is held to the rules' economy unless "override resource" is ticked for this turn (c.overrideUse).
 */
export function gate(rules, c, cost) {
  const k = typeof cost === 'object' && cost ? cost : readCost(rules, cost);
  if (k.free) return { ok: true, free: true, spent: [] };
  if (k.never) return { ok: !!c.overrideUse, spent: [], why: 'the rules don\'t allow it', never: true };
  if (canPay(rules, c, k)) return { ok: true, spent: [] };
  const left = leftOf(rules, c);
  const spent = k.turn ? Object.keys(left).filter(x => left[x] < capacity(rules, c)[x]) : k.all ? [...new Set(k.all.map(x => x.kind))].filter(x => !canPay(rules, c, x)) : [k.kind];
  return { ok: !!c.overrideUse, spent, why: noneLeftText(rules, c, k) };
}

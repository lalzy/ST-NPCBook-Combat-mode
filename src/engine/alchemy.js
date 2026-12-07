/**
 * Mad science! (Alchemist Lv10 trait):
 * Combine distinct potions, poisons (coatings), or bombs (thrown consumables) into a single-use combined item.
 * - Limit 1: Cannot combine the same item twice.
 * - Limit 2: Instability — combining 3+ effects gives a chance of exploding at the user using the engine's d100 roll:
 *     <= 2 effects: 0%
 *     3 effects: 33%
 *     4 effects: 66%
 *     5 effects: 90%
 *     6+ effects: 100% (guaranteed instability explosion)
 */
import { log } from './state.js';
import { pool } from './lookup.js';

const lc = (s) => String(s ?? '').trim().toLowerCase();

/** Instability explosion percentage (d100 <= pct) for N combined effects. */
export function instabilityChance(count) {
    const n = Math.floor(Number(count) || 0);
    if (n <= 2) return 0;
    if (n === 3) return 33;
    if (n === 4) return 66;
    if (n === 5) return 90;
    return 100;
}

/** True when a combatant weapon/ability entry is a combinable potion, poison/coating, or bomb/thrown consumable. */
export function isCombinableConsumable(w) {
    if (!w || !w.ability) return false;
    const kw = (w.keywords || []).map(lc);
    if (kw.includes('scroll') || kw.includes('wand')) return false;
    if (kw.includes('potion') || kw.includes('coating') || kw.includes('consumable')) return true;
    return /\b(potion|draught|antidote|venom|oil|poison|bomb|firepot|flask|holy water|powder)\b/i.test(String(w.item || w.name || ''));
}

/**
 * Combine 2+ distinct potions, poisons, or bombs carried by `actor` into a single-use combined item.
 * Returns `{ ok: true, item, instabilityPct }` or `{ ok: false, error }`.
 */
export function combineConsumables(st, actor, itemNames) {
    if (!actor?.homebrew?.madScience) return { ok: false, error: 'Requires the Mad science! trait.' };
    const names = (Array.isArray(itemNames) ? itemNames : []).map(x => String(x || '').trim()).filter(Boolean);
    if (names.length < 2) return { ok: false, error: 'Select at least 2 distinct items to combine.' };

    // Limit 1: Cannot combine the same item twice
    const seen = new Set();
    for (const n of names) {
        const k = lc(n);
        if (seen.has(k)) return { ok: false, error: `Cannot combine "${n}" twice.` };
        seen.add(k);
    }

    // Resolve each ingredient on actor.weapons
    const parts = [];
    for (const n of names) {
        const k = lc(n);
        const w = (actor.weapons || []).find(x => isCombinableConsumable(x) && (lc(x.name) === k || lc(x.item) === k));
        if (!w) return { ok: false, error: `"${n}" is not an available potion, poison, or bomb.` };
        if (w.resource) {
            const p = pool(actor, w.resource);
            if (p && p.cur < (Number(w.cost) || 1)) return { ok: false, error: `"${n}" has no uses left.` };
        }
        parts.push(w);
    }

    // Spend 1 use from each ingredient
    for (const w of parts) {
        if (w.resource) {
            const p = pool(actor, w.resource);
            if (p && p.max > 0) p.set(Math.max(0, p.cur - (Number(w.cost) || 1)));
        }
    }

    // Merge effects into one single-use combined item
    const label = parts.map(p => p.item || p.name).join(' + ');
    const combinedName = `Mixed: ${label}`;
    const poolName = `Uses (${combinedName})`;
    const deals = [];
    const conditions = [];
    const ends = [];
    const heals = [];
    const restores = {};
    let maxRange = 0;
    let maxRadius = 0;
    let firstArea = null;
    let primaryDmg = null;

    for (const w of parts) {
        if (w.range > maxRange) maxRange = w.range;
        if (w.damage && (w.damage.n || w.damage.add)) {
            if (!primaryDmg) primaryDmg = structuredClone(w.damage);
            else deals.push({ dice: `${w.damage.n || 0}d${w.damage.sides || 6}${w.damage.add ? `${w.damage.add > 0 ? '+' : ''}${w.damage.add}` : ''}`, type: w.damage.type || '' });
        }
        for (const d of w.hb?.deals || []) deals.push(structuredClone(d));
        for (const c of w.hb?.condition || []) if (!conditions.includes(c)) conditions.push(c);
        for (const e of w.hb?.ends || []) if (!ends.includes(e)) ends.push(e);
        if (w.hb?.heal) heals.push(String(w.hb.heal));
        for (const [rk, rv] of Object.entries(w.hb?.restore || {})) restores[rk] = restores[rk] ? `${restores[rk]} + ${rv}` : String(rv);
        if (w.hb?.area) {
            const r = Number(w.hb.area.radius) || 0;
            if (r >= maxRadius) { maxRadius = r; firstArea = structuredClone(w.hb.area); }
        }
    }

    const instabilityPct = instabilityChance(parts.length);
    const hasHarmful = parts.some(p => p.aim === 'enemy' || p.damage || (p.hb?.deals?.length > 0));
    const combined = {
        name: combinedName,
        item: combinedName,
        ability: true,
        kind: hasHarmful ? 'ranged' : 'ability',
        ranged: maxRange > 0,
        range: maxRange,
        aim: hasHarmful ? 'enemy' : (parts[0].aim || 'ally'),
        hits: parts.some(p => p.hits === 'roll') ? 'roll' : (parts.some(p => p.hits === 'direct') ? 'direct' : 'auto'),
        target: Math.max(...parts.map(p => Number(p.target) || 0)),
        skillName: parts.find(p => p.skillName)?.skillName || '',
        damage: primaryDmg,
        cost: 1,
        resource: poolName,
        keywords: [...new Set(['consumable', 'combined', ...parts.flatMap(p => p.keywords || [])])],
        combinedEffects: parts.length,
        instabilityPct,
        hb: {
            ...(deals.length ? { deals } : {}),
            ...(conditions.length ? { condition: conditions } : {}),
            ...(ends.length ? { ends } : {}),
            ...(heals.length ? { heal: heals.join(' + ') } : {}),
            ...(Object.keys(restores).length ? { restore: restores } : {}),
            ...(firstArea ? { area: firstArea } : {}),
        },
    };

    actor.weapons ||= [];
    actor.weapons.push(combined);
    actor.pools ||= [];
    actor.pools.push({ name: poolName, cur: 1, max: 1, kind: 'charges', item: combinedName });

    log(st, `${actor.id} combines [${label}] into ${combinedName} (${parts.length} effects${instabilityPct ? `, ${instabilityPct}% instability risk` : ', stable'})`);
    return { ok: true, item: combined, instabilityPct };
}

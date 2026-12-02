import { esc } from '../../core/text.js';
import { debugOn, lastDebugEntry, debugEntries, rollLog, rollStats, chance } from '../../core/debug.js';
import { condMod, conditions, conditionText, liveConditionTexts, attrValue, attrName, effDr, effMove } from '../../engine/effects.js';
import { packOf, chanceOf, valueText, diceLabel } from '../../engine/system.js';
import { attrRoles } from '../../engine/narrative.js';
import { defenseNumber } from '../../engine/resolve.js';
import { describeWeapon, fpText, countsUp } from '../../engine/lookup.js';
import { button, icon } from '../html.js';

/** Best guesses at why a call failed, from the captured traffic. */
export function diagnose(e, st) {
    if (!e) return [];
    const out = [];
    const conn = e.connection || {};
    if (conn.onlineStatus === 'no_connection') out.push('SillyTavern shows no API connection. Connect an API in the plug icon menu first.');
    const calls = e.network || [];
    if (e.error && !calls.length && !e.pending) out.push('No request reached SillyTavern\'s server: the error happened in the browser before anything was sent.');
    for (const n of calls) {
        if (n.networkError) out.push(`Network error calling ${n.url}: ${n.networkError}`);
        else if (n.ok === false) out.push(`${n.url} answered HTTP ${n.status} ${n.statusText || ''}. The server's reply is under Network.`);
        let body = null;
        try { body = JSON.parse(n.responseBody); } catch { /* not JSON */ }
        if (!body || typeof body !== 'object') continue;
        if (body.error) out.push(`The API returned an error: ${typeof body.error === 'string' ? body.error : (body.error.message || JSON.stringify(body.error))}`);
        const ch = body.choices?.[0];
        if (ch) {
            const content = ch.message?.content ?? ch.text ?? '';
            const reasoning = ch.message?.reasoning ?? ch.message?.reasoning_content ?? '';
            if (ch.finish_reason === 'length') out.push(`The reply was cut off at the token limit (${e.connection?.responseTokens ?? '?'} tokens). Raise "Response (tokens)" in SillyTavern's AI Response Configuration panel.`);
            if (!String(content).trim() && String(reasoning).trim()) out.push('The model wrote only reasoning ("thinking") and no answer. Raise "Response (tokens)" in SillyTavern\'s AI Response Configuration, or lower / turn off reasoning for this model.');
            else if (!String(content).trim()) out.push(`The API answered with empty content (finish_reason: ${ch.finish_reason ?? 'none'}).`);
            if (ch.finish_reason === 'content_filter') out.push('The provider\'s content filter blocked the reply.');
        }
        if (Array.isArray(body.content) && !body.content.some(b => b.type === 'text' && b.text?.trim())) {
            out.push(`The API answered without any text block (stop_reason: ${body.stop_reason ?? 'none'}).`);
        }
        if (body.candidates?.[0]?.finishReason && body.candidates[0].finishReason !== 'STOP') out.push(`Gemini stopped with finishReason ${body.candidates[0].finishReason}.`);
        if (body.promptFeedback?.blockReason) out.push(`Gemini blocked the prompt: ${body.promptFeedback.blockReason}.`);
    }
    const rv = st?.review;
    if (rv && !e.error && rv.raw) {
        if (rv.format === 'prose') out.push('The reply had no NARRATION: / PLAN: / REACTIONS: headers, so it was read as loose prose. Only sentences that name a combatant become steps.');
        if (rv.next === 'enemy' && !rv.steps.length) out.push('No plan steps were found in the reply.');
        if (rv.unparsed?.length) out.push(`${rv.unparsed.length} line(s) could not be understood (see Parse).`);
    }
    return out;
}

const pre = (text) => `<pre class="gc-debug-pre">${esc(text ?? '')}</pre>`;

function section(key, title, body, ui) {
    const open = ui.dbgOpen?.[key] ? ' open' : '';
    return `<details class="gc-details gc-debug-sec" data-dbg="${key}"${open}><summary>${title}</summary>${body}</details>`;
}

function parseBlock(st) {
    const rv = st.review;
    if (!rv || st.phase !== 'review') return '<div class="gc-muted gc-small">No reply is being reviewed right now.</div>';
    const flagLines = [];
    for (const s of rv.steps || []) for (const f of s.flags || []) flagLines.push(`step ${s.uid} (${s.actor || '?'} ${s.action || '?'}): [${f.level}] ${f.msg}`);
    for (const r of rv.reactions || []) for (const f of r.flags || []) flagLines.push(`reaction ${r.uid} (${r.actor || '?'} ${r.trigger || '?'}): [${f.level}] ${f.msg}`);
    return `
      <div class="gc-small">Read as: <b>${esc(rv.format || (rv.raw ? '?' : 'nothing (no reply)'))}</b> · narration ${rv.narration ? `${rv.narration.length} chars` : 'empty'} · ${rv.steps.length} step(s) · ${rv.reactions.length} reaction(s) · ${rv.unparsed?.length || 0} line(s) not understood · ${rv.blocking ? 'blocked' : 'not blocked'}</div>
      <div class="gc-sub">Steps</div>${pre(JSON.stringify((rv.steps || []).map(({ flags, ...s }) => s), null, 2))}
      <div class="gc-sub">Reactions</div>${pre(JSON.stringify((rv.reactions || []).map(({ flags, ...r }) => r), null, 2))}
      <div class="gc-sub">Lines not understood</div>${pre((rv.unparsed || []).join('\n') || '(none)')}
      <div class="gc-sub">Validation flags</div>${pre(flagLines.join('\n') || '(none)')}`;
}

function networkBlock(e) {
    if (!e.network?.length) return `<div class="gc-muted gc-small">${e.pending ? 'Waiting…' : 'No request to SillyTavern\'s /api/ was seen during this call.'}</div>`;
    return e.network.map((n, i) => `
      <div class="gc-debug-net">
        <div class="gc-small"><b>#${i + 1} ${esc(n.method)} ${esc(n.url)}</b> → ${n.networkError ? `network error: ${esc(n.networkError)}` : n.status === undefined ? 'waiting…' : `HTTP ${esc(n.status)} ${esc(n.statusText || '')}`}</div>
        <div class="gc-sub">Request body (sent to the server)</div>${pre(n.requestBody || '(empty)')}
        <div class="gc-sub">Response body (raw, from the server)</div>${pre(n.responseBody ?? '(none yet)')}
      </div>`).join('');
}

/** The debug panel. Empty string when Debug is off in settings. */
export function debugView(st, ui) {
    if (!debugOn()) return '';
    const e = lastDebugEntry();
    const head = `
      <div class="gc-row-end gc-debug-head">
        <b class="gc-grow">${icon('bug')} Debug · last LLM call${e ? ` <span class="gc-muted gc-small">${esc(e.time)}${e.ms !== undefined ? ` · ${e.ms} ms` : ''} · ${debugEntries().length} logged</span>` : ''}</b>
        ${button('dbg-copy', `${icon('copy')} Copy`, { cls: 'gc-btn-small', title: 'Copy the whole log entry as JSON (paste it when asking for help)', disabled: !e })}
        ${button('dbg-download', `${icon('download')} Save`, { cls: 'gc-btn-small', title: 'Download all logged calls as a JSON file', disabled: !e })}
        ${button('dbg-clear', `${icon('trash')} Clear`, { cls: 'gc-btn-small', disabled: !e })}
      </div>`;
    const fightBlocks = `
        ${section('sheets', `Combatants: full stat sheets (${st.combatants.length})`, sheetsBlock(st), ui)}
        ${section('rolls', `Combat rolls: ${rollLog().length} logged, by combatant`, rollsBlock(ui), ui)}`;
    if (!e) return `<section class="gc-debug">${head}<div class="gc-muted gc-small">No LLM call logged yet. Press Next turn or Ask again.</div>${section('parse', 'Parse (current reply)', parseBlock(st), ui)}${fightBlocks}</section>`;

    const status = e.pending ? `${icon('spinner fa-spin')} waiting for the reply…`
        : e.error ? `<span class="gc-warn-text">${icon('triangle-exclamation')} ${esc(e.error.message)}</span> <span class="gc-muted">(${esc(e.error.where || '')})</span>`
            : `${icon('check')} reply received (${esc(String(e.response?.value ?? '').length)} chars)`;
    const hints = diagnose(e, st);
    return `
      <section class="gc-debug">
        ${head}
        <div class="gc-small">Status: ${status}</div>
        ${hints.length ? `<div class="gc-flag gc-flag-warn gc-debug-hints">${icon('lightbulb')}<ul>${hints.map(h => `<li>${esc(h)}</li>`).join('')}</ul></div>` : ''}
        ${section('conn', 'Connection (which API / model SillyTavern uses)', pre(JSON.stringify(e.connection || {}, null, 2)), ui)}
        ${section('call', 'Call', pre(JSON.stringify({ purpose: e.purpose, call: e.call, systemPromptSource: e.systemPromptSource }, null, 2)), ui)}
        ${section('sys', `System prompt (${(e.systemPrompt || '').length} chars)`, pre(e.systemPrompt), ui)}
        ${section('prompt', `Prompt (${(e.prompt || '').length} chars)`, pre(e.prompt), ui)}
        ${section('net', `Network (${e.network?.length || 0} request(s): endpoint, params, raw server reply)`, networkBlock(e), ui)}
        ${section('ret', 'Value returned by generateRaw', e.response ? pre(`type: ${e.response.type}\n\n${e.response.value}`) : '<div class="gc-muted gc-small">Nothing returned.</div>', ui)}
        ${e.error ? section('err', 'Error', pre(`${e.error.message}\n\n${e.error.stack || ''}`), ui) : ''}
        ${section('parse', 'Parse (current reply)', parseBlock(st), ui)}
        ${fightBlocks}
      </section>`;
}

const sgn = (n) => (n > 0 ? `+${n}` : `${n}`);
const pct = (x) => `${Math.round(x * 100)}%`;

/** Everything the engine uses for each combatant, with condition modifiers applied. */
function sheetsBlock(st) {
    const p = packOf(st);
    const sys = `Game system: ${p.name} · ${p.dice.pool || p.dice.kinds ? `${diceLabel(p)} vs ${p.labels.target}` : p.test === 'under' ? `${diceLabel(p)} at or under the value` : `${diceLabel(p)} + bonus vs ${p.labels.target}`} · ${p.defense.model === 'passive' ? `attacks vs ${p.defense.passiveName}` : `defense rolls (${p.defense.names.join(', ')})${p.defense.model === 'opposed' ? ' against the attack roll' : ''}`} · armor ${p.armor === 'reduce' ? 'reduces damage' : `adds to ${p.defense.passiveName}`}`;
    return pre(sys) + st.combatants.map(c => {
        const mods = ['attack', 'defense', 'skill', 'resist'].map(k => [k, condMod(c, k)]).filter(([, v]) => v);
        const dmod = condMod(c, 'defense');
        const lines = [
            `${c.id} (${c.name}) · side ${c.side}${c.role ? ` / ${c.role}` : ''} · played by ${c.controller === 'user' ? 'you' : 'the LLM'} · ${c.status}${c.acted ? ' · acted' : ''}`,
            `HP ${c.hp}/${c.maxHp} · ${fpText(st.rules, c)}${countsUp(st.rules, c.fpName || 'FP', c) ? ` (left ${c.fp})` : ''} · Move ${c.move} (now ${effMove(c)}) · DR ${c.dr} (now ${effDr(c)})${p.defense.model === 'passive' ? ` · ${p.defense.passiveName} ${defenseNumber(st, c)}${Number.isFinite(Number(c.ac)) && c.ac !== null ? '' : ' (worked out)'}` : ''} · pos ${c.pos} yd${c.aimed ? ' · aimed' : ''}`,
            `attributes: ${attrRoles(p).map(r => `${attrName(c, r, p)} ${attrValue(c, r)}${c.stats?.[r] === undefined ? '*' : ''}`).join(' · ')}  (* = not on the sheet: from a skill of that name, or 10)`,
            `condition modifiers: ${mods.length ? mods.map(([k, v]) => `${k} ${sgn(v)}`).join(', ') : 'none'}`,
            `conditions: ${[...conditions(c).map(conditionText), ...liveConditionTexts(c)].join(', ') || 'none'}`,
            'weapons and abilities:',
            ...(c.weapons.length ? c.weapons.map(w => `  ${w.name} · ${p.labels.value} ${valueText(st, w.skill)}${condMod(c, 'attack') ? ` (now ${valueText(st, w.skill + condMod(c, 'attack'))})` : ''} · ${describeWeapon(w)}${w.ability ? ` · aim ${w.aim || '?'}, use ${w.use || '?'}${w.resist ? `, resisted by ${w.resist}` : ''}` : ''}`) : ['  (none)']),
            p.defense.model === 'passive' ? `defense: no defense rolls; attacks must reach ${p.defense.passiveName} ${defenseNumber(st, c)}` : `defenses: ${c.defenses.length ? c.defenses.map(d => `${d.name} ${d.value}${dmod ? ` (now ${d.value + dmod})` : ''} · succeeds ${pct(chanceOf(st, d.value + dmod))} of the time`).join('; ') : 'none (attacks always land)'}`,
            `dropped weapons: ${(c.disarmed || []).map(x => x.weapon.name).join(', ') || 'none'}`,
            `skills: ${(c.skills || []).map(k => `${k.name} ${k.value}`).join(', ') || 'none'}`,
        ];
        return pre(lines.join('\n'));
    }).join('');
}

/** Every combat roll, grouped by combatant and kind, with how often it succeeded vs how often it should. */
function rollsBlock(ui) {
    const list = rollLog();
    if (!list.length) return '<div class="gc-muted gc-small">No rolls yet. Rolls are recorded while Debug is on.</div>';
    const rows = rollStats(list).map(g => {
        const off = g.n >= 8 && Math.abs(g.ok - g.expected) > 2.5 * Math.sqrt(g.variance || 1);
        return `<tr${off ? ' class="gc-debug-odd"' : ''}><td>${esc(g.who)}</td><td>${esc(g.kind)}</td><td class="gc-num-r">${g.n}</td><td class="gc-num-r">${g.ok} (${pct(g.ok / g.n)})</td><td class="gc-num-r">${g.expected.toFixed(1)} (${pct(g.expected / g.n)})</td><td class="gc-num-r">${g.longest} ${g.longestOk ? 'successes' : 'failures'}</td></tr>`;
    }).join('');
    const recent = list.slice(-200).map(r => `R${r.round} · ${r.who} ${r.what}: ${r.dice.join('+')}${r.test === 'over' && r.value ? `${r.value > 0 ? '+' : ''}${r.value}` : ''}=${r.total} vs ${r.vs ? `${r.vs} ` : ''}${r.target} → ${r.crit ? `critical ${r.crit}` : r.success ? `success by ${r.margin}` : `failure by ${-r.margin}`} (chance ${pct(Number.isFinite(r.chance) ? r.chance : chance(r.target))})`).join('\n');
    return `
      <div class="gc-muted gc-small">Expected = the sum of each roll's chance, worked out from the game system's dice. Rows far from expected over many rolls are marked.</div>
      <div class="gc-debug-scroll"><table class="gc-debug-table">
        <thead><tr><th>Who</th><th>Kind</th><th>Rolls</th><th>Succeeded</th><th>Expected</th><th>Longest run</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="gc-row-end">${button('dbg-copy-rolls', `${icon('copy')} Copy all rolls`, { cls: 'gc-btn-small' })}${button('dbg-clear-rolls', `${icon('trash')} Clear rolls`, { cls: 'gc-btn-small' })}</div>
      <div class="gc-sub">Last ${Math.min(200, list.length)} rolls</div>${pre(recent)}`;
}

// Debug panel smoke test: node tests/debug.smoke.mjs (needs jsdom)
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><body><textarea id="send_textarea"></textarea><div id="send_form"></div><div id="extensionsMenu"></div><div id="extensions_settings2"></div></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, HTMLElement: dom.window.HTMLElement });
const G = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { testRollDice } = await import(`${G}/tests/setup-system.mjs`); // Roll Dice: its system API and dice, on this window
const { BOB, SPEARMAN, ARCHER } = await import(`${G}/tests/fixtures.mjs`);

globalThis.toastr = { info() {}, warning() {}, error() {}, success() {} };
// NPC Book is required (the fight setup asks it whether a card's sheet changed since it joined the chat: API 15)
window.NPCBook = { templateChanges: () => [], getInstance: () => null, isEnemy: () => false };
let popupAnswer = 1; const popups = [];
class Popup { constructor(html) { this.dlg = document.createElement('dialog'); if (html?.nodeType) this.dlg.appendChild(html); else this.dlg.innerHTML = html; document.body.appendChild(this.dlg); popups.push(this); // the reactions step (a second popup, built as an element): accepted as it is
  if (html?.nodeType) setTimeout(() => html.querySelector('[data-rs="start"]')?.click(), 5); }
  show() { return new Promise(res => { this.complete = (r) => { this.dlg.remove(); res(r); }; setTimeout(() => { this.dlg.remove(); res(popupAnswer); }, 150); }); } }

// A fake ST server: the chat-completions endpoint answers with reasoning only and no content.
globalThis.fetch = async (url, init) => new Response(JSON.stringify({ choices: [{ message: { content: '', reasoning: 'Let me think about the goblins…' }, finish_reason: 'length' }] }), { status: 200 });
let mode = 'empty';
const meta = {};
const context = {
  chatMetadata: meta, extensionSettings: { NPC_Book_Combat: { rulesTemplates: { active: 'builtin:none', items: {} } } }, name1: 'Bob', chat: [], mainApi: 'openai', onlineStatus: 'gpt-x',
  chatCompletionSettings: { chat_completion_source: 'openrouter', reasoning_effort: 'high' }, getChatCompletionModel: () => 'gpt-x',
  saveSettingsDebounced() {}, saveMetadata() {}, setExtensionPrompt() {},
  eventSource: { on() {} }, event_types: { MESSAGE_RECEIVED: 'mr', CHAT_CHANGED: 'cc' },
  Popup, POPUP_TYPE: { CONFIRM: 2 }, POPUP_RESULT: { AFFIRMATIVE: 1, NEGATIVE: 0 },
  generateRaw: async ({ prompt, systemPrompt }) => {
    const res = await fetch('/api/backends/chat-completions/generate', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: prompt }], max_tokens: 450 }) });
    const data = await res.json();
    const msg = data.choices[0].message.content;
    if (mode === 'empty' && !msg) throw new Error('No message generated');
    return 'The goblins snarl and wait.';
  },
};
globalThis.SillyTavern = { getContext: () => context };
window.RollDice = { ...testRollDice(), setCombatActive() {}, getCharacters: () => [BOB, SPEARMAN, ARCHER], insertIntoInput() {} };

const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const $ = (s) => document.querySelector(s);
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };

await import(`${G}/index.js`);
await tick();
ok($('#gc_debug') && !$('#gc_debug').checked, 'Debug setting present, off by default');

const start = async () => {
  const { openSetup } = await import(`${G}/src/ui/setup.js`);
  const p = openSetup({ scene: 'Goblin ambush', ambush: 'enemy' }); // the enemies act first: the fight opens with an LLM call
  await tick(1);
  const dlg = popups.at(-1).dlg;
  for (const i of [1, 2]) { const cb = dlg.querySelector(`[data-i="${i}"][data-k="include"]`); cb.checked = true; cb.dispatchEvent(new window.Event('change')); }
  await p; await tick(40);
};

// Debug off: no panel
await start();
ok(!$('.gc-debug'), 'no debug panel while Debug is off');
ok(/No message generated/.test($('.gc-turn').textContent), 'error shown as before');

// Switch Debug on from the settings checkbox: panel appears at once
const cb = $('#gc_debug'); cb.checked = true; cb.dispatchEvent(new window.Event('change'));
await tick();
ok(context.extensionSettings.NPC_Book_Combat.debug === true, 'setting saved');
ok($('.gc-debug'), 'debug panel appears while open');

// Ask again with Debug on
$('[data-act="ask"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await tick(40);
const text = $('.gc-debug').textContent;
ok(/No message generated/.test(text), 'status shows the error');
ok(/chat-completions\/generate/.test(text) && /HTTP 200/.test(text), 'endpoint and status captured');
ok(/reasoning/.test(text) && /Let me think/.test(text), 'raw server reply captured');
ok(/only reasoning/.test(text) && /token limit/.test(text), 'diagnosis explains reasoning-only + cut off');
ok(/openrouter/.test(text), 'connection info shown');
ok(/\[Enemy side\]/.test(text), "prompt shown");
ok(window.CombatMode.debug.last()?.error?.message === 'No message generated', 'console API has the entry');
ok(globalThis.fetch.name !== 'wrapped', 'fetch restored after the call');

// Section stays open across redraws
const sec = $('[data-dbg="net"]'); sec.open = true; sec.dispatchEvent(new window.Event('toggle'));
$('[data-act="dbg-clear"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await tick();
ok(/No LLM call logged yet/.test($('.gc-debug').textContent), 'clear empties the log');

// Successful prose reply: parse section explains the format
mode = 'ok';
$('[data-act="ask"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await tick(40);
ok(/Read as: prose/.test($('.gc-debug').textContent), 'parse section shows prose format');
ok(/no NARRATION/.test($('.gc-debug').textContent), 'diagnosis explains missing headers');
console.log('\nALL DEBUG SMOKE CHECKS PASSED');

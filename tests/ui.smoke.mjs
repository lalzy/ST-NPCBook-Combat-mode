import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><body><textarea id="send_textarea"></textarea><div id="send_form"></div><div id="extensionsMenu"></div><div id="extensions_settings2"></div></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, HTMLElement: dom.window.HTMLElement });
const G = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { BOB, SPEARMAN, ARCHER, makeCombat } = await import(`${G}/tests/fixtures.mjs`);
const { forceDice } = await import(`${G}/src/engine/dice.js`);

const toasts = [];
globalThis.toastr = { info: (...a) => toasts.push(['info', ...a]), warning: (...a) => toasts.push(['warn', ...a]), error: (...a) => toasts.push(['err', ...a]) };
let popupAnswer = 1; let popupDelay = 15; const popups = [];
class Popup { constructor(html, type, _, opts) { this.dlg = document.createElement('dialog'); this.dlg.innerHTML = html; document.body.appendChild(this.dlg); popups.push(this); this.opts = opts; }
  show() { const ms = popupDelay; popupDelay = 15; return new Promise(res => { this.resolve = res; setTimeout(() => { this.dlg.remove(); res(popupAnswer); }, ms); }); } complete(r) { this.resolve(r); } }
const prompts = [];
const handlers = {};
const meta = {};
const context = {
  chatMetadata: meta, extensionSettings: { NPC_Book_Combat: { rules: {} } }, name1: 'Bob', chat: [],
  saveSettingsDebounced() {}, saveMetadata() {}, setExtensionPrompt() {},
  eventSource: { on: (ev, fn) => { (handlers[ev] ||= []).push(fn); } }, event_types: { MESSAGE_RECEIVED: 'mr', CHAT_CHANGED: 'cc' },
  Popup, POPUP_TYPE: { CONFIRM: 2 }, POPUP_RESULT: { AFFIRMATIVE: 1, NEGATIVE: 0 },
  generateRaw: async ({ prompt, systemPrompt }) => {
    prompts.push(prompt);
    if (/REACTIONS only/.test(prompt)) return 'NARRATION:\nSteel rings.\nREACTIONS:\n- goblin#1 if_attacked -> block shield\n- goblin#2 if_ally_down -> flee';
    return "The spearman reels. I want goblin#2 to shoot at the player with its bow, then move closer. Goblin #1 swings its axe at Bob. If Bob retreats, goblin#1 attacks him.";
  },
};
globalThis.SillyTavern = { getContext: () => context };
window.RollDice = { setCombatActive() {}, getCharacters: () => [BOB, SPEARMAN, ARCHER], insertIntoInput: (t) => { document.getElementById('send_textarea').value = t; } };

const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const $ = (s) => document.querySelector(s);
const click = (sel) => { const el = typeof sel === 'string' ? $(sel) : sel; if (!el) throw new Error('missing ' + sel); el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); };
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };

await import(`${G}/index.js`);
await tick();
ok($('#combat_mode_wand'), 'wand button mounted');
ok($('#gc_settings'), 'settings panel mounted');

// ── setup dialog: include the two goblins, start
const { openSetup } = await import(`${G}/src/ui/setup.js`);
popupDelay = 150; // the setup dialog stays open while the test ticks characters in
const setupP = openSetup({ scene: 'Goblin ambush on the forest road' });
await tick(1);
const dlg = popups.at(-1).dlg;
for (const i of [1, 2]) { const cb = dlg.querySelector(`[data-i="${i}"][data-k="include"]`); cb.checked = true; cb.dispatchEvent(new window.Event('change')); }
const pos = dlg.querySelector('[data-i="2"][data-k="pos"]'); pos.value = '30'; pos.dispatchEvent(new window.Event('change'));
await setupP; await tick();
ok($('#gc_overlay'), 'combat overlay open');
ok(document.body.classList.contains('gc-combat-active') && $('#send_textarea').disabled, 'main chat locked');
ok(meta.NPC_Book_Combat?.combatants.map(c => c.id).join() === 'bob,goblin#1,goblin#2', 'state saved to chat metadata with ids');
ok(/Acting next: the other side/.test(prompts[0]), 'opening prompt asks for reactions only');
ok($('[data-act="apply"]').textContent.includes('Start your turn'), 'review shows Start your turn');
ok($('#gc_overlay').textContent.includes('goblin#1 if attacked'.replace(' if ', ' ')) || $$len('.gc-step') >= 2, 'reactions listed');
function $$len(s) { return document.querySelectorAll(s).length; }
click('[data-act="apply"]'); await tick();
ok(meta.NPC_Book_Combat.phase === 'player', 'player phase');
ok($('.gc-reactions')?.textContent.includes('goblin#1: when attacked, blocks with shield.'), 'pre-planned reactions shown as sentences');

// ── Bob attacks goblin#1 (adjacent? no: goblin#1 starts at 20 yd) → move first
const action = $('[data-form="action"]'); action.value = 'move'; action.dispatchEvent(new window.Event('change', { bubbles: true })); await tick();
const yd = $('[data-form="yards"]'); yd.value = '5'; yd.dispatchEvent(new window.Event('change', { bubbles: true }));
click('[data-act="do"]'); await tick();
ok(meta.NPC_Book_Combat.turnLog.some(l => /bob moves 5 yd toward goblin#1 · 20 → 15/.test(l)), 'move resolved: ' + meta.NPC_Book_Combat.turnLog.at(-1));

// undo it, then hand-edit goblin#1 position to 1 and attack
click('[data-act="undo"]'); await tick();
ok(meta.NPC_Book_Combat.turnLog.length === 0 || !meta.NPC_Book_Combat.turnLog.some(l => /moves 5/.test(l)), 'undo removed the move');
const gpos = $('[data-roster="goblin#1"][data-f="pos"]'); gpos.value = '1'; gpos.dispatchEvent(new window.Event('change', { bubbles: true })); await tick();
const a2 = $('[data-form="action"]'); a2.value = 'attack'; a2.dispatchEvent(new window.Event('change', { bubbles: true })); await tick();
forceDice(3, 4, 2, 4, 5, 3, 4, 1);
click('[data-act="do"]'); await tick();
const g1 = () => meta.NPC_Book_Combat.combatants.find(c => c.id === 'goblin#1');
ok(g1().hp === 5, 'attack + pre-planned block failed + damage: goblin#1 HP ' + g1().hp);

// ── Next turn → LLM loose reply → review with flagged axe
click('[data-act="next"]'); await tick(40);
const st = meta.NPC_Book_Combat;
ok(st.phase === 'review' && st.review.next === 'enemy', 'review of enemy plan');
ok(st.review.steps.map(s => `${s.actor}:${s.action}`).join() === 'goblin#2:attack,goblin#2:move,goblin#1:attack', 'plan steps parsed: ' + st.review.steps.map(s => `${s.actor}:${s.action}`).join());
ok($('[data-act="apply"]').disabled, 'Run plan blocked by the axe');
click('[data-act="fix"]'); await tick();
ok(!$('[data-act="apply"]').disabled, 'fix applied, Run plan enabled');
ok(meta.NPC_Book_Combat.review.reactions.some(r => r.trigger === 'if_retreats' && r.action === 'attack'), 'loose reaction parsed');

// Run: bow 9 hits → Bob defends
forceDice(3, 3, 3);
click('[data-act="apply"]'); await tick();
ok(meta.NPC_Book_Combat.pending?.target === 'bob' && $('[data-act="defend"]'), 'paused for Bob\'s defense');
forceDice(2, 5, 3, /*spear*/ 3, 3, 3, /*dodge fails*/ 6, 6, 6, /*dmg*/ 4);
click(document.querySelector('[data-act="defend"][data-name="Block (Shield)"]')); await tick();
ok(meta.NPC_Book_Combat.pending?.attacker === 'goblin#1', 'goblin#2 moved after the shot; now spear attack pauses');
click(document.querySelector('[data-act="defend"][data-name="Dodge"]')); await tick();
const bob = meta.NPC_Book_Combat.combatants.find(c => c.id === 'bob');
ok(meta.NPC_Book_Combat.phase === 'enemyDone' && bob.hp === 6, `enemy turn done, Bob HP ${bob.hp}`);
ok($('#gc_overlay').textContent.includes('Enemy turn done'), 'enemy done view');

// Next → reactions → player
click('[data-act="next"]'); await tick(40);
ok(meta.NPC_Book_Combat.round === 2 && meta.NPC_Book_Combat.phase === 'review', 'round 2 review');
click('[data-act="apply"]'); await tick();

// transcript edit
click('[data-act="tr-edit"]'); await tick();
const ta = $('[data-tr="0"]'); ta.value = 'Edited narration'; click('[data-act="tr-save"]'); await tick();
ok(meta.NPC_Book_Combat.transcript[0].text === 'Edited narration', 'transcript edited');

// CHAT_CHANGED closes without losing state
handlers.cc.forEach(f => f()); await tick();
ok(!$('#gc_overlay') && !$('#send_textarea').disabled, 'chat change closes overlay and unlocks');
ok(meta.NPC_Book_Combat?.phase === 'player', 'fight still saved');
const { startOrResume } = await import(`${G}/src/ui/wandButton.js`);
startOrResume(); await tick();
ok($('#gc_overlay'), 'resumed from metadata');

// End with summary
popupAnswer = 1;
click('[data-act="end"]'); await tick(30);
ok(!$('#gc_overlay') && !meta.NPC_Book_Combat, 'combat ended and cleared');
ok(/\[Combat result/.test($('#send_textarea').value), 'summary inserted into input');
ok(toasts.filter(t => t[0] === 'err').length === 0, 'no error toasts');

// start-tag detection
context.extensionSettings.NPC_Book_Combat.autoStartCombat = false;
context.chat = [{ is_user: false, mes: 'Goblins burst out! [COMBAT START]' }];
handlers.mr.forEach(f => f(0));
ok(toasts.some(t => t[0] === 'info' && /calls for combat/.test(t[1])), 'start tag offers combat (auto-start off)');

// auto-start: the tag (any case) opens the setup at once
context.extensionSettings.NPC_Book_Combat.autoStartCombat = true;
const before = popups.length;
context.chat = [{ is_user: false, mes: 'Goblins burst out! [combat  start]' }];
handlers.mr.forEach(f => f(0));
await tick(30);
ok(popups.length > before && /Set up the fight/.test(popups.at(-1).dlg.innerHTML), 'start tag opens the fight setup (auto-start)');
console.log('\nALL UI SMOKE CHECKS PASSED');

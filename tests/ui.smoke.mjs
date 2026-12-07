import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><body><textarea id="send_textarea"></textarea><div id="send_form"></div><div id="extensionsMenu"></div><div id="extensions_settings2"></div></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, HTMLElement: dom.window.HTMLElement });
const G = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { testRollDice } = await import(`${G}/tests/setup-system.mjs`); // Roll Dice: its system API and dice, on this window
const { BOB, SPEARMAN, ARCHER, makeCombat } = await import(`${G}/tests/fixtures.mjs`);
const { forceDice, clearForcedDice } = await import(`${G}/tests/setup-system.mjs`);

const toasts = [];
globalThis.toastr = { info: (...a) => toasts.push(['info', ...a]), warning: (...a) => toasts.push(['warn', ...a]), error: (...a) => toasts.push(['err', ...a]), success: (...a) => toasts.push(['ok', ...a]) };
// NPC Book is required (the fight setup asks it whether a card's sheet changed since it joined the chat: API 15)
// and its chat copies hold each goblin's reaction table, which the reactions step loads
const TABLES = {
  gob_spear: { list: [{ trigger: 'if_attacked', action: 'block (shield)' }] },
  gob_bow: { list: [{ trigger: 'if_ally_down', action: 'flee' }] },
};
const { fakeNpcBook } = await import(`${G}/tests/fixtures/npcbook.mjs`);
window.NPCBook = fakeNpcBook({ templateChanges: () => [], getInstance: () => null, isEnemy: (id) => id.startsWith('gob'), getExtData: (id) => TABLES[id] ?? null, setExtData() {}, getSettings: () => ({ enabled: false }), getScene: () => null, resolveNpc: (ref) => (['gob_spear', 'gob_bow'].includes(ref) ? ref : null) });
let popupAnswer = 1; let popupDelay = 15; const popups = [];
class Popup { constructor(html, type, _, opts) { this.dlg = document.createElement('dialog'); if (html?.nodeType) this.dlg.appendChild(html); else this.dlg.innerHTML = html; document.body.appendChild(this.dlg); popups.push(this); // the reactions step (a second popup, built as an element): accepted as it is
  if (html?.nodeType) setTimeout(() => html.querySelector('[data-rs="start"]')?.click(), 5); this.opts = opts; }
  show() { const ms = popupDelay; popupDelay = 15; return new Promise(res => { this.resolve = res; setTimeout(() => { this.dlg.remove(); res(popupAnswer); }, ms); }); } complete(r) { this.dlg.remove(); this.resolve(r); } }
const prompts = [];
const sent = []; const generated = [];
const handlers = {};
const meta = {};
const context = {
  chatMetadata: meta, extensionSettings: { NPC_Book_Combat: { rules: {} } }, name1: 'Bob', chat: [],
  saveSettingsDebounced() {}, saveMetadata() {}, setExtensionPrompt() {},
  // the end-of-fight summary is sent as the user's message, then the reply is asked for
  sendMessageAsUser: async (t) => { sent.push(t); }, generate: async (type) => { generated.push(type); },
  eventSource: { on: (ev, fn) => { (handlers[ev] ||= []).push(fn); } }, event_types: { MESSAGE_RECEIVED: 'mr', CHAT_CHANGED: 'cc' },
  Popup, POPUP_TYPE: { CONFIRM: 2 }, POPUP_RESULT: { AFFIRMATIVE: 1, NEGATIVE: 0 },
  generateRaw: async ({ prompt, systemPrompt }) => {
    prompts.push(prompt);
    if (/REACTIONS only/.test(prompt)) return 'NARRATION:\nSteel rings.\nREACTIONS:\n- goblin#1 if_attacked -> block shield\n- goblin#2 if_ally_down -> flee';
    return "The spearman reels. I want goblin#2 to shoot at the player with its bow, then move closer. Goblin #1 swings its axe at Bob. If Bob retreats, goblin#1 attacks him.";
  },
};
globalThis.SillyTavern = { getContext: () => context };
window.RollDice = { ...testRollDice(), setCombatActive() {}, getCharacters: () => [BOB, SPEARMAN, ARCHER], insertIntoInput: (t) => { document.getElementById('send_textarea').value = t; } };

const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const $ = (s) => document.querySelector(s);
const click = (sel) => { const el = typeof sel === 'string' ? $(sel) : sel; if (!el) throw new Error('missing ' + sel); el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); };
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };

await import(`${G}/index.js`);
await tick();
ok($('#combat_mode_wand'), 'wand button mounted');
ok($('#gc_settings'), 'settings panel mounted');
ok($('#gc_bestiary_flush')?.textContent.includes('Flush current Bestiary'), 'Combat Mode settings: Flush current Bestiary');
ok([...document.querySelectorAll('.lbw-launch b')].some(b => b.textContent === 'Bestiary library'), 'TTRPG Rules → Libraries: the bestiary library');
{
  // flush: asks, then every kept card of the template in use goes
  const { putCard, getCard } = await import(`${G}/src/bestiary/store.js`);
  putCard({ id: 'flush_me', name: 'Flush Me', traits: {}, ext: {} });
  context.callGenericPopup = async () => 1;
  const jq = globalThis.$; globalThis.$ = () => ({ is: () => false }); // the Bestiary window is closed (SillyTavern's jQuery)
  click('#gc_bestiary_flush'); await tick();
  globalThis.$ = jq;
  ok(!getCard('flush_me'), 'flushed: the kept card is gone');
  delete context.callGenericPopup;
}

// ── setup dialog: include the two goblins, start
const { openSetup } = await import(`${G}/src/ui/setup.js`);
popupDelay = 150; // the setup dialog stays open while the test ticks characters in
const setupP = openSetup({ scene: 'Goblin ambush on the forest road' });
await tick(1);
const dlg = popups.at(-1).dlg;
for (const i of [1, 2]) { const cb = dlg.querySelector(`[data-i="${i}"][data-k="include"]`); cb.checked = true; cb.dispatchEvent(new window.Event('change')); }
const pos = dlg.querySelector('[data-i="2"][data-k="pos"]'); pos.value = '30'; pos.dispatchEvent(new window.Event('change'));
forceDice(6, 1, 1); // Core initiative (1d6 + speed): bob first, then the goblins
await setupP; await tick(); clearForcedDice();
ok($('#gc_overlay'), 'combat overlay open');
ok(document.body.classList.contains('gc-combat-active') && $('#send_textarea').disabled, 'main chat locked');
ok(meta.NPC_Book_Combat?.combatants.map(c => c.id).join() === 'bob,goblin#1,goblin#2', 'state saved to chat metadata with ids');
ok(prompts.length === 0, 'no opening LLM call: the reactions were set in the setup');
ok(meta.NPC_Book_Combat.phase === 'player', 'the fight opens on the player\'s turn');
ok(meta.NPC_Book_Combat.reactions.map(r => `${r.actor}:${r.trigger}:${r.action}`).join() === 'goblin#1:if_attacked:block (shield),goblin#2:if_ally_down:flee', 'reactions come from each goblin\'s table');
ok($('.gc-reactions')?.textContent.includes('goblin#1: when attacked, block (shield).'), 'pre-planned reactions shown as sentences');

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
ok(meta.NPC_Book_Combat.reactions.length === 2 && !meta.NPC_Book_Combat.reactions.some(r => r.trigger === 'if_retreats'), 'the reply\'s "if Bob retreats" adds no reaction: the tables hold for the whole fight');

// Run: the goblins act in turn order (goblin#1, then goblin#2). Spear 9 hits → Bob defends
forceDice(3, 3, 3);
click('[data-act="apply"]'); await tick();
ok(meta.NPC_Book_Combat.pending?.attacker === 'goblin#1' && meta.NPC_Book_Combat.pending?.target === 'bob' && $('[data-act="defend"]'), 'paused for Bob\'s defense against the spear');
forceDice(2, 5, 3, /*bow*/ 3, 3, 3);
click(document.querySelector('[data-act="defend"][data-name="Block (Shield)"]')); await tick();
ok(meta.NPC_Book_Combat.turnLog.some(l => /bob Block \(Shield\): .* success/.test(l)), 'the block stopped the spear');
ok(meta.NPC_Book_Combat.pending?.attacker === 'goblin#2', 'now the bow shot pauses');
forceDice(/*dodge fails*/ 6, 6, 6, /*dmg*/ 4);
click(document.querySelector('[data-act="defend"][data-name="Dodge"]')); await tick();
const bob = meta.NPC_Book_Combat.combatants.find(c => c.id === 'bob');
ok(meta.NPC_Book_Combat.phase === 'enemyDone' && bob.hp === 8, `enemy turn done, the arrow hit: Bob HP ${bob.hp} (1d6+1 = 5, DR 3, impaling x2)`);
ok(meta.NPC_Book_Combat.combatants.find(c => c.id === 'goblin#2').pos < 30, 'goblin#2 moved closer after the shot');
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
ok(sent.length === 1 && /\[Combat result/.test(sent[0]) && generated.join() === 'normal', 'summary sent as the user\'s message, and the reply asked for');
ok(toasts.filter(t => t[0] === 'err').length === 0, 'no error toasts');

// the story starts a fight: a "combat" block in a reply (here NPC Book is off, so Combat Mode reads the block itself)
const reply = (mes) => { context.chat = [{ is_user: false, mes }]; handlers.mr.forEach(f => f(0, 'normal')); };
const BLOCK = 'Goblins burst out!\n```json\n{"combat": {"scene": "Goblins on the road", "enemies": ["gob_spear"]}}\n```';
context.saveChat = async () => {}; context.updateMessageBlock = () => {};
context.extensionSettings.NPC_Book_Combat.autoStartCombat = false;
reply(BLOCK); await tick(30);
ok(toasts.some(t => t[0] === 'info' && /A fight broke out/.test(t[1])) && !$('#gc_overlay'), 'combat block offers the fight (auto-start off)');
ok(!/"combat"/.test(context.chat[0].mes) && context.chat[0].mes.startsWith('Goblins burst out!'), 'the block is taken out of the reply');

// auto-start: the block opens the setup at once
context.extensionSettings.NPC_Book_Combat.autoStartCombat = true;
const before = popups.length;
popupAnswer = 0;
reply(BLOCK); await tick(60);
ok(popups.length > before && /gc_scene/.test(popups.at(-1).dlg.innerHTML) && /Goblins on the road/.test(popups.at(-1).dlg.innerHTML), 'combat block opens the fight setup with its scene (auto-start)');
console.log('\nALL UI SMOKE CHECKS PASSED');

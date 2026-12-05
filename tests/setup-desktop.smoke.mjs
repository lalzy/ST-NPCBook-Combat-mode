// Fight setup, desktop design (window wider than tall) vs mobile design (taller than wide). node tests/setup-desktop.smoke.mjs (needs jsdom)
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><body><textarea id="send_textarea"></textarea><div id="send_form"></div></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, HTMLElement: dom.window.HTMLElement });
const G = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { testRollDice } = await import(`${G}/tests/setup-system.mjs`); // Roll Dice: its system API and dice, on this window
const { BOB, SPEARMAN, ARCHER } = await import(`${G}/tests/fixtures.mjs`);

globalThis.toastr = { info() {}, warning() {}, error() {}, success() {} };
// NPC Book is required (the fight setup asks it whether a card's sheet changed since it joined the chat: API 15)
window.NPCBook = { templateChanges: () => [], getInstance: () => null, isEnemy: () => false };
const popups = [];
class Popup { constructor(html) { this.dlg = document.createElement('dialog'); if (html?.nodeType) this.dlg.appendChild(html); else this.dlg.innerHTML = html; document.body.appendChild(this.dlg); popups.push(this); // the reactions step (a second popup, built as an element): accepted as it is
  if (html?.nodeType) setTimeout(() => html.querySelector('[data-rs="start"]')?.click(), 5); }
  show() { return new Promise(res => { this.complete = (r) => { this.dlg.remove(); res(r); }; }); } }
const meta = {};
globalThis.SillyTavern = { getContext: () => ({ chatMetadata: meta, extensionSettings: { NPC_Book_Combat: { rules: {} } }, name1: 'Bob', chat: [], saveSettingsDebounced() {}, saveMetadata() {},
  eventSource: { on() {} }, event_types: {}, Popup, POPUP_TYPE: { CONFIRM: 2 }, POPUP_RESULT: { AFFIRMATIVE: 1, NEGATIVE: 0 }, generateRaw: async () => 'NARRATION:\nSteel.' }) };
window.RollDice = { ...testRollDice(), setCombatActive() {}, getCharacters: () => [BOB, SPEARMAN, ARCHER, { ...SPEARMAN, key: 'w', name: 'Wolf' }] };
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const size = (w, h) => { Object.defineProperty(window, 'innerWidth', { value: w, configurable: true }); Object.defineProperty(window, 'innerHeight', { value: h, configurable: true }); window.dispatchEvent(new window.Event('resize')); };

const { openSetup } = await import(`${G}/src/ui/setup.js`);
const { closeArena } = await import(`${G}/src/ui/arena.js`);
size(1280, 720);
const done = openSetup({ scene: 'Road' });
await tick(1);
const dlg = popups.at(-1).dlg;
ok(dlg.classList.contains('gc-su-desk'), 'wide window: desktop design');
ok(/Ambush/.test(dlg.querySelector('#gc_ambush_dk').closest('label').textContent), 'Ambush selector instead of "who acts first"');
ok(dlg.querySelector('.gc-su-dkfoot #gc_allyctl_dk') && dlg.querySelector('.gc-su-dkfoot #gc_su_start'), 'Allies played by + Cancel + Start combat in the footer');
ok(/Your party: Bob/.test(dlg.querySelector('.gc-su-dkfoot [data-checks]').textContent), 'party summary in the footer');
ok(/fr\)/.test(dlg.querySelector('#gc_lanes').style.getPropertyValue('--gc-su-cols')), 'lane widths follow the card counts');
size(700, 1000);
ok(!dlg.classList.contains('gc-su-desk') && dlg.classList.contains('gc-su-portrait'), 'tall window: mobile design');
size(1280, 720);
const amb = dlg.querySelector('#gc_ambush_dk'); amb.value = 'enemy'; amb.dispatchEvent(new window.Event('change', { bubbles: true }));
ok(dlg.querySelector('#gc_ambush').value === 'enemy', 'Ambush: enemies, kept in step with the mobile Ambush selector (Core has a turn order: no "who acts first")');
const ally = dlg.querySelector('#gc_allyctl_dk'); ally.value = 'user'; ally.dispatchEvent(new window.Event('change', { bubbles: true }));
ok(dlg.querySelector('#gc_allyctl').value === 'user', 'Allies played by kept in step');
dlg.querySelector('#gc_su_start').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
await done; await tick();
ok(meta.NPC_Book_Combat?.next === 'enemy' && meta.NPC_Book_Combat.phase === 'review', 'Start combat opened the fight; the ambushing enemies act first: ' + meta.NPC_Book_Combat?.next);
closeArena({ save: false });
console.log('\nALL DESKTOP SETUP SMOKE CHECKS PASSED');

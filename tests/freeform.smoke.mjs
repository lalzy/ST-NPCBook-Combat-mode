// Free-form actions + combat roll debug: node tests/freeform.smoke.mjs (needs jsdom)
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><body><textarea id="send_textarea"></textarea><div id="send_form"></div><div id="extensionsMenu"></div><div id="extensions_settings2"></div></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, HTMLElement: dom.window.HTMLElement, CSS: { escape: (s) => s } });
const G = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { testRollDice } = await import(`${G}/tests/setup-system.mjs`); // Roll Dice: its system API and dice, on this window
const { BOB, SPEARMAN, ARCHER } = await import(`${G}/tests/fixtures.mjs`);
const { forceDice } = await import(`${G}/tests/setup-system.mjs`);

globalThis.toastr = { info() {}, warning() {}, error() {}, success() {} };
// NPC Book is required (the fight setup asks it whether a card's sheet changed since it joined the chat: API 15)
window.NPCBook = { templateChanges: () => [], getInstance: () => null, isEnemy: () => false };
const popups = [];
class Popup { constructor(html) { this.dlg = document.createElement('dialog'); if (html?.nodeType) this.dlg.appendChild(html); else this.dlg.innerHTML = html; document.body.appendChild(this.dlg); popups.push(this); // the reactions step (a second popup, built as an element): accepted as it is
  if (html?.nodeType) setTimeout(() => html.querySelector('[data-rs="start"]')?.click(), 5); }
  show() { return new Promise(res => { this.close = () => { this.dlg.remove(); res(1); }; this.complete = (r) => { this.dlg.remove(); res(r); }; }); } }
const meta = {};
const prompts = [];
const context = {
  chatMetadata: meta, extensionSettings: { NPC_Book_Combat: { debug: true, rulesTemplates: { active: 'builtin:none', items: {} } } }, name1: 'Bob', chat: [],
  saveSettingsDebounced() {}, saveMetadata() {}, setExtensionPrompt() {},
  eventSource: { on() {} }, event_types: { MESSAGE_RECEIVED: 'mr', CHAT_CHANGED: 'cc' },
  Popup, POPUP_TYPE: { CONFIRM: 2 }, POPUP_RESULT: { AFFIRMATIVE: 1, NEGATIVE: 0 },
  generateRaw: async ({ prompt, systemPrompt }) => {
    prompts.push(prompt);
    if (/A turn-based fight just ended/.test(systemPrompt)) return 'NARRATION:\nThe last goblin crumples under the blow.\nRECAP:\nBob scared one goblin into surrender and felled the other.';
    if (/Judge one free-form action/.test(prompt)) return 'INTENT: surrender\nROLL: Will\nRESIST: Will\nMODIFIER: 2\nWHY: Bob towers over it.';
    return 'NARRATION:\nThey circle.';
  },
};
globalThis.SillyTavern = { getContext: () => context };
window.RollDice = { ...testRollDice(), setCombatActive() {}, getCharacters: () => [BOB, SPEARMAN, ARCHER], insertIntoInput() {} };

const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const $ = (s) => document.querySelector(s);
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const click = (sel) => { const el = typeof sel === 'string' ? $(sel) : sel; if (!el) throw new Error('missing ' + sel); el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); };
const set = (sel, v) => { const el = $(sel); el.value = v; el.dispatchEvent(new window.Event('change', { bubbles: true })); };

await import(`${G}/index.js`);
await tick();
const { openSetup } = await import(`${G}/src/ui/setup.js`);
const p = openSetup({ scene: 'Road' });
await tick(1);
const dlg = popups.at(-1).dlg;
for (const i of [1, 2]) { const cb = dlg.querySelector(`[data-i="${i}"][data-k="include"]`); cb.checked = true; cb.dispatchEvent(new window.Event('change')); }
popups.at(-1).close(); await p; await tick(40);
const st = () => meta.NPC_Book_Combat;
ok(st().phase === 'player' && !prompts.length, 'the fight opens on the player\'s turn, with no LLM call');

// an ordinary attack, so the roll log has an attack and a defense
st().combatants.find(c => c.id === 'goblin#1').pos = 1;
set('[data-roster="goblin#1"][data-f="pos"]', '1'); await tick();
forceDice(3, 3, 3, /* goblin block */ 6, 6, 6, /* dmg */ 1, 1);
click('[data-act="do"]'); await tick();

// free-form: demand surrender from a badly hurt goblin
set('[data-roster="goblin#1"][data-f="hp"]', '1'); await tick();
set('[data-form="action"]', 'freeform'); await tick();
ok($('[data-form="text"]') && !$('[data-act="do"]'), 'free-form shows a text box instead of Do it');
$('[data-form="text"]').value = 'I demand it surrender';
click('[data-act="nar-check"]'); await tick();
ok($('.gc-ff-check') && /near death/.test($('.gc-ff-check').textContent), 'check card lists the situation');
ok($('[data-chk="intent"]').value === 'surrender' && $('[data-chk="resist"]').value === 'will', 'intent and resistance proposed');
const before = $('.gc-ff-check').textContent.match(/Roll 3d6: (\d+)/)[1];
set('[data-chk="free"]', '1'); await tick();
ok(Number($('.gc-ff-check').textContent.match(/Roll 3d6: (\d+)/)[1]) === Number(before) + 1, 'own modifier changes the target number');
click('[data-act="nar-judge"]'); await tick(40);
ok(/LLM judgement: Bob towers over it/.test($('.gc-ff-check').textContent) && $('[data-chk="roll"]').value === 'Will', 'LLM judgement applied');
ok(prompts.some(x => /\[Action\] I demand it surrender/.test(x)), 'judge prompt sent');
forceDice(1, 1, 1, /* resist */ 6, 6, 6);
click('[data-act="nar-roll"]'); await tick();
ok(st().combatants.find(c => c.id === 'goblin#1').status === 'surrendered', 'goblin surrendered');
ok(st().turnLog.some(l => /bob tries: "I demand it surrender"/.test(l)), 'logged for the narration');

// debug: stat sheets and roll stats
const dbg = $('.gc-debug').textContent;
ok(/goblin#1 \(Goblin\) · side enemy/.test(dbg) && /Block \(Shield\) 10/.test(dbg), 'stat sheets shown');
ok(/succeeds \d+% of the time/.test(dbg), 'defense chances shown');
const rows = [...document.querySelectorAll('.gc-debug-table tbody tr')].map(r => [...r.cells].map(c => c.textContent.trim()).join(' '));
ok(rows.some(r => /^bob attack 1 /.test(r)) && rows.some(r => /^goblin#1 defense 1 /.test(r)) && rows.some(r => /^bob free-form 1 /.test(r)) && rows.some(r => /^goblin#1 resist 1 /.test(r)), 'rolls grouped: ' + rows.join(' | '));
ok(window.CombatMode.debug.rolls().length === 4, 'console API has the rolls');
// improvised attack: throw a rock at goblin#2
set('[data-roster="goblin#2"][data-f="pos"]', '6'); await tick();
set('[data-form="action"]', 'freeform'); await tick();
set('[data-form="target"]', 'goblin#2'); await tick();
$('[data-form="text"]').value = 'I pick up a rock to throw at the goblin';
click('[data-act="nar-check"]'); await tick();
ok($('[data-chk="mode"]').value === 'attack' && $('[data-chk="object"]').value === 'rock' && $('[data-chk="thrown"]').value === 'yes', 'rock → improvised thrown attack');
ok(!$('[data-chk="resist"]') && /defends as usual/.test($('.gc-ff-check').textContent), 'no resistance roll: the goblin defends instead');
set('[data-chk="size"]', 'medium'); await tick();
ok($('[data-chk="size"]').value === 'medium' && Number($('[data-chk="dadd"]').value) === 0 + Math.trunc((10 - 10) / 2), 'size change recomputes damage');
set('[data-chk="mode"]', 'narrative'); await tick();
ok(!$('[data-chk="roll"]') && /Do it/.test($('[data-act="nar-roll"]').textContent), 'no-roll mode hides the dice');
set('[data-chk="mode"]', 'attack'); await tick();
forceDice(1, 1, 1, /* goblin dodge fails */ 6, 6, 6, /* damage */ 6);
click('[data-act="nar-roll"]'); await tick();
ok(st().turnLog.some(l => /improvised rock → goblin#2/.test(l)) && st().turnLog.some(l => /^Damage 1d/.test(l)), 'rock attack rolled, defended, damaged');
// the fight ends: the final turn is kept, the LLM narrates the ending, the summary has it
set('[data-roster="goblin#2"][data-f="hp"]', '-3'); await tick(60);
ok(st().phase === 'over', 'fight over');
const finalePrompt = prompts.at(-1);
ok(/\[Final turn\]/.test(finalePrompt) && /improvised rock → goblin#2/.test(finalePrompt) && /goblin#2 is down|HP -3/.test(finalePrompt), 'closing prompt has the final turn and outcome');
ok(st().finale?.status === 'done' && $('[data-fin="narration"]').value === 'The last goblin crumples under the blow.', 'closing narration shown');
ok(st().transcript.some(t => t.who === 'engine' && /improvised rock/.test(t.text)), 'final turn kept in the transcript');
const { buildSummary } = await import(`${G}/src/ui/summary.js`);
const sum = buildSummary(st());
ok(/How it ended: The last goblin crumples/.test(sum) && /What happened: Bob scared one goblin/.test(sum), 'summary uses the closing narration and recap');
// after the fight: finish off the downed goblin, end combat → it leaves NPC Book's scene
ok($('.gc-helpless') && /goblin#2/.test($('.gc-helpless').textContent), 'helpless foes listed after the fight');
click(document.querySelector('[data-act="finish"][data-id="goblin#2"]')); await tick();
ok(st().combatants.find(c => c.id === 'goblin#2').status === 'dead', 'finished off');
const markedDead = [];
window.NPCBook = { ...window.NPCBook, markDead: (k) => { markedDead.push(k); return true; } };
// End & send summary: Combat sends it as the user's message (SillyTavern fires MESSAGE_SENT) and asks for the reply
const { onMessageSent, onNpcBookMessage } = await import(`${G}/src/ui/deaths.js`);
const sent = []; let generated = 0;
context.sendMessageAsUser = async (t) => { sent.push(t); context.chat.push({ is_user: true, mes: t }); onMessageSent(context.chat.length - 1); };
context.generate = async () => { generated++; };
document.getElementById('send_textarea').value = 'my own draft';
click('[data-act="end"]'); await tick(5);
ok(popups.at(-1).dlg.textContent.includes('End combat'), 'end dialog shown');
popups.at(-1).close(); await tick(20);
ok(sent.length === 1 && /\[Combat result/.test(sent[0]) && generated === 1, 'summary sent as the user message and the reply asked for');
ok(document.getElementById('send_textarea').value === 'my own draft', 'what was typed in the message box is kept');
ok(markedDead.join() === 'gob_bow', 'dead goblin taken out of the NPC Book scene when the summary is sent: ' + markedDead.join());
ok(context.chat.at(-1).extra?.NPC_Book_Combat?.dead?.join() === 'gob_bow', 'the death is stored on the summary message');
onMessageSent(context.chat.length - 1);
ok(markedDead.length === 1, 'sending again changes nothing');
context.chat.push({ is_user: false, mes: 'The goblin lies still.' });
onNpcBookMessage({ detail: { idx: context.chat.length - 1 } });
ok(markedDead.join() === 'gob_bow,gob_bow', 'marked again on the reply to the summary');
console.log('\nALL FREE-FORM SMOKE CHECKS PASSED');

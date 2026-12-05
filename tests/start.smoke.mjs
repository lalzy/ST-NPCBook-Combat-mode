// Starting a fight from the story: a greeting's "combat" block (and alternate greetings), and the story LLM's block in a reply.
// node tests/start.smoke.mjs (needs jsdom)
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><body><textarea id="send_textarea"></textarea><div id="send_form"></div><div id="extensionsMenu"></div><div id="extensions_settings2"></div></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, HTMLElement: dom.window.HTMLElement });
const G = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { testRollDice } = await import(`${G}/tests/setup-system.mjs`); // Roll Dice: its system API and dice, on this window
const { BOB, SPEARMAN, ARCHER } = await import(`${G}/tests/fixtures.mjs`);
const { extractJsonKey, parseLenientJson, dropEmptyFences } = await import(`${G}/../NPC-Book/src/logic/json.js`);
const { slugify, uniqueId } = await import(`${G}/../NPC-Book/src/logic/text.js`);

const toasts = [];
globalThis.toastr = { info: (...a) => toasts.push(a), warning: (...a) => toasts.push(a), error: (...a) => toasts.push(a), success() {} };
const popups = [];
class Popup { constructor(html) { this.dlg = document.createElement('dialog'); this.dlg.innerHTML = html; document.body.appendChild(this.dlg); popups.push(this); }
  show() { return new Promise(res => { this.close = (v = 0) => { this.dlg.remove(); res(v); }; }); } }

// NPC Book: Tom (a friend), goblins (Bestiary), Tobb; the scene starts with Bob and Tom only
const TOM = { ...SPEARMAN, key: 'npcbook:tom', name: 'Tom' };
const TOBB = { key: 'npcbook:tobb', name: 'Tobb', hp: 10, combat: [] };
let scene = ['tom', 'tobb', 'gob_spear', 'gob_bow']; // NPC Book's cast (its "characters" / earlier replies)
const added = [];
const removed = [];
const exts = {};
window.NPCBook = {
  util: { extractJsonKey, parseJson: parseLenientJson, dropEmptyFences, slugify, uniqueId },
  registerExtension: (d) => { exts[d.id] = d; },
  getSettings: () => ({ enabled: true }),
  isIdTaken: (id) => ['tom', 'tobb'].includes(id), // NPC Book's own NPC Library
  isEnemy: (k) => /^gob/.test(k), getInstance: () => null, templateChanges: () => [],
  getScene: () => ({ roster: scene.map(id => ({ id, name: id })) }),
  resolveNpc: (ref) => ({ tom: 'tom', goblin: 'gob_spear', 'goblin archer': 'gob_bow', tobb: 'tobb' })[String(ref).toLowerCase()] ?? (bestiaryCards()[ref] ? ref : null),
  addToScene: (id) => { added.push(id); scene.push(id); },
  removeFromScene: (id) => { removed.push(id); scene = scene.filter(x => x !== id); },
};
const ROSTER = { tom: TOM, tobb: TOBB, gob_spear: SPEARMAN, gob_bow: ARCHER };
const bestiaryCards = () => context.extensionSettings.NPC_Book_Combat.bestiaryBy?.['builtin:core'] || {};
const charOf = (id) => ROSTER[id] || { ...SPEARMAN, key: `npcbook:${id}`, name: bestiaryCards()[id]?.name || id };
const listeners = {};
const meta = {};
const context = {
  chatMetadata: meta, extensionSettings: { NPC_Book_Combat: { rules: {} } }, name1: 'Bob', chat: [],
  getCurrentChatId: () => 'c1', saveSettingsDebounced() {}, saveMetadata() {}, saveMetadataDebounced() {}, saveChat: async () => {}, updateMessageBlock() {}, setExtensionPrompt: (k, t) => { context.prompt = t; },
  eventSource: { on: (e, f) => { (listeners[e] ||= []).push(f); } },
  event_types: { MESSAGE_RECEIVED: 'mr', CHAT_CHANGED: 'cc', MESSAGE_SWIPED: 'ms', MESSAGE_EDITED: 'me' },
  Popup, POPUP_TYPE: { CONFIRM: 2 }, POPUP_RESULT: { AFFIRMATIVE: 1, NEGATIVE: 0 },
};
const emit = (e, ...a) => (listeners[e] || []).forEach(f => f(...a));
globalThis.SillyTavern = { getContext: () => context };
globalThis.$ = () => ({ is: () => false }); // jQuery: the Bestiary window is closed
window.RollDice = { ...testRollDice(), setCombatActive() {}, getCharacters: () => [BOB, ...scene.map(charOf)], insertIntoInput() {} };

const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const lane = (dlg, side) => dlg.querySelector(`[data-lane="${side}"]`).textContent;

await import(`${G}/index.js`);
await tick();
ok(exts.NPC_Book_Combat_start?.transformReply, 'registered with NPC Book to read replies');
ok(/"combat"/.test(context.prompt) && !/COMBAT START/.test(context.prompt), 'the story LLM is told to write a "combat" block');

// ── a chat that starts with a fight; the alternate greeting has a different one
const g1 = 'Goblins burst from the trees!\n```json\n{\n  "characters": [{"id": "tom"}],\n  "combat": {"enemies": [{"id": "goblin", "count": 2, "at": 12}], "allies": ["tom"], "out": ["tobb"], "ambush": "enemy", "countdowns": [{"in": 4, "text": "the bridge falls", "end": true}]}\n}\n```';
// the alternate greeting: "combat" written before the Bestiary's "enemies"; Grogg is not in the Bestiary yet
const g2 = 'An archer on the wall, and Grogg.\n```json\n{\n  "combat": {"enemies": ["Goblin archer", {"id": "grogg#1", "at": 8}]},\n  "enemies": [{"id": "grogg#1", "name": "Grogg the Ogre", "traits": {"race": "ogre"}, "ext": {"NPC_Book_character_sheet": {"enabled": true}}}]\n}\n```';
context.chat = [{ is_user: false, mes: g1, swipes: [g1, g2], swipe_id: 0, swipe_info: [{}, {}], extra: {} }];
emit('cc');
await tick(400);
let dlg = popups.at(-1)?.dlg;
ok(dlg, 'the setup opens at the chat start');
ok(context.chat[0].mes.includes('"characters"') && !context.chat[0].mes.includes('"combat"'), 'only "combat" left the greeting; "characters" stays for NPC Book');
ok(!context.chat[0].swipes[1].includes('"combat"') && !context.chat[0].swipes[1].includes('"enemies"') && !context.chat[0].swipes[1].includes('```'), 'the alternate greeting\'s keys were read too, its block and fence gone');
const grogg = bestiaryCards().grogg_1;
ok(grogg?.name === 'Grogg the Ogre' && grogg.kind === 'enemy' && grogg.kept && grogg.ext?.NPC_Book_character_sheet?.enabled, 'Grogg made in the Bestiary from the "enemies" entry (id grogg#1 → grogg_1)');
ok(!added.includes('grogg_1'), 'Grogg is not attached while the first greeting is shown');
ok(/Goblin/.test(lane(dlg, 'enemy')) && /×2/.test(lane(dlg, 'enemy')) && /the story set it/.test(lane(dlg, 'enemy')), 'goblin ×2 an enemy, set by the story');
ok(/start 12 yd/.test(lane(dlg, 'enemy')), 'the goblins start at 12 yd');
ok(/Tom/.test(lane(dlg, 'ally')), 'Tom an ally');
ok(/Tobb/.test(lane(dlg, 'neutral')), 'Tobb left out');
ok((dlg.querySelector('#gc_ambush_dk')?.value) === 'enemy', 'enemies ambush');
ok(/the bridge falls in 4 \(ends the fight\)/.test(dlg.querySelector('#gc_checks').textContent), 'the countdown is set');
emit('cc'); await tick(400);
ok(popups.filter(p => p.dlg.isConnected).length === 1, 'no second setup while one is open');
popups.at(-1).close(0); await tick(40);

// swipe to the alternate greeting: its own fight
context.chat[0].swipe_id = 1; context.chat[0].mes = context.chat[0].swipes[1];
emit('ms', 0); await tick(400);
dlg = popups.at(-1).dlg;
ok(/Goblin/.test(lane(dlg, 'enemy')), 'the alternate greeting\'s archer is the enemy');
ok(added.includes('grogg_1') && /Grogg the Ogre/.test(lane(dlg, 'enemy')) && /start 8 yd/.test(lane(dlg, 'enemy')), 'the "enemies" entry attached Grogg; "combat" puts grogg#1 in the enemy lane at 8 yd');
popups.at(-1).close(0); await tick(40);
context.chat[0].swipe_id = 0; context.chat[0].mes = context.chat[0].swipes[0];
emit('ms', 0); await tick(400);
ok(removed.includes('grogg_1') && !scene.includes('grogg_1'), 'swiping back takes the other greeting\'s Grogg out of the scene');
ok(Object.keys(bestiaryCards()).length === 1, 'Grogg made once');
popups.at(-1).close(0); await tick(40);

// after your first message the greeting no longer starts a fight
context.chat.push({ is_user: true, mes: 'hi' });
const before = popups.length;
emit('cc'); await tick(400);
ok(popups.length === before, 'no greeting fight once you have written');

// ── the story LLM starts a fight in a reply: NPC Book hands the reply over (transformReply), then announces it
const reply = 'He draws steel and charges!\n```json\n{"combat": {"enemies": ["goblin"], "ambush": "player"}}\n```\n<npcs>[]</npcs>';
context.chat.push({ is_user: false, mes: reply, swipes: [reply], swipe_id: 0, swipe_info: [{}], extra: {} });
const idx = context.chat.length - 1;
emit('mr', idx, 'normal');
const out = exts.NPC_Book_Combat_start.transformReply(reply, { messageIndex: idx, swipeId: 0 });
ok(typeof out === 'string' && !out.includes('"combat"') && out.includes('<npcs>'), 'the block leaves the reply before NPC Book reads it');
context.chat[idx].mes = out;
document.dispatchEvent(new CustomEvent('npcbook:message', { detail: { idx } }));
await tick(60);
dlg = popups.at(-1).dlg;
ok(popups.length === before + 1 && /Goblin/.test(lane(dlg, 'enemy')), 'the reply opens the setup with the goblin');
ok(dlg.querySelector('#gc_ambush_dk')?.value === 'player', 'your side ambushes');
ok(/He draws steel/.test(dlg.querySelector('#gc_scene').value), 'the reply is the scene');
popups.at(-1).close(0); await tick(40);

// a reply without a block does nothing
context.chat.push({ is_user: false, mes: 'They talk.', extra: {} });
emit('mr', context.chat.length - 1, 'normal'); await tick(60);
ok(popups.length === before + 1, 'no fight without a block');
console.log('start smoke: all ok');
process.exit(0);

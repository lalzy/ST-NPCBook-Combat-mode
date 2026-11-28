// Fight setup smoke test: sides, LLM guesses, overrides, memory, allies, characters left out and countdowns. node tests/setup.smoke.mjs (needs jsdom)
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><body><textarea id="send_textarea"></textarea><div id="send_form"></div><div id="extensionsMenu"></div><div id="extensions_settings2"></div></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, HTMLElement: dom.window.HTMLElement });
const G = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { BOB, SPEARMAN, ARCHER } = await import(`${G}/tests/fixtures.mjs`);

const toasts = [];
globalThis.toastr = { info() {}, warning: (...a) => toasts.push(a), error: (...a) => toasts.push(a), success() {} };
let popupAnswer = 1; const popups = [];
class Popup { constructor(html) { this.dlg = document.createElement('dialog'); this.dlg.innerHTML = html; document.body.appendChild(this.dlg); popups.push(this); }
  show() { return new Promise(res => { this.close = () => { this.dlg.remove(); res(popupAnswer); }; }); } }

// NPC Book: Mira is a companion wrongly guessed as enemy (role raider); Tobb is a farmer flagged enemy: false
const MIRA = { ...SPEARMAN, key: 'npcbook:mira', name: 'Mira' };
const TOBB = { key: 'npcbook:tobb', name: 'Tobb', hp: 10, combat: [] };
// NPC Book is asked with its own ids (Roll Dice's key without the "npcbook:" source prefix)
window.NPCBook = { isEnemy: () => false, getInstance: (k) => ({ 'mira': { traits: { role: 'raider' } }, 'tobb': { enemy: false }, 'gob_spear': { enemy: true }, 'gob_bow': { enemy: true } })[k] || null };
const prompts = [];
const meta = {};
const context = {
  chatMetadata: meta, extensionSettings: { NPC_Book_Combat: { rules: {} } }, name1: 'Bob', chat: [],
  saveSettingsDebounced() {}, saveMetadata() {}, setExtensionPrompt() {},
  eventSource: { on() {} }, event_types: { MESSAGE_RECEIVED: 'mr', CHAT_CHANGED: 'cc' },
  Popup, POPUP_TYPE: { CONFIRM: 2 }, POPUP_RESULT: { AFFIRMATIVE: 1, NEGATIVE: 0 },
  generateRaw: async ({ prompt }) => { prompts.push(prompt); return 'NARRATION:\nSteel.\nPLAN:\n- mira attack bob\nREACTIONS:\n- goblin#1 if_attacked -> dodge'; },
};
globalThis.SillyTavern = { getContext: () => context };
window.RollDice = { setCombatActive() {}, getCharacters: () => [BOB, MIRA, SPEARMAN, ARCHER, TOBB], insertIntoInput() {} };

const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };
const ev = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true }));
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

await import(`${G}/index.js`);
await tick();
const { openSetup } = await import(`${G}/src/ui/setup.js`);
const { closeArena } = await import(`${G}/src/ui/arena.js`);
const lane = (dlg, side) => dlg.querySelector(`[data-lane="${side}"]`).textContent;

// ── first fight
let p = openSetup({ scene: 'Goblins on the road', include: (ch) => ch.key !== 'npcbook:tobb', countdowns: [{ text: 'the guards arrive', turns: 3, end: true }] });
await tick(1);
let dlg = popups.at(-1).dlg;
ok(/Bob/.test(lane(dlg, 'party')), 'Bob in party (persona)');
ok(/Mira/.test(lane(dlg, 'enemy')) && /guessed from raider/.test(lane(dlg, 'enemy')), 'Mira guessed enemy from role, with the reason');
ok(/Goblin/.test(lane(dlg, 'enemy')) && /marked it "enemy"/.test(lane(dlg, 'enemy')), 'goblins enemy from the LLM flag');
ok(/Tobb/.test(lane(dlg, 'neutral')), 'Tobb left out of the fight (enemy: false)');
ok(/Mira is an enemy only by guess/.test(dlg.querySelector('#gc_checks').textContent), 'weak guess flagged in checks');

click(dlg.querySelector('[data-side="ally"][data-i="1"]'));
ok(/Mira/.test(lane(dlg, 'ally')) && /changed/.test(lane(dlg, 'ally')), 'Mira moved to allies, marked changed');
const rem = dlg.querySelector('[data-k="remember"][data-i="1"]'); rem.checked = true; ev(rem, 'change');
ok(!dlg.querySelector('[data-k="include"][data-i="4"]'), 'a character left out has no "In this fight" box');
ok(/Countdowns: the guards arrive in 3 \(ends the fight\)/.test(dlg.querySelector('#gc_checks').textContent), 'the LLM\'s countdown listed in checks');
popups.at(-1).close(); await p; await tick(40);

const st = meta.NPC_Book_Combat;
ok(st && st.combatants.map(c => `${c.id}:${c.side}:${c.role}:${c.controller}`).join() === 'bob:player:party:user,mira:player:ally:llm,goblin#1:enemy:enemy:llm,goblin#2:enemy:enemy:llm', 'combatants: ' + st?.combatants.map(c => `${c.id}:${c.side}:${c.role}:${c.controller}`).join());
ok(!('bystanders' in st) && !st.combatants.some(c => c.name === 'Tobb'), 'a character left out is not in the fight at all');
ok(st.countdowns.length === 1 && st.countdowns[0].left === 3 && st.countdowns[0].effect.endFight, 'countdown started: ' + JSON.stringify(st.countdowns));
ok(context.extensionSettings.NPC_Book_Combat.sideMemory['npcbook:mira'] === 'ally', 'Mira\'s side remembered');
ok(/mira \(Mira\) · YOURS · ALLY of the player/.test(prompts[0]) && !/Tobb/.test(prompts[0]) && /\[Countdowns\] the guards arrive in 3 rounds \(the fight ends then\)/.test(prompts[0]), 'prompt marks the ally and the countdown, and leaves Tobb out');
ok(/\[Player's side\][^\n]*\n- bob \(Bob\) · the player acts/.test(prompts[0]), 'party listed under the player\'s side');

// ally told to attack the party is blocked, with a fix
const { setReview } = await import(`${G}/src/engine/turns.js`);
const { parseReply } = await import(`${G}/src/llm/parse.js`);
const { validateReview } = await import(`${G}/src/engine/validate.js`);
const s2 = JSON.parse(JSON.stringify(st)); s2.next = 'enemy';
const rv = validateReview(s2, parseReply('PLAN:\n- mira attack bob', s2));
ok(rv.steps[0].target !== 'bob', 'parser never aims an ally at the party: ' + rv.steps[0].target);
rv.steps[0].target = 'bob'; // picked by hand in the review
validateReview(s2, rv);
ok(rv.blocking && rv.steps[0].flags.some(f => /own side/.test(f.msg) && f.fix?.value?.startsWith('goblin')), 'ally attacking the party is blocked, fix targets a goblin');
// reactions written for the player's own side: "user", {{user}} and the persona name all mean Bob; set aside, not blocking
const { reactionSentence } = await import(`${G}/src/engine/turns.js`);
const rr = validateReview(s2, parseReply('NARRATION:\nGo.\nREACTIONS:\n- user if_attacked -> dodge\n- {{user}} if_attacked -> block\n- Bob if_retreats -> attack\n- mira if_attacked -> dodge', s2));
ok(rr.reactions.slice(0, 3).every(r => r.actor === 'bob' && !r.target && r.off && r.ownSide), 'user / {{user}} / persona name resolve to bob: ' + JSON.stringify(rr.reactions.map(r => [r.actor, r.target, r.off])));
ok(!rr.blocking && rr.reactions[0].flags[0].msg.includes('you choose their defense'), 'own-side reactions are ignored with a note, not an error');
ok(rr.reactions[3].actor === 'mira' && !rr.reactions[3].off, 'ally reaction kept');
ok(reactionSentence(rr.reactions[3], s2) === 'Mira: when attacked, dodges.', 'sentence: ' + reactionSentence(rr.reactions[3], s2));
ok(reactionSentence({ actor: 'goblin#1', trigger: 'if_retreats', target: 'bob', action: 'attack', arg: 'spear' }, s2) === 'goblin#1: when Bob backs away, attacks with spear.', 'sentence with target and weapon');
closeArena({ save: false }); delete meta.NPC_Book_Combat;

// ── second fight: Mira starts as an ally (remembered); nobody in the party blocks the start
p = openSetup({ scene: 'Again' });
await tick(1);
dlg = popups.at(-1).dlg;
ok(/Mira/.test(lane(dlg, 'ally')) && /remembered/.test(lane(dlg, 'ally')), 'Mira remembered as ally next time');
const bob = dlg.querySelector('[data-k="include"][data-i="0"]'); bob.checked = false; ev(bob, 'change');
ok(/Nobody in your party/.test(dlg.querySelector('#gc_checks').textContent), 'empty party shown as a problem');
popups.at(-1).close(); await p; await tick(20);
ok(!meta.NPC_Book_Combat && toasts.some(t => /at least one character in your party/.test(t[0])), 'start refused without a party');
console.log('\nALL SETUP SMOKE CHECKS PASSED');

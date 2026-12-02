// Desktop / browser design: the battle board with several PCs, allies and enemies. Phone design: unchanged views.
import { packFor } from '../src/engine/system.js';
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<!doctype html><body><textarea id="send_textarea"></textarea><div id="send_form"></div></body>', { url: 'http://localhost/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, HTMLElement: dom.window.HTMLElement });
const G = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const { BOB, MAGE, SPEARMAN, ARCHER } = await import(`${G}/tests/fixtures.mjs`);

let phone = false;
window.matchMedia = (q) => ({ matches: phone && q.includes('max-width: 600px') });
globalThis.toastr = { info() {}, warning() {}, error() {}, success() {} };
const meta = {};
globalThis.SillyTavern = { getContext: () => ({ chatMetadata: meta, extensionSettings: {}, name1: 'Bob', chat: [], saveSettingsDebounced() {}, saveMetadata() {}, eventSource: { on() {} }, event_types: {} }) };

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok -', msg); };

const { normalizeRules } = await import(`${G}/src/core/rules.js`);
const { buildCombatant, assignIds } = await import(`${G}/src/engine/combatants.js`);
const { createCombat } = await import(`${G}/src/engine/state.js`);
const { openArena, closeArena } = await import(`${G}/src/ui/arena.js`);
const { layoutMode } = await import(`${G}/src/ui/layout.js`);

const rules = normalizeRules({});
const entries = assignIds([
    { name: 'Bob (you)', ch: BOB, side: 'player', role: 'party', controller: 'user', pos: 0 },
    { name: 'Mira', ch: MAGE, side: 'player', role: 'party', controller: 'user', pos: 0 },
    { name: 'Ann', ch: { ...BOB, key: 'ann', name: 'Ann' }, side: 'player', role: 'party', controller: 'user', pos: 1 },
    { name: 'Roland', ch: { ...SPEARMAN, key: 'rol', name: 'Roland' }, side: 'player', role: 'ally', controller: 'llm', pos: 2 },
    { name: 'Kestrel', ch: { ...ARCHER, key: 'kes', name: 'Kestrel' }, side: 'player', role: 'ally', controller: 'llm', pos: 2 },
    { name: 'Goblin', ch: SPEARMAN, count: 6, side: 'enemy', controller: 'llm', pos: 20 },
    { name: 'Goblin', ch: ARCHER, count: 3, side: 'enemy', controller: 'llm', pos: 30 },
]);
const st = createCombat({ title: 'Big fight', scene: 'Road', combatants: entries.map(e => buildCombatant(e.ch, e, rules, packFor(rules, 'classic-3d6'))), rules, pack: packFor(rules, 'classic-3d6'), first: 'player' });
st.phase = 'player';

ok(layoutMode() === 'desktop', 'wide screen uses the desktop design');
openArena(st);
ok($('#gc_overlay').classList.contains('gc-desk'), 'overlay marked as desktop');
ok($('.gc-dk-board') && !$('.gc-main'), 'battle board drawn, not the phone layout');
ok($$('.gc-dk-lane-ours .gc-dk-party').length === 3, '3 PCs in the party group');
ok($$('.gc-dk-lane-ours .gc-dk-ally').length === 2, '2 allies in the allies group');
ok($$('.gc-dk-lane-theirs .gc-dk-enemy').length === 9, '9 enemies in the enemy lane');
ok($('.gc-dk-center .gc-turn [data-act="do"]'), 'turn controls in the centre column');
ok($('.gc-dk-log .gc-transcript'), 'transcript column');
ok($('.gc-dk-actor b')?.textContent === 'bob', 'first PC is acting');

click($('[data-act="pick-actor"][data-id="mira"]'));
ok($('[data-form="actor"]').value === 'mira' && $('.gc-dk-actor b')?.textContent === 'mira', 'Act button switches the actor');
click($('[data-act="pick-target"][data-id="goblin#4"]'));
ok($('[data-form="target"]').value === 'goblin#4' && $('.gc-dk-target b')?.textContent === 'goblin#4', 'Target button picks the target');

const hp = $('[data-roster="goblin#2"][data-f="hp"]'); hp.value = '4'; hp.dispatchEvent(new window.Event('change', { bubbles: true }));
ok(meta.NPC_Book_Combat.combatants.find(c => c.id === 'goblin#2').hp === 4, 'HP edit on a desktop card is saved');

phone = true;
window.dispatchEvent(new window.Event('resize'));
ok(!$('#gc_overlay').classList.contains('gc-desk') && $('.gc-main .gc-roster') && !$('.gc-dk-board'), 'phone width switches to the phone design');
closeArena({ save: false });
console.log('\nALL DESKTOP SMOKE CHECKS PASSED');

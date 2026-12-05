// Tests run without a browser: give the engine Roll Dice (window.RollDice: its game system API and its dice) straight
// from the sibling Roll Dice folder. The old built-in packs live on as test fixtures, found by their ids here.
// forceDice queues exact faces for the next rolls (Roll Dice rolls the rest), so a test can script a fight.
import { systemApi } from '../../RollDice/src/system/index.js';
import { normalizePack } from '../../RollDice/src/system/packs.js';
import { rollDie } from '../../RollDice/src/rolls/dice.js';
import { FIXTURE_PACKS } from '../../RollDice/tests/fixtures/packs.mjs';

const api = systemApi();
const fixture = (id) => FIXTURE_PACKS.find(p => p.id === id);
export const testSystem = {
    ...api,
    get: (id) => (fixture(id) ? normalizePack(structuredClone(fixture(id))) : api.get(id)),
    // the old default pack stays the tests' default
    active: () => normalizePack(structuredClone(fixture('generic-default'))),
    defaultPackId: () => 'generic-default',
    list: () => [...api.list(), ...FIXTURE_PACKS.map(p => ({ id: p.id, name: p.name, builtIn: false }))],
};

const BASE_CONTEXT = { extensionSettings: {}, chatMetadata: {}, chat: [], saveSettingsDebounced() {}, saveMetadata() {} };

let forced = [];
/** Queue exact die faces for the next rolls. */
export function forceDice(...faces) { forced.push(...faces.flat()); }
export function clearForcedDice() { forced = []; }

/** window.RollDice as the tests see it (a smoke test's own window gets it too). */
export const testRollDice = (extra = {}) => ({
    system: testSystem,
    rollDie: (sides) => (forced.length ? forced.shift() : rollDie(sides)),
    ...extra,
});

/** Use another system API for a while (null: back to testSystem). */
export function useSystem(s) { window.RollDice.system = s || testSystem; }

globalThis.window ??= globalThis;
// SillyTavern, as Combat Mode (and Roll Dice under it) find it: no chat open, empty settings. Tests put up their own.
globalThis.SillyTavern ??= { getContext: () => BASE_CONTEXT };
globalThis.document ??= new EventTarget();
window.RollDice = testRollDice();

// Tests run without a browser: give the engine Roll Dice's game system API straight from the sibling Roll Dice folder.
// Roll Dice ships only Blank; the old built-in packs live on as test fixtures, found by their ids here.
import { systemApi } from '../../RollDice/src/system/index.js';
import { normalizePack } from '../../RollDice/src/system/packs.js';
import { FIXTURE_PACKS } from '../../RollDice/tests/fixtures/packs.mjs';
import { setSystem } from '../src/engine/system.js';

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
setSystem(testSystem);

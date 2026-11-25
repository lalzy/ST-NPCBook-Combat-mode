// Tests run without a browser: give the engine Roll Dice's game system API straight from the sibling Roll Dice folder.
import { systemApi } from '../../RollDice/src/system/index.js';
import { setSystem } from '../src/engine/system.js';

setSystem(systemApi());

// Combat Mode – a separate combat mode for SillyTavern.
// The main chat is the story; combat runs on its own screen. You press Next turn every time.
// The LLM narrates each turn and plans the enemy side from a short list of actions.
// The engine does every roll and checks every plan against the sheets.
//
// Needs Roll Dice v3+ (for sheet sources such as NPC Book). Entry point only; see src/.

import { MODULE } from './src/core/constants.js';
import { ctx, chatMeta } from './src/core/context.js';
import { settings } from './src/core/settings.js';
import { waitForRollDice } from './src/bridge/rolldice.js';
import { mountSettingsPanel } from './src/ui/settingsPanel.js';
import { mountWandButton, startOrResume } from './src/ui/wandButton.js';
import { watchForStartTag, updateTagInstruction } from './src/ui/startDetection.js';
import { closeArena, isOpen } from './src/ui/arena.js';
import { openSetup } from './src/ui/setup.js';
import { initBestiary } from './src/bestiary/npcbook.js';
import { openBestiary } from './src/bestiary/modal.js';
import { debugEntries, lastDebugEntry, clearDebug, startRollLog, rollLog, rollStats, clearRolls } from './src/core/debug.js';
import { watchDeaths } from './src/ui/deaths.js';

(async function init() {
    if (typeof SillyTavern === 'undefined') return; // loaded outside ST (tests)
    settings();
    startRollLog(); // records combat rolls while Debug is on
    mountSettingsPanel();
    mountWandButton();
    watchForStartTag();
    watchDeaths(); // the dead leave NPC Book's scene when the combat summary is sent
    updateTagInstruction();
    initBestiary(); // Bestiary of enemies, inside NPC Book's window (needs NPC Book API 9+)

    const c = ctx();
    c.eventSource.on(c.event_types.CHAT_CHANGED, () => {
        if (isOpen()) closeArena({ save: false }); // the fight stays saved in the chat it belongs to
        const saved = chatMeta()?.[MODULE];
        if (saved?.combatants) {
            toastr.info('This chat has a fight in progress. Click to resume.', 'Combat Mode', { timeOut: 8000, onclick: startOrResume });
        }
    });

    window.CombatMode = { version: 2, open: startOrResume, setup: openSetup, openBestiary, debug: { entries: debugEntries, last: lastDebugEntry, clear: clearDebug, rolls: rollLog, rollStats, clearRolls } };

    const rd = await waitForRollDice();
    if (!rd) toastr.warning('Roll Dice isn\'t loaded. Combat Mode needs it for character sheets.', 'Combat Mode');
    else if (typeof rd.getCharacters !== 'function') toastr.warning('Update Roll Dice to version 3 or later for Combat Mode.', 'Combat Mode');
})();

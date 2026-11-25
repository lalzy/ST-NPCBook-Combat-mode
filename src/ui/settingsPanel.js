import { DEFAULT_RULES } from '../core/constants.js';
import { settings, saveSettings } from '../core/settings.js';
import { normalizeRules } from '../core/rules.js';
import { esc } from '../core/text.js';
import { DEFAULT_SYSTEM_PROMPT } from '../llm/prompt.js';
import { updateTagInstruction } from './startDetection.js';
import { bestiarySettingChanged } from '../bestiary/npcbook.js';

/** Extensions → Combat Mode drawer. */
export function mountSettingsPanel() {
    if (document.getElementById('gc_settings')) return;
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host) return;
    const s = settings();
    host.insertAdjacentHTML('beforeend', `
      <div id="gc_settings" class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>Combat Mode</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <div class="gc-settings">
          <label class="checkbox_label"><input type="checkbox" id="gc_detect"${s.detectTag ? ' checked' : ''}> React when an LLM message contains the start tag</label>
          <label class="checkbox_label"><input type="checkbox" id="gc_inject"${s.injectTagInstruction ? ' checked' : ''}> Let the chat LLM start combat: tell it to write the start tag when a fight breaks out</label>
          <label class="checkbox_label"><input type="checkbox" id="gc_auto"${s.autoStartCombat ? ' checked' : ''}> Start combat mode at once when the tag appears (enemies in the scene pre-ticked). Off: a notice you click instead</label>
          <small>The wand menu's <b>Combat mode</b> button still starts (or resumes) a fight any time.</small>
          <label>Start tag <input id="gc_tag" class="text_pole" type="text" value="${esc(s.startTag)}"></label>
          <small>Reply length: uses <b>Response (tokens)</b> from your SillyTavern connection settings. Reasoning models need room to think, so give it 2000 or more.</small>
          <label>Combat system prompt <small>(blank = built-in)</small>
            <textarea id="gc_sys" class="text_pole" rows="5" placeholder="${esc(DEFAULT_SYSTEM_PROMPT)}">${esc(s.systemPrompt)}</textarea>
          </label>
          <hr>
          <b>Bestiary</b>
          <label class="checkbox_label"><input type="checkbox" id="gc_bestiary_on"${s.bestiaryEnabled !== false ? ' checked' : ''}> Keep enemies in the Bestiary: the LLM marks new enemies / monsters with "enemy": true, and they are stored in the Bestiary instead of NPC Book's NPC Library</label>
          <label class="checkbox_label"><input type="checkbox" id="gc_bestiary_guess"${s.bestiaryGuess !== false ? ' checked' : ''}> When the LLM leaves out "enemy", guess from the new character's race / role (goblin, orc, undead, raider, bandit, attacker…)</label>
          <small>Open it with the <i class="fa-solid fa-dragon"></i> button in the NPC Book window. Needs NPC Book 2.1 (API 9) or newer.</small>
          <hr>
          <b>Debug</b>
          <label class="checkbox_label"><input type="checkbox" id="gc_debug"${s.debug ? ' checked' : ''}> Show debug panels in the combat screen: the exact prompt sent to the LLM, the endpoint and request body, the raw server reply, errors, and how the reply was parsed</label>
          <small>Kept in memory only (last 10 calls). Also in the browser console as <code>CombatMode.debug.entries()</code>.</small>
          <hr>
          <b>Rules pack</b>
          <small>The extension ships generic mechanics only. Add your table's actions and values here from your own books. It's saved in your settings, never shipped.</small>
          <textarea id="gc_rules" class="text_pole gc-mono" rows="12">${esc(JSON.stringify(s.rules, null, 2))}</textarea>
          <div class="gc-row-end">
            <div class="menu_button" id="gc_rules_reset">Reset to generic</div>
            <label class="menu_button" for="gc_rules_file">Import…</label>
            <input id="gc_rules_file" type="file" accept=".json,application/json" hidden>
            <div class="menu_button" id="gc_rules_export">Export</div>
            <div class="menu_button" id="gc_rules_apply">Apply</div>
          </div>
          <small id="gc_rules_msg"></small>
          <hr>
          <small class="gc-credit">Combat Mode is a combat screen for use with the GURPS® system. It ships no rules text or tables.</small>
          <small class="gc-credit"><p>The material presented here is my original creation, intended for use with the <a href="https://www.sjgames.com/gurps/" target="_blank" rel="noopener">GURPS</a> system from <a href="https://www.sjgames.com/" target="_blank" rel="noopener">Steve Jackson Games</a>. This material is not official and is not endorsed by Steve Jackson Games.</p>
          <p><a href="https://www.sjgames.com/gurps/" target="_blank" rel="noopener">GURPS</a> is a registered trademark of Steve Jackson Games. All rights are reserved by SJ Games. This material is used here in accordance with the SJ Games <a href="https://www.sjgames.com/general/online_policy.html" target="_blank" rel="noopener">online policy</a>.</p></small>
          </div>
        </div>
      </div>`);

    const $ = (id) => document.getElementById(id);
    const msg = (t) => { $('gc_rules_msg').textContent = t; };
    $('gc_detect').addEventListener('change', (e) => { settings().detectTag = e.target.checked; saveSettings(); updateTagInstruction(); });
    $('gc_auto').addEventListener('change', (e) => { settings().autoStartCombat = e.target.checked; saveSettings(); });
    $('gc_inject').addEventListener('change', (e) => { settings().injectTagInstruction = e.target.checked; saveSettings(); updateTagInstruction(); });
    $('gc_tag').addEventListener('change', (e) => { settings().startTag = e.target.value.trim() || '[COMBAT START]'; saveSettings(); updateTagInstruction(); });
    $('gc_bestiary_guess').addEventListener('change', (e) => { settings().bestiaryGuess = e.target.checked; saveSettings(); });
    $('gc_bestiary_on').addEventListener('change', (e) => { settings().bestiaryEnabled = e.target.checked; saveSettings(); bestiarySettingChanged(); });
    $('gc_debug').addEventListener('change', (e) => { settings().debug = e.target.checked; saveSettings(); document.dispatchEvent(new CustomEvent('gc-debug-changed')); });
    $('gc_sys').addEventListener('change', (e) => { settings().systemPrompt = e.target.value; saveSettings(); });

    const applyRules = (obj) => {
        const r = normalizeRules(obj);
        settings().rules = r;
        saveSettings();
        $('gc_rules').value = JSON.stringify(r, null, 2);
        msg(`Saved "${r.name}" with ${r.actions.length} custom action(s). New fights use it; a running fight keeps its own copy.`);
    };
    $('gc_rules_apply').addEventListener('click', () => {
        try { applyRules(JSON.parse($('gc_rules').value)); } catch (e) { msg(`Not valid JSON: ${e.message}`); }
    });
    $('gc_rules_reset').addEventListener('click', () => applyRules(DEFAULT_RULES));
    $('gc_rules_export').addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(settings().rules, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'gurps-combat-rules.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    $('gc_rules_file').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try { applyRules(JSON.parse(await file.text())); } catch (err) { msg(`Couldn't read that file: ${err.message}`); }
        e.target.value = '';
    });
}

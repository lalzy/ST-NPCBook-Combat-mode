import { effectsScopeChanged, restoreCoreEffects, hasDefaultEffects } from '../effects/library.js';
import { BUILT_INS } from '../core/builtins.js';
import { settings, saveSettings } from '../core/settings.js';
import { normalizeRules, fillRules } from '../core/rules.js';
import { formulaError } from '../core/formula.js';
import { esc } from '../core/text.js';
import { DEFAULT_SYSTEM_PROMPT } from '../llm/prompt.js';
import { updateStartInstruction } from './startDetection.js';
import { bestiarySettingChanged } from '../bestiary/npcbook.js';
import { system, diceLabel } from '../engine/system.js';
import { ctx } from '../core/context.js';
import { mountEffectsLauncher } from './effectsPanel.js';
import { mountBestiaryLauncher } from './bestiaryLibraryPanel.js';
import { flushBestiary } from '../bestiary/store.js';
import { refreshBestiary } from '../bestiary/modal.js';
import { restoreCoreCreatures, hasDefaultCreatures } from '../bestiary/library.js';

/** Rules templates in the shared shape (settings() makes them; built-ins are never stored). */
const templateStore = () => settings().rulesTemplates;

/** Formulas a fight can't read, as text lines. */
function rulesProblems(obj) {
    const saved = fillRules(obj);
    const formulas = [['downAtHp', saved.downAtHp], ['deathAtHp', saved.deathAtHp],
        ...(Array.isArray(saved.hpRolls) ? saved.hpRolls : []).flatMap((x, i) => ['below', 'every', 'mod', 'dc', 'wakeHp'].map(k => [`hpRolls[${i}].${k}`, x?.[k]]))];
    const bad = formulas.filter(([, v]) => typeof v === 'string' && formulaError(v)).map(([k, v]) => `${k} "${v}": ${formulaError(v)} (a fight uses the default there)`);
    return bad;
}

/** Extensions → NPC Book - Combat Mode drawer, and Combat Mode's tab of the TTRPG Rules drawer. */
export function mountSettingsPanel() {
    if (document.getElementById('gc_settings')) return;
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host) return;
    const s = settings();
    host.insertAdjacentHTML('beforeend', `
      <div id="gc_settings" class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b><i class="fa-solid fa-users-viewfinder"></i> NPC Book - Combat Mode</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <div class="gc-settings">
          <label class="checkbox_label"><input type="checkbox" id="gc_llmstart"${s.llmStart ? ' checked' : ''}> Let the chat LLM start combat: it writes a <code>"combat"</code> JSON block when a fight breaks out</label>
          <label class="checkbox_label"><input type="checkbox" id="gc_auto"${s.autoStartCombat ? ' checked' : ''}> Open the fight setup at once for a <code>"combat"</code> block (in a reply, or a greeting that starts with a fight). Off: a notice you click instead</label>
          <small>The wand menu's <b>Combat mode</b> button still starts (or resumes) a fight any time.</small>
          <small>Reply length: uses <b>Response (tokens)</b> from your SillyTavern connection settings. Reasoning models need room to think, so give it 2000 or more.</small>
          <label>Combat system prompt <small>(blank = built-in)</small>
            <textarea id="gc_sys" class="text_pole" rows="5" placeholder="${esc(DEFAULT_SYSTEM_PROMPT)}">${esc(s.systemPrompt)}</textarea>
          </label>
          <hr>
          <b>Bestiary</b>
          <label class="checkbox_label"><input type="checkbox" id="gc_bestiary_on"${s.bestiaryEnabled !== false ? ' checked' : ''}> Keep enemies in the Bestiary: the LLM marks new enemies / monsters with "enemy": true, and they are stored in the Bestiary instead of NPC Book's NPC Library</label>
          <label class="checkbox_label"><input type="checkbox" id="gc_bestiary_guess"${s.bestiaryGuess !== false ? ' checked' : ''}> When the LLM leaves out "enemy", guess from the new character's race / role (goblin, orc, undead, raider, bandit, attacker…)</label>
          <small>Open it with the <i class="fa-solid fa-dragon"></i> button in the NPC Book window. Needs NPC Book.</small>
          <div class="menu_button redWarningBG" id="gc_bestiary_flush" title="Delete every card kept in the Bestiary of the rules template in use (yours, the AI's, your edits of library creatures). The bestiary library's creatures stay, as the library has them."><i class="fa-solid fa-broom"></i> Flush current Bestiary</div>
          <hr>
          <b>Debug</b>
          <label class="checkbox_label"><input type="checkbox" id="gc_debug"${s.debug ? ' checked' : ''}> Show debug panels in the combat screen: the exact prompt sent to the LLM, the endpoint and request body, the raw server reply, errors, and how the reply was parsed</label>
          <small>Kept in memory only (last 10 calls). Also in the browser console as <code>CombatMode.debug.entries()</code>.</small>
          <hr>
          <b>Game system</b>
          <small>How rolls work (dice, roll under or over, defense rolls or armor class, damage). The packs live in Roll Dice; a fight keeps the system it started with.</small>
          <label>This chat <select id="gc_pack" class="text_pole"></select></label>
          <small id="gc_pack_info"></small>
          <hr>
          <small>Rules templates, the effects library and the bestiary library: Extensions → <b>TTRPG Rules</b> → Combat Mode.</small>
          </div>
        </div>
      </div>`);

    const $ = (id) => document.getElementById(id);
    $('gc_llmstart').addEventListener('change', (e) => { settings().llmStart = e.target.checked; saveSettings(); updateStartInstruction(); });
    $('gc_auto').addEventListener('change', (e) => { settings().autoStartCombat = e.target.checked; saveSettings(); });
    $('gc_bestiary_guess').addEventListener('change', (e) => { settings().bestiaryGuess = e.target.checked; saveSettings(); });
    $('gc_bestiary_on').addEventListener('change', (e) => { settings().bestiaryEnabled = e.target.checked; saveSettings(); bestiarySettingChanged(); });
    $('gc_bestiary_flush').addEventListener('click', async () => {
        const c = ctx();
        const ok = await c.callGenericPopup('Flush the current Bestiary? Every card kept in it (yours, the AI\'s, your edits of library creatures) is deleted for good. The bestiary library\'s creatures stay, as the library has them. Chats that already met a creature keep their own copy.', c.POPUP_TYPE.CONFIRM);
        if (!ok) return;
        const n = flushBestiary();
        refreshBestiary();
        window.NPCBook?.refreshScene?.();
        toastr.success(`Bestiary flushed: ${n} card(s) deleted.`, 'Combat Mode');
    });
    $('gc_debug').addEventListener('change', (e) => { settings().debug = e.target.checked; saveSettings(); document.dispatchEvent(new CustomEvent('gc-debug-changed')); });
    $('gc_sys').addEventListener('change', (e) => { settings().systemPrompt = e.target.value; saveSettings(); });

    // ── game system (Roll Dice) ──
    const fillPacks = () => {
        const sys = system();
        const sel = $('gc_pack');
        if (!sel) return;
        if (!sys) {
            sel.innerHTML = '<option>(Roll Dice missing)</option>';
            sel.disabled = true;
            $('gc_pack_info').textContent = 'Roll Dice holds the game systems. Install or enable Roll Dice to choose one.';
            return;
        }
        sel.disabled = false;
        const chosen = sys.chatPackId();
        const def = sys.list().find(p => p.id === sys.defaultPackId());
        sel.innerHTML = `<option value="">Roll Dice default (${esc(def?.name || '?')})</option>`
            + sys.list().map(p => `<option value="${esc(p.id)}"${p.id === chosen ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
        const p = sys.active();
        $('gc_pack_info').textContent = `${p.name}: ${p.dice.pool || p.dice.kinds ? `${diceLabel(p)}, meet or beat the ${p.labels.target}` : p.test === 'under' ? `${diceLabel(p)}, roll at or under the ${p.labels.value}` : `${diceLabel(p)} + ${p.labels.value}, meet or beat the ${p.labels.target}`}; ${p.defense.model === 'active' ? 'the defender rolls to defend' : p.defense.model === 'opposed' ? "the defender's roll is compared with the attack's" : `attacks must reach the target's ${p.defense.passiveName}`}; armor ${p.armor === 'reduce' ? 'reduces damage' : `adds to ${p.defense.passiveName}`}.`;
    };
    $('gc_pack').addEventListener('change', (e) => { system()?.setChatPack(e.target.value); fillPacks(); });
    document.addEventListener('rolldice:pack', fillPacks);
    document.addEventListener('rolldice:ready', fillPacks);
    const c = ctx();
    c.eventSource.on(c.event_types.CHAT_CHANGED, fillPacks);
    fillPacks();

    // the rules (Rules tab) and the effects library (Libraries tab) of NPC Book's TTRPG Rules drawer (NPCBook.ttrpgRules, API 27)
    if (window.NPCBook) mountDrawer(window.NPCBook.ttrpgRules);
    else document.addEventListener('npcbook:ready', (e) => mountDrawer(e.detail.ttrpgRules), { once: true });
}

/** Combat Mode's sections of NPC Book's TTRPG Rules drawer: its rules templates and its libraries. */
function mountDrawer(ttrpgRules) {
    const section = { id: 'combat', label: 'Combat Mode', icon: 'fa-khanda', order: 30 };
    ttrpgRules.mountTemplates({
        section,
        prefix: 'gc',
        intro: 'The extension ships generic mechanics only. Add your table\'s actions and values here from your own books. It\'s saved in your settings, never shipped. <code>downAtHp</code> and <code>deathAtHp</code> are formulas: e.g. <code>"0"</code>, <code>"-{HPMAX}"</code>, <code>"-{HPMAX} * 2"</code> or <code>"-2"</code> (variables {HPMAX} {HP} {FPMAX} {FP}; <code>""</code> = no death by HP). <code>hpRolls</code> sets rolls at low HP (death saves, staying conscious, waking up) and <code>initiative</code> the turn order (<code>side</code>, <code>stat</code> or <code>roll</code>); the README has examples.',
        builtIns: BUILT_INS,
        store: templateStore,
        save: saveSettings,
        validate: rulesProblems,
        apply: (obj) => {
            // the store already has the active id; new fights read the rules by it (activeRules)
            saveSettings();
            // each template has its own effects library and Bestiary
            effectsScopeChanged();
            document.dispatchEvent(new CustomEvent('combatmode:bestiary'));
            const r = normalizeRules(fillRules(obj));
            return `${r.actions.length} custom action(s)${r.macros.length ? `, ${r.macros.length} effect(s) still written in the rules (the effects library wins on the same name; move them there)` : ''}. New fights use it; a running fight keeps its own copy.`;
        },
        exportName: 'combat-rules',
        // what the default rules fill in for keys a template leaves out
        inherited: (rules) => fillRules(rules),
        inheritedLabel: 'Every key, with the defaults filled in',
    });
    // the effects library: Combat Mode's section of the Libraries tab (Reset all to default restores it, when the template brings defaults)
    // and the bestiary library (the creatures the rules template brings, shown live in the Bestiary): one pane, one reset
    const libs = ttrpgRules.librariesSection(section, { label: 'Combat Mode: effects and bestiary libraries', reset: () => { if (hasDefaultEffects()) restoreCoreEffects(); if (hasDefaultCreatures()) restoreCoreCreatures(); } });
    mountEffectsLauncher(libs);
    mountBestiaryLauncher(libs);
}

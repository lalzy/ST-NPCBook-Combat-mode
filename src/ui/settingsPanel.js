import { mountRulesTemplates, isTemplateStore, storeFromNamed } from './rulesTemplates.js';
import { DEFAULT_RULES } from '../core/constants.js';
import { GENERIC_RULES } from '../core/generic.js';
import { settings, saveSettings } from '../core/settings.js';
import { normalizeRules, fillRules } from '../core/rules.js';
import { formulaError } from '../core/formula.js';
import { normalizeMacroDefs } from '../engine/homebrew.js';
import { esc } from '../core/text.js';
import { DEFAULT_SYSTEM_PROMPT } from '../llm/prompt.js';
import { updateTagInstruction } from './startDetection.js';
import { bestiarySettingChanged } from '../bestiary/npcbook.js';
import { system } from '../engine/system.js';
import { ctx } from '../core/context.js';

// Generic (default) goes with the character sheet's and Roll Dice's Generic (default); the empty pack keeps its old id
const BUILT_INS = [{ id: 'builtin:generic-default', name: 'Generic (default)', rules: GENERIC_RULES }, { id: 'builtin:generic', name: 'None (no rules)', rules: DEFAULT_RULES }];

/** Rules templates in the shared shape. Older settings ({ [name]: rules }) are moved over once and kept as rulesTemplatesLegacy. */
function templateStore() {
    const s = settings();
    if (!isTemplateStore(s.rulesTemplates)) {
        const legacy = s.rulesTemplates && typeof s.rulesTemplates === 'object' && !Array.isArray(s.rulesTemplates) ? s.rulesTemplates : {};
        if (Object.keys(legacy).length) s.rulesTemplatesLegacy = legacy;
        s.rulesTemplates = storeFromNamed(legacy, { activeRules: s.rules, activeName: s.rules?.name && s.rules.name !== DEFAULT_RULES.name ? String(s.rules.name) : 'My rules', builtIns: BUILT_INS.map(b => ({ ...b, rules: fillRules(b.rules) })) });
        saveSettings();
    }
    return s.rulesTemplates;
}

/** Formulas a fight can't read, as text lines. */
function rulesProblems(obj) {
    const saved = fillRules(obj);
    const formulas = [['downAtHp', saved.downAtHp], ['deathAtHp', saved.deathAtHp],
        ...(Array.isArray(saved.hpRolls) ? saved.hpRolls : []).flatMap((x, i) => ['below', 'every', 'mod', 'dc', 'wakeHp'].map(k => [`hpRolls[${i}].${k}`, x?.[k]]))];
    const bad = formulas.filter(([, v]) => typeof v === 'string' && formulaError(v)).map(([k, v]) => `${k} "${v}": ${formulaError(v)} (a fight uses the default there)`);
    normalizeMacroDefs(saved.macros, bad); // home-brew macro formulas ({PARAM} variables allowed)
    return bad;
}

/** Extensions → NPC Book - Combat Mode drawer. */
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
          <b>Game system</b>
          <small>How rolls work (dice, roll under or over, defense rolls or armor class, damage). The packs live in Roll Dice; a fight keeps the system it started with.</small>
          <label>This chat <select id="gc_pack" class="text_pole"></select></label>
          <small id="gc_pack_info"></small>
          <hr>
          <div id="gc_rules_tpl"></div>
          </div>
        </div>
      </div>`);

    const $ = (id) => document.getElementById(id);
    $('gc_detect').addEventListener('change', (e) => { settings().detectTag = e.target.checked; saveSettings(); updateTagInstruction(); });
    $('gc_auto').addEventListener('change', (e) => { settings().autoStartCombat = e.target.checked; saveSettings(); });
    $('gc_inject').addEventListener('change', (e) => { settings().injectTagInstruction = e.target.checked; saveSettings(); updateTagInstruction(); });
    $('gc_tag').addEventListener('change', (e) => { settings().startTag = e.target.value.trim() || '[COMBAT START]'; saveSettings(); updateTagInstruction(); });
    $('gc_bestiary_guess').addEventListener('change', (e) => { settings().bestiaryGuess = e.target.checked; saveSettings(); });
    $('gc_bestiary_on').addEventListener('change', (e) => { settings().bestiaryEnabled = e.target.checked; saveSettings(); bestiarySettingChanged(); });
    $('gc_debug').addEventListener('change', (e) => { settings().debug = e.target.checked; saveSettings(); document.dispatchEvent(new CustomEvent('gc-debug-changed')); });
    $('gc_sys').addEventListener('change', (e) => { settings().systemPrompt = e.target.value; saveSettings(); });

    // ── game system (Roll Dice) ──
    const fillPacks = () => {
        const sys = system();
        const sel = $('gc_pack');
        if (!sel) return;
        if (!sys) {
            sel.innerHTML = '<option>Classic 3d6</option>';
            sel.disabled = true;
            $('gc_pack_info').textContent = 'Roll Dice 1.2 (API 4) or later holds the game systems. Update Roll Dice to choose one.';
            return;
        }
        sel.disabled = false;
        const chosen = sys.chatPackId();
        const def = sys.list().find(p => p.id === sys.defaultPackId());
        sel.innerHTML = `<option value="">Roll Dice default (${esc(def?.name || '?')})</option>`
            + sys.list().map(p => `<option value="${esc(p.id)}"${p.id === chosen ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
        const p = sys.active();
        $('gc_pack_info').textContent = `${p.name}: ${p.test === 'under' ? `${p.dice.count}d${p.dice.die}, roll at or under the ${p.labels.value}` : `${p.dice.count}d${p.dice.die} + ${p.labels.value}, meet or beat the ${p.labels.target}`}; ${p.defense.model === 'active' ? 'the defender rolls to defend' : `attacks must reach the target's ${p.defense.passiveName}`}; armor ${p.armor === 'reduce' ? 'reduces damage' : `adds to ${p.defense.passiveName}`}.`;
    };
    $('gc_pack').addEventListener('change', (e) => { system()?.setChatPack(e.target.value); fillPacks(); });
    document.addEventListener('rolldice:pack', fillPacks);
    document.addEventListener('rolldice:ready', fillPacks);
    try { const c = ctx(); c.eventSource?.on?.(c.event_types?.CHAT_CHANGED, fillPacks); } catch { /* ignore */ }
    fillPacks();

    mountRulesTemplates($('gc_rules_tpl'), {
        prefix: 'gc',
        intro: 'The extension ships generic mechanics only. Add your table\'s actions and values here from your own books. It\'s saved in your settings, never shipped. <code>downAtHp</code> and <code>deathAtHp</code> are formulas: e.g. <code>"0"</code>, <code>"-{HPMAX}"</code>, <code>"-{HPMAX} * 2"</code> or <code>"-2"</code> (variables {HPMAX} {HP} {FPMAX} {FP}; <code>""</code> = no death by HP). <code>hpRolls</code> sets rolls at low HP (death saves, staying conscious, waking up) and <code>initiative</code> the turn order (<code>side</code>, <code>stat</code> or <code>roll</code>); the README has examples.',
        builtIns: BUILT_INS,
        store: templateStore,
        save: saveSettings,
        validate: rulesProblems,
        apply: (obj) => {
            const saved = fillRules(obj); // exactly what you wrote, plus any missing keys
            settings().rules = saved;
            saveSettings();
            const r = normalizeRules(saved);
            return `${r.actions.length} custom action(s), ${r.macros.length} home-brew macro(s). New fights use it; a running fight keeps its own copy.`;
        },
        exportName: 'combat-rules',
    });
}

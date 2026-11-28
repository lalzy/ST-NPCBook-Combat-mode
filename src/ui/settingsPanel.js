import { effectsScopeChanged } from '../effects/library.js';
import { mountRulesTemplates } from './rulesTemplates.js';
import { BUILT_INS } from '../core/builtins.js';
import { settings, saveSettings } from '../core/settings.js';
import { normalizeRules, fillRules } from '../core/rules.js';
import { formulaError } from '../core/formula.js';
import { normalizeMacroDefs } from '../engine/homebrew.js';
import { esc } from '../core/text.js';
import { DEFAULT_SYSTEM_PROMPT } from '../llm/prompt.js';
import { updateTagInstruction } from './startDetection.js';
import { bestiarySettingChanged } from '../bestiary/npcbook.js';
import { system, diceLabel } from '../engine/system.js';
import { ctx } from '../core/context.js';
import { effectList, EFFECTS_EVENT } from '../effects/library.js';
import { openEffectsLibrary } from './effectsPanel.js';

/** Rules templates in the shared shape (settings() makes them; built-ins are never stored). */
const templateStore = () => settings().rulesTemplates;

/** Formulas a fight can't read, as text lines. */
function rulesProblems(obj) {
    const saved = fillRules(obj);
    const formulas = [['downAtHp', saved.downAtHp], ['deathAtHp', saved.deathAtHp],
        ...(Array.isArray(saved.hpRolls) ? saved.hpRolls : []).flatMap((x, i) => ['below', 'every', 'mod', 'dc', 'wakeHp'].map(k => [`hpRolls[${i}].${k}`, x?.[k]]))];
    const bad = formulas.filter(([, v]) => typeof v === 'string' && formulaError(v)).map(([k, v]) => `${k} "${v}": ${formulaError(v)} (a fight uses the default there)`);
    normalizeMacroDefs(saved.macros, bad); // effects still written in the rules (old templates; the effects library replaces them)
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
          <small>Open it with the <i class="fa-solid fa-dragon"></i> button in the NPC Book window. Needs NPC Book.</small>
          <hr>
          <b>Effects library</b>
          <small>Every effect a fight knows (resistances, extra actions, area attacks, burning…), defined once here. Abilities and items on character sheets pick their effects from this list. Import and export it as an effects template (effects.json).</small>
          <div class="gc-row"><div class="menu_button" id="gc_effects_open"><i class="fa-solid fa-wand-magic-sparkles"></i> Effects library</div> <small id="gc_effects_count" class="gc-muted"></small></div>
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
    const effectsCount = () => { const n = effectList().length; $('gc_effects_count').textContent = `${n} effect${n === 1 ? '' : 's'}`; };
    $('gc_effects_open').addEventListener('click', () => openEffectsLibrary());
    document.addEventListener(EFFECTS_EVENT, effectsCount);
    effectsCount();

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
}

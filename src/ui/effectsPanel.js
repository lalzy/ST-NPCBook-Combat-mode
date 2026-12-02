// The effects library window (the shared library window, ui/libraryWindow.js): search, add, edit (JSON), delete, import
// and export effects (an effects template, effects.json), restore the template's defaults.
import { ctx } from '../core/context.js';
import { esc } from '../core/text.js';
import { normalizeMacroDef } from '../engine/homebrew.js';
import { effectList, effectSummary, effectProblems, putEffect, removeEffect, exportEffects, importEffects, hasDefaultEffects, restoreCoreEffects, EFFECTS_EVENT } from '../effects/library.js';
import { openLibraryWindow, mountLibraryLauncher } from './libraryWindow.js';
import { settings } from '../core/settings.js';
import { BUILT_INS } from '../core/builtins.js';

const TITLE = 'Combat Mode';

/** What a new effect starts as: every field you are likely to need, empty. RULES.md (Effects library) lists them all. */
const NEW_EFFECT = {
    name: 'new-effect',
    text: 'What it does, in a few words (the picker and the AI see this)',
    aliases: [],
    params: [],
    defaults: {},
    mods: {},
};

/** Edit one effect as JSON. Resolves when the dialog closes. */
async function editEffect(def, isNew) {
    const c = ctx();
    const was = isNew ? '' : def.name;
    const html = `
      <div class="gc-fx-editor">
        <h3>${isNew ? 'New effect' : `Effect: ${esc(def.name)}`}</h3>
        <small>One effect as JSON. <code>name</code>: lower-case words joined by "-" (what sheets pick). <code>text</code>: what it does in a few words.
        <code>params</code>: values written after the name on a sheet (e.g. <code>["N"]</code> for "explosive 3", used as {N}).
        What it does: <code>mods</code>, <code>actions</code>, <code>immune</code>, <code>damageTaken</code>, attack fields (<code>area</code>, <code>push</code>…), <code>on</code> triggers. See RULES.md, Effects library.</small>
        <textarea class="text_pole gc-fx-json" rows="16" spellcheck="false">${esc(JSON.stringify(def, null, 2))}</textarea>
        <div class="gc-fx-msg gc-small"></div>
      </div>`;
    const popup = new c.Popup(html, c.POPUP_TYPE.CONFIRM, '', {
        okButton: 'Save', cancelButton: 'Cancel', wide: true,
        onClosing: (p) => {
            if (p.result !== c.POPUP_RESULT.AFFIRMATIVE) return true;
            const box = p.dlg.querySelector('.gc-fx-json');
            const msg = p.dlg.querySelector('.gc-fx-msg');
            let obj;
            try { obj = JSON.parse(box.value); } catch (e) { msg.textContent = `Not valid JSON: ${e.message}`; return false; }
            const taken = effectList().some(d => d.name === String(obj?.name || '').trim().toLowerCase() && d.name !== was);
            if (taken) { msg.textContent = `There is already an effect called "${obj.name}".`; return false; }
            const bad = effectProblems(obj);
            if (!normalizeMacroDef(obj)) { msg.textContent = bad.join(' · ') || 'This effect does not read.'; return false; }
            putEffect(obj, was);
            if (bad.length) toastr.warning(`Saved, but: ${bad.join(' · ')}`, TITLE, { timeOut: 10000 });
            return true;
        },
    });
    await popup.show();
}

/** The name of the rules template in use (its effects library is the one shown). */
function templateName() {
    const st = settings().rulesTemplates;
    return BUILT_INS.find(b => b.id === st?.active)?.name || st?.items?.[st?.active]?.name || BUILT_INS[0].name;
}

/** What the shared library window needs for the effects library. */
const LIBRARY = {
    title: 'Effects library',
    one: 'effect',
    many: 'effects',
    icon: 'fa-wand-magic-sparkles',
    about: 'Every effect a fight knows (resistances, extra actions, area attacks, burning…), defined once here. Abilities and items on character sheets pick their effects from this list. Each rules template has its own.',
    intro: 'Every effect your fights know. Abilities and items on character sheets pick from this list; nothing else defines an effect. Share it as an effects template (effects.json).',
    deleteNote: 'Sheets that pick it keep the name, but it does nothing until an effect of that name is back.',
    toast: TITLE,
    event: EFFECTS_EVENT,
    list: () => effectList().map(d => { const s = effectSummary(d); return { name: s.name, meta: s.params.join(' '), aliases: s.aliases, text: s.text }; }),
    edit: async (name) => {
        if (name === null) return editEffect(structuredClone(NEW_EFFECT), true);
        const d = effectList().find(x => x.name === name);
        if (d) await editEffect(d, false);
    },
    remove: (name) => removeEffect(name),
    exportOne: (name) => ({ obj: exportEffects([name]), file: `${name}.effects.json` }),
    exportAll: () => ({ obj: exportEffects(), file: 'effects.json' }),
    import: (json, mode) => importEffects(json, mode),
    hasDefaults: hasDefaultEffects,
    restore: restoreCoreEffects,
    templateName,
};

/** Open the effects library. */
export const openEffectsLibrary = () => openLibraryWindow(LIBRARY);

/** The effects library's row (heading, button, count) in `host`. */
export const mountEffectsLauncher = (host) => mountLibraryLauncher(host, LIBRARY);

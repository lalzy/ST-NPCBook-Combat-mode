// The bestiary library window (the shared library window, ui/libraryWindow.js): search, add, edit (JSON), delete, import
// and export the creatures the rules template brings; restore the template's defaults. The Bestiary shows them live.
import { ctx } from '../core/context.js';
import { esc } from '../core/text.js';
import { creatureList, creatureProblems, getCreature, putCreature, removeCreature, exportCreatures, importCreatures, hasDefaultCreatures, restoreCoreCreatures, BESTIARY_LIBRARY_EVENT } from '../bestiary/library.js';
import { openLibraryWindow, mountLibraryLauncher } from './libraryWindow.js';
import { settings } from '../core/settings.js';
import { BUILT_INS } from '../core/builtins.js';

const TITLE = 'Combat Mode';

/** What a new creature starts as. */
const NEW_CREATURE = { id: 'new_creature', name: 'New Creature', race: 'Human', level: 1, description: '', build: { attrs: {}, skills: {}, traits: [], abilities: [], items: [] } };

/** Edit one creature as JSON. Resolves when the dialog closes. */
async function editCreature(e, isNew) {
    const c = ctx();
    const was = isNew ? '' : e.id;
    const html = `
      <div class="gc-fx-editor">
        <h3>${isNew ? 'New creature' : `Creature: ${esc(e.name)}`}</h3>
        <small>One creature as JSON. <code>id</code>: lower-case letters, digits, "_" and "-" (its Bestiary card's id). <code>race</code>: a race of the
        character sheet's races library. <code>level</code>, <code>description</code>, and <code>build</code>: what goes on top of its race
        (<code>attrs</code>, <code>sec</code>, <code>skills</code>, <code>traits</code>, <code>abilities</code>, <code>items</code>, <code>held</code>, library names).</small>
        <textarea class="text_pole gc-fx-json" rows="16" spellcheck="false">${esc(JSON.stringify(e, null, 2))}</textarea>
        <div class="gc-fx-msg gc-small"></div>
      </div>`;
    const popup = new c.Popup(html, c.POPUP_TYPE.CONFIRM, '', {
        okButton: 'Save', cancelButton: 'Cancel', wide: true,
        onClosing: (p) => {
            if (p.result !== c.POPUP_RESULT.AFFIRMATIVE) return true;
            const msg = p.dlg.querySelector('.gc-fx-msg');
            let obj;
            try { obj = JSON.parse(p.dlg.querySelector('.gc-fx-json').value); } catch (err) { msg.textContent = `Not valid JSON: ${err.message}`; return false; }
            const bad = creatureProblems(obj);
            if (bad.length) { msg.textContent = bad.join(' · '); return false; }
            const id = String(obj.id).trim().toLowerCase();
            if (id !== String(was).toLowerCase() && getCreature(id)) { msg.textContent = `There is already a creature with the id "${id}".`; return false; }
            putCreature(obj, was);
            return true;
        },
    });
    await popup.show();
}

/** The name of the rules template in use (its bestiary library is the one shown). */
function templateName() {
    const st = settings().rulesTemplates;
    return BUILT_INS.find(b => b.id === st?.active)?.name || st?.items?.[st?.active]?.name || BUILT_INS[0].name;
}

/** What the shared library window needs for the bestiary library (entries are named by id). */
const LIBRARY = {
    title: 'Bestiary library',
    one: 'creature',
    many: 'creatures',
    icon: 'fa-dragon',
    about: 'The creatures the rules template brings (summons, walls, the risen dead, foes and bosses). The Bestiary shows them as they are here, so a change here is a change there. Each rules template has its own.',
    intro: 'The creatures the rules template brings. The Bestiary shows each one live from here; spells that bring a creature in by name find it here too. Share it as a .json file.',
    deleteNote: 'It leaves the Bestiary too. Chats that already met it keep their own copy.',
    toast: TITLE,
    event: BESTIARY_LIBRARY_EVENT,
    list: () => creatureList().map(e => ({ name: e.id, meta: `${e.name} · ${e.race}, level ${Number(e.level) || 1}${e.boss ? ' · boss' : ''}`, aliases: [], text: String(e.description ?? '') })),
    edit: async (id) => {
        if (id === null) return editCreature(structuredClone(NEW_CREATURE), true);
        const e = getCreature(id);
        if (e) await editCreature(e, false);
    },
    remove: (id) => removeCreature(id),
    exportOne: (id) => ({ obj: exportCreatures([id]), file: `${id}.bestiary-library.json` }),
    exportAll: () => ({ obj: exportCreatures(), file: 'bestiary-library.json' }),
    import: (json, mode) => importCreatures(json, mode),
    hasDefaults: hasDefaultCreatures,
    restore: restoreCoreCreatures,
    templateName,
};

/** Open the bestiary library. */
export const openBestiaryLibrary = () => openLibraryWindow(LIBRARY);

/** The bestiary library's row (heading, button, count) in `host`. */
export const mountBestiaryLauncher = (host) => mountLibraryLauncher(host, LIBRARY);

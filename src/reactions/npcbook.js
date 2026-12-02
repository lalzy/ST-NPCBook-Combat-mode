// Registers the reaction tables with NPC Book: a "Reactions" card tab (NPC Library cards and the Bestiary show it as a
// tab; a chat character's popover shows it as a button with the count), stored as this extension's data on the card.
// A chat character keeps its own copy (the one a fight uses); Push to card copies it up to its card.
import { REACTIONS_ID, emptyTable, liveRows } from './table.js';
import { mountTableEditor } from './editor.js';
import { vocabulary, rollDiceCharacter, sheetNames, generateTables } from './generate.js';

/** The character the tab is for, as the LLM request needs it. */
function charInfo(id, card, voc) {
    const names = sheetNames(rollDiceCharacter(id), voc.rules, voc.pack);
    return { key: id, name: card?.name || id, description: card?.description || '', details: card?.details || '', ...names };
}

function render(host, ctx) {
    const voc = vocabulary();
    const card = ctx.instance || ctx.template || {};
    const id = ctx.id || card.id || '';
    const info = charInfo(id, card, voc);
    mountTableEditor(host, ctx.data, {
        choices: voc.choices,
        names: [...info.weapons, ...info.abilities, ...info.defenses],
        generate: id ? async () => (await generateTables([charInfo(id, ctx.instance || ctx.template || card, voc)], voc))[id] || null : null,
        push: ctx.scope === 'instance' ? (table) => !!window.NPCBook?.pushExtToTemplate?.(id, REACTIONS_ID, table) : null,
    });
}

function register(api) {
    if (!api?.registerExtension) return;
    api.registerExtension({
        id: REACTIONS_ID,
        label: 'Reactions',
        defaultData: emptyTable,
        cardTab: { label: 'Reactions', icon: 'fa-bolt', render },
        sheetLabel: ({ data } = {}) => { const n = liveRows(data).length; return n ? `Reactions (${n})` : 'Reactions (none)'; },
    });
}

/** Register now if NPC Book is loaded, otherwise when it announces itself. */
export function initReactions() {
    if (window.NPCBook?.registerExtension) register(window.NPCBook);
    else document.addEventListener('npcbook:ready', (e) => register(e.detail || window.NPCBook), { once: true });
}

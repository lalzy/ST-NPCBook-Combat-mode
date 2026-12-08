// Connects the Bestiary to NPC Book:
//   - a Bestiary button in the NPC Book window header (modalButton);
//   - the Bestiary as a template library (templateLibrary): NPC Book looks ids / names up here too, keeps ids unique
//     across both, and stores NEW characters the LLM marks "enemy": true here instead of in the NPC Library;
//   - an "Enemies" section and an enemy example in NPC Book's tracking prompt (transformInstructions, entryKeys):
//     every new character must say "enemy": true or false; without it, a guess from race / role fills in.
import { activeRules, settings } from '../core/settings.js';
import { neckAppearance } from '../core/core.js';
import { bestiary, getCard, putCard } from './store.js';
import { seedCoreCreatures, BESTIARY_LIBRARY_EVENT } from './library.js';
import { isEnemyEntry, addEnemyRules, nameNewEnemy, kindCandidates } from './claim.js';
import { ctx } from '../core/context.js';
import { openBestiary, refreshBestiary } from './modal.js';
import { chatId, watchPrune } from './prune.js';

export const EXT_ID = 'NPC_Book_Combat_bestiary';

const enabled = () => settings().bestiaryEnabled !== false;
const guessing = () => settings().bestiaryGuess !== false;

function register(api) {
    if (!api?.registerExtension) return;
    api.registerExtension({
        id: EXT_ID,
        label: 'Bestiary',
        entryKeys: ['enemy', 'is_enemy', 'hostile'],
        // a new enemy without a "name" gets one, so NPC Book's best-fit picker offers the enemies you already have
        transformEntry: (entry) => (enabled() ? nameNewEnemy(entry, { guess: guessing() }) : undefined),
        // Scene bar: Bestiary enemies on the right, after a divider; everyone else on the left.
        sceneSide: (inst) => (inst?.enemy === true || inst?.kind === 'enemy' || getCard(inst?.instanceOf ?? inst?.id) ? 'enemy' : undefined),
        // a race the rules shape by the user (shapedByUser, Core: the Neck): when a chat first meets one, its gender is
        // the one the user is drawn to (NPC Book's persona: gender and sexuality), and stays so in that chat
        onInstanceCreate: ({ template, data }) => {
            const race = Object.entries(template?.traits || {}).find(([k]) => k.toLowerCase() === 'race')?.[1];
            if (!race || !activeRules().shapedByUser.includes(String(race).trim().toLowerCase())) return undefined;
            return { ...(data || {}), gender: neckAppearance(api.getPersonaIdentity()) };
        },
        lockedTraits: ({ scope, data }) => (scope === 'instance' && data?.gender ? { gender: data.gender } : null),
        modalButton: {
            icon: 'fa-dragon',
            title: 'Bestiary: enemies and monsters (Combat Mode)',
            onClick: () => openBestiary(),
        },
        templateLibrary: {
            label: 'Bestiary',
            getAll: () => bestiary(),
            // each card is a kind of creature: a scene may hold several (three goblins), NPC Book API 22
            repeatable: true,
            claim: (entry) => enabled() && isEnemyEntry(entry, { guess: guessing() }),
            // who a new enemy may be: matched by what it is (goblin ~ goblin), not like a person by name
            match: (entry, pool) => kindCandidates(entry, pool),
            add: (template, entry) => {
                // auto: made by the AI; fromChat: dropped again if no message of that chat uses it (regenerate / revert)
                const card = { ...template, enemy: true, auto: true, fromChat: chatId() };
                delete card.folder;
                putCard(card);
                refreshBestiary();
                return card;
            },
            open: (id) => { if (getCard(id)) openBestiary(id); },
            // a chat character's extension data pushed up to its Bestiary card (NPC Book pushExtToTemplate)
            putExt: (id, extId, data) => {
                const card = getCard(id);
                if (!card) return;
                putCard({ ...card, ext: { ...(card.ext || {}), [extId]: data } });
                refreshBestiary();
            },
        },
        // A section of its own (before NPC Book's example) plus an enemy in the example, not a line among the clothing rules.
        transformInstructions: (text, { autoCreate } = {}) => (enabled() && autoCreate !== false ? addEnemyRules(text, ctx().name1) : undefined),
    });
}

/** Register now if NPC Book is loaded, otherwise when it announces itself. */
export function initBestiary() {
    watchPrune(() => refreshBestiary());
    // the rules template's own creatures (Core: summons, walls, the risen dead) go in its bestiary library once each; the
    // Bestiary shows the library's creatures live, so it is redrawn when the library, the sheet or the template changes
    seedCoreCreatures();
    document.addEventListener('combatmode:bestiary', () => { seedCoreCreatures(); refreshBestiary(); });
    for (const ev of ['npcbooksheet:ready', 'npcbooksheet:library', BESTIARY_LIBRARY_EVENT]) document.addEventListener(ev, () => refreshBestiary());
    if (window.NPCBook?.registerExtension) register(window.NPCBook);
    else document.addEventListener('npcbook:ready', (e) => register(e.detail || window.NPCBook), { once: true });
}

/** Re-apply after the setting changed (prompt and header button). */
export function bestiarySettingChanged() {
    window.NPCBook?.refreshPrompts();
    window.NPCBook?.refreshModalButtons();
}

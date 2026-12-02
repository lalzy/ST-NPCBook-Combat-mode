import { STANDARD_ACTIONS } from '../../src/core/constants.js';
// Actions the engine once had built in (retreat, aim, ready, hold): now rules data like any other. Tests that use
// them add them to their rules, after the standard actions.
export const OLD_ACTIONS = [
    { id: 'retreat', label: 'Retreat', effect: 'move_away', aliases: ['retreat', 'back off', 'back away', 'fall back', 'withdraw', 'step back', 'move away'] },
    { id: 'aim', label: 'Aim', effect: 'aim', aliases: ['aim', 'take aim', 'draw a bead'] },
    { id: 'ready', label: 'Ready', effect: 'ready', aliases: ['ready', 'draw', 'prepare'] },
    { id: 'reload', label: 'Reload', effect: 'reload', aliases: ['reload', 'nock'] },
    { id: 'hold', label: 'Hold', effect: 'none', aliases: ['hold', 'wait', 'stand ground', 'stands ground', 'do nothing', 'watch'] },
];
export const withOldActions = (r = {}) => {
    const own = [...OLD_ACTIONS, ...(Array.isArray(r?.actions) ? r.actions : [])];
    const ids = new Set(own.map(a => a.id));
    return { ...r, actions: [...STANDARD_ACTIONS.filter(a => !ids.has(a.id)), ...own] };
};

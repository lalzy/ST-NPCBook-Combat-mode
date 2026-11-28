// Actions the engine once had built in (retreat, aim, ready, hold): now rules data like any other. Tests that use
// them add them to their rules (a template without actionsComplete still gets the standard actions in front).
export const OLD_ACTIONS = [
    { id: 'retreat', label: 'Retreat', effect: 'move_away', aliases: ['retreat', 'back off', 'back away', 'fall back', 'withdraw', 'step back', 'move away'] },
    { id: 'aim', label: 'Aim', effect: 'aim', aliases: ['aim', 'take aim', 'draw a bead'] },
    { id: 'ready', label: 'Ready', effect: 'ready', aliases: ['ready', 'reload', 'nock', 'draw', 'prepare'] },
    { id: 'hold', label: 'Hold', effect: 'none', aliases: ['hold', 'wait', 'stand ground', 'stands ground', 'do nothing', 'watch'] },
];
export const withOldActions = (r = {}) => ({ ...r, actions: [...OLD_ACTIONS, ...(Array.isArray(r?.actions) ? r.actions : [])] });

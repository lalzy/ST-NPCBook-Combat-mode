/**
 * window.CombatMode.api: what other extensions build on. Combat Mode keeps the rules, the rolls, the effects and the
 * turn loop; another extension decides where things are (a space), adds what it knows (modifiers, vetoes, prompt
 * lines), watches what happens (events) and shows it its own way (panels, its own windows). See extensions.md.
 */
import { on } from '../engine/hooks.js';
import { setSpace, space, LINE } from '../engine/space.js';
import { dist, distTo, opponents, allies, nearestOpponent, inReach } from '../engine/geometry.js';
import { byId, active, helpless } from '../engine/state.js';
import { current, act, edit, refresh, isCombatActive, isOpen } from '../ui/arena.js';
import { addPanel } from '../ui/panels.js';

export function extensionApi() {
    return {
        version: 2,
        /** Listen to an event or answer an ask by name (see extensions.md). Returns a function that stops it. */
        on,
        /** Replace the line with your own space (null: back to the line). */
        setSpace,
        /** The active space. */
        space,
        /** The built-in line, to copy from or fall back to. */
        line: LINE,
        /** The open fight, or null. Live and saved as it is: read it; change it only through act / edit. */
        fight: current,
        /** True when Combat Mode has an active (non-finished) fight running or saved in progress in the current chat. */
        isCombatActive,
        /** True while the Combat Mode arena UI is currently open. */
        isOpen,
        /** A player-controlled combatant acts on its turn: { actor, action, target, weapon, yards, to, mod, … }. */
        act,
        /** Change a combatant's field by hand, as the roster does: edit(id, 'pos', text) goes through the space's parsePos. */
        edit,
        /** Redraw the combat screen (and every panel). */
        refresh,
        /** A box on the combat screen: { id, title, render(el, fight) }. Returns a function that removes it. */
        addPanel,
        /** The engine's own answers, through the active space. */
        query: { dist, distTo, opponents, allies, nearestOpponent, inReach, byId, active, helpless },
    };
}

// Engine plumbing with no ruleset: the action economy's pay / refund / grant, the default line space and a
// provider space, and taking a shield in the off-hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pay, refund, grant, leftOf, capacity, resetUse, canPay, economyOf, readCost } from '../../src/engine/economy.js';
import { space, setSpace } from '../../src/engine/space.js';
import { scatter, posText, dist } from '../../src/engine/geometry.js';
import { takeInOffHand } from '../../src/engine/held.js';

const RULES = { economy: { kinds: [{ name: 'main', per: 1 }, { name: 'move', per: 1 }], extra: 'main', uses: { move: ['main'] }, costs: {} } };
const who = () => ({ id: 'a', usedBy: {}, used: 0 });

test('economy: no kinds in the rules = one "action" a turn (legacy)', () => {
    const E = economyOf({});
    assert.equal(E.legacy, true);
    assert.deepEqual(E.kinds, [{ name: 'action', per: 1 }]);
    assert.deepEqual(capacity({}, who()), { action: 1 });
});

test('economy: pay a kind, run out, a move paid with main once move is gone, enforce refuses', () => {
    const c = who();
    let r = pay(RULES, c, 'move');
    assert.deepEqual([r.ok, r.paid], [true, [['move', 1]]]);
    r = pay(RULES, c, 'move'); // move gone: main pays it (uses)
    assert.deepEqual(r.paid, [['main', 1]]);
    assert.deepEqual(leftOf(RULES, c), { main: 0, move: 0 });
    r = pay(RULES, c, 'main');
    assert.deepEqual(r, { ok: false, paid: [], why: 'no main left' });
    // not enforced (your own characters): counted anyway, marked over
    r = pay(RULES, c, 'main', { enforce: false });
    assert.equal(r.ok, true);
    assert.equal(r.over, true);
    assert.equal(leftOf(RULES, c).main, -1);
    assert.equal(c.used, 3);
});

test('economy: free / never / a whole turn / a combined cost (all or nothing)', () => {
    const c = who();
    assert.deepEqual(pay(RULES, c, 'free'), { ok: true, paid: [] });
    assert.equal(pay(RULES, c, 'never').why, 'not allowed');
    pay(RULES, c, 'move');
    assert.equal(pay(RULES, c, 'turn').why, 'it takes the whole turn'); // something used already
    const d = who();
    const t = pay(RULES, d, 'turn');
    assert.equal(t.ok, true);
    assert.deepEqual(leftOf(RULES, d), { main: 0, move: 0 });
    // combined: the second part fails, the first is given back
    const e = who();
    pay(RULES, e, 'main');
    const both = pay(RULES, e, { all: [readCost(RULES, 'move'), readCost(RULES, 'main')] });
    assert.equal(both.ok, false);
    assert.deepEqual(leftOf(RULES, e), { main: 0, move: 1 });
});

test('economy: refund gives back, grant adds of the extra kind, resetUse clears', () => {
    const c = who();
    const r = pay(RULES, c, 'main');
    refund(c, r.paid);
    assert.deepEqual(leftOf(RULES, c), { main: 1, move: 1 });
    pay(RULES, c, 'main');
    grant(RULES, c, 2); // two more main actions this turn
    assert.deepEqual(leftOf(RULES, c), { main: 2, move: 1 });
    assert.equal(canPay(RULES, c, '2 main'), true);
    assert.equal(canPay(RULES, c, '3 main'), false);
    assert.deepEqual(leftOf(RULES, c), { main: 2, move: 1 }); // canPay changes nothing
    resetUse(RULES, c);
    assert.deepEqual(c.usedBy, {});
    assert.deepEqual(leftOf(RULES, c), { main: 1, move: 1 });
});

test('the line: moveTo stops at the spot or after its yards; posText / parsePos round-trip', () => {
    setSpace(null);
    const c = { pos: 0, side: 'player' };
    assert.equal(space().moveTo(c, 10, 4), 4);
    assert.equal(c.pos, 4);
    assert.equal(space().moveTo(c, 6, 9), 2); // only as far as the spot
    assert.equal(c.pos, 6);
    assert.equal(space().moveTo(c, 6, 5), 0);
    assert.equal(space().moveTo(c, 0, 2), 2); // backwards too
    assert.equal(c.pos, 4);
    assert.equal(space().moveTo(c, 10, -3), 0); // no negative moves
    assert.equal(posText(12.0), '12');
    assert.equal(space().parsePos('7.5'), 7.5);
    assert.equal(space().parsePos('nowhere'), 0);
});

test('the line: scatter lands short of or past the spot by its yards', () => {
    setSpace(null);
    const seen = new Set();
    for (let i = 0; i < 200; i++) {
        const s = scatter(10, 3);
        assert.ok((s.pos === 7 && s.text === 'short of') || (s.pos === 13 && s.text === 'past'), JSON.stringify(s));
        seen.add(s.text);
    }
    assert.equal(seen.size, 2);
});

test('setSpace: a provider replaces the line; positions default to JSON text; null restores the line', () => {
    const grid = { distance: (a, b) => Math.max(Math.abs(a.pos.x - b.pos.x), Math.abs(a.pos.y - b.pos.y)) };
    setSpace(grid);
    assert.equal(dist({ pos: { x: 0, y: 0 } }, { pos: { x: 3, y: 5 } }), 5);
    assert.equal(posText({ x: 1, y: 2 }), '{"x":1,"y":2}');
    assert.deepEqual(space().parsePos('{"x":1,"y":2}'), { x: 1, y: 2 });
    setSpace(null);
    assert.equal(dist({ pos: 2 }, { pos: 9 }), 7);
});

test('takeInOffHand: puts away the old off-hand and a two-handed primary; one usable hand = takeInHand', () => {
    const c = { inHand: { primary: 'Sword', off: 'Dagger' }, itemHands: { greataxe: 2 } };
    assert.deepEqual(takeInOffHand(c, 'Shield'), { ok: true, away: ['Dagger'] });
    assert.deepEqual(c.inHand, { primary: 'Sword', off: 'Shield' });
    assert.deepEqual(c.held, ['Sword', 'Shield']);
    const d = { inHand: { primary: 'Greataxe', off: '' }, itemHands: { greataxe: 2 } };
    assert.deepEqual(takeInOffHand(d, 'Shield'), { ok: true, away: ['Greataxe'] });
    assert.deepEqual(d.inHand, { primary: '', off: 'Shield' });
    // the same shield again: nothing put away
    assert.deepEqual(takeInOffHand(c, 'shield').away, []);
    assert.deepEqual(takeInOffHand({ inHand: {} }, 'Shield', 0), { ok: false, away: [] });
});

// A "combat" block's "count": N of a repeatable card (a Bestiary kind) become N scene characters (NPC Book API 22).
import test from 'node:test';
import assert from 'node:assert/strict';

/** A small NPC Book: a scene of instances, repeatable goblins (Bestiary), a unique Bob. */
function fakeNpcBook() {
    const cards = { goblin_1: { id: 'goblin_1', name: 'Goblin', enemy: true }, bob: { id: 'bob', name: 'Bob' } };
    const scene = { instances: {}, active: [] };
    const inst = (id) => scene.instances[id] || null;
    return {
        scene,
        isRepeatable: (c) => (c?.instanceOf ?? c?.id) === 'goblin_1',
        resolveNpc: (ref) => (inst(ref)?.id ?? (cards[ref] ? ref : Object.values(cards).find(c => c.name === ref)?.id ?? null)),
        getInstance: inst,
        getAnyTemplate: (id) => cards[id] || null,
        getScene: () => ({ roster: scene.active.map(id => ({ id, name: scene.instances[id].name, instance: scene.instances[id] })) }),
        addToScene(id, { another = false } = {}) {
            if (another) {
                const tid = scene.instances[id]?.instanceOf ?? id;
                let n = 2; while (scene.instances[`${tid}_${n}`]) n++;
                const nid = `${tid}_${n}`;
                scene.instances[nid] = { ...cards[tid], id: nid, instanceOf: tid };
                scene.active.push(nid);
                return nid;
            }
            if (scene.active.includes(id)) return;
            scene.instances[id] ||= { ...cards[id], instanceOf: id };
            scene.active.push(id);
            return id;
        },
    };
}

test('count 3 of a Bestiary goblin: three goblins in the scene, one combatant each', async () => {
    globalThis.window = globalThis.window || {};
    const nb = fakeNpcBook();
    window.NPCBook = nb;
    const { placeCounts } = await import('../../src/ui/startDetection.js');
    nb.addToScene('goblin_1'); // the greeting's "enemies" put one in
    const out = placeCounts({ sides: [{ side: 'enemy', ref: 'goblin_1', count: 3, pos: 10 }, { side: 'ally', ref: 'bob', count: 2, pos: null }] });
    assert.deepEqual(nb.scene.active, ['goblin_1', 'goblin_1_2', 'goblin_1_3']);
    assert.deepEqual(out.sides.filter(e => e.side === 'enemy').map(e => [e.ref, e.count, e.pos]), [['goblin_1', 1, 10], ['goblin_1_2', 1, 10], ['goblin_1_3', 1, 10]]);
    assert.deepEqual(out.sides.find(e => e.ref === 'bob'), { side: 'ally', ref: 'bob', count: 2, pos: null }, 'a card that is not repeatable is left as it was');
    // the block read again (the setup opened a second time): no more goblins
    placeCounts({ sides: [{ side: 'enemy', ref: 'goblin_1', count: 3, pos: 10 }] });
    assert.equal(nb.scene.active.length, 3);
});

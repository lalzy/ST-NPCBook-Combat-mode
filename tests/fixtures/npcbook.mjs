// NPC Book (required by Combat Mode) for tests without a browser: window.NPCBook with NPC Book's own util, from the
// sibling NPC-Book folder's sources. `library`: the NPC Library's cards ({ [id]: card }) that isIdTaken sees.
import { esc, xa, xt, clone, indent, initials, downloadJson } from '../../../NPC-Book/src/core/utils.js';
import { normalize, slugify, uniqueId, pickEnum, cleanId } from '../../../NPC-Book/src/logic/text.js';
import { closestEnum } from '../../../NPC-Book/src/logic/enumMatch.js';
import { dropEmptyFenceAt, dropEmptyFences, extractJsonKey, parseLenientJson } from '../../../NPC-Book/src/logic/json.js';

export function fakeNpcBook({ library = {}, ...rest } = {}) {
    return {
        util: { esc, xa, xt, normalize, slugify, indent, clone, uniqueId, pickEnum, closestEnum, cleanId, initials, parseJson: parseLenientJson, extractJsonKey, dropEmptyFences, dropEmptyFenceAt, downloadJson },
        getLibrary: () => library,
        isIdTaken: (id) => !!library[String(id ?? '')],
        ...rest,
    };
}

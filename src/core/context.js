import { migrateChatMeta } from './migrate.js';

/** Current SillyTavern context. */
export const ctx = () => SillyTavern.getContext();

/** The current chat's metadata, with a fight saved under the old key moved to the current one. */
export function chatMeta() {
    const c = ctx();
    if (migrateChatMeta(c.chatMetadata)) c.saveMetadataDebounced?.();
    return c.chatMetadata;
}

/** Current SillyTavern context. */
export const ctx = () => SillyTavern.getContext();

/** The current chat's metadata. */
export const chatMeta = () => ctx().chatMetadata;

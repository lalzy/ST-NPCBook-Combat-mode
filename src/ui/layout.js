/**
 * Which screen design to use. Two separate designs, never mixed:
 *   'mobile'  – the phone design (vertical, one scrolling page). Unchanged.
 *   'desktop' – the browser design (horizontal battle board). PCs, laptops and tablets.
 * A phone is a narrow viewport (≤ 600 px, the width the phone stylesheet switches at),
 * or a touch device whose shortest screen side is under 600 px (a phone turned sideways).
 * Tablets have a shortest side of 600 px or more, so they get the desktop design.
 */
export function layoutMode() {
    const mm = (q) => window.matchMedia?.(q).matches === true;
    if (mm('(max-width: 600px)')) return 'mobile';
    const short = Math.min(window.screen?.width || Infinity, window.screen?.height || Infinity);
    if (mm('(pointer: coarse)') && !mm('(any-pointer: fine)') && short < 600) return 'mobile';
    return 'desktop';
}

export const isDesktop = () => layoutMode() === 'desktop';

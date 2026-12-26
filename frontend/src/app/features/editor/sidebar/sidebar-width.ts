/** Limits and default of the side panel width in px. */
export const SIDEBAR_WIDTH = { min: 320, max: 640, default: 400 } as const;

/** localStorage key of the side panel width (per browser, shared by all collages). */
const SIDEBAR_WIDTH_STORAGE_KEY = 'collageomat.sidebarWidth';

/** `width` in whole px, limited to the allowed range. */
export function clampSidebarWidth(width: number): number {
  return Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, Math.round(width)));
}

/** Last side panel width from localStorage; the default if none, invalid or not readable. */
export function readStoredSidebarWidth(): number {
  try {
    // `parseFloat` gives NaN for a missing or empty value (`Number` would give 0).
    const width = Number.parseFloat(localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY) ?? '');
    return Number.isFinite(width) ? clampSidebarWidth(width) : SIDEBAR_WIDTH.default;
  } catch {
    return SIDEBAR_WIDTH.default;
  }
}

/** Remembers the side panel width; ignores storage errors (e.g. blocked site data). */
export function storeSidebarWidth(width: number): void {
  try {
    localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(width));
  } catch {
    // Not remembered; the width still applies until the page is closed.
  }
}

// Layout of the side panel: beside or over the canvas, and its width.

import { BreakpointObserver } from '@angular/cdk/layout';
import { inject, Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { readStored, writeStored } from '../../../shared/local-storage';

/** Touch devices below 1024 px width (e.g. a tablet in portrait). */
const SIDEBAR_OVERLAY_QUERY = '(pointer: coarse) and (max-width: 1023.98px)';

/**
 * `true`: the side panel lies over the canvas; `false`: it is beside the canvas. The value is correct
 * from the start (no open panel at the first render). Call in an injection context.
 */
export function injectSidebarOverlay(): Signal<boolean> {
  const breakpoints = inject(BreakpointObserver);
  return toSignal(breakpoints.observe(SIDEBAR_OVERLAY_QUERY).pipe(map((state) => state.matches)), {
    initialValue: breakpoints.isMatched(SIDEBAR_OVERLAY_QUERY),
  });
}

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
  // `parseFloat` gives NaN for a missing or empty value (`Number` would give 0).
  const width = Number.parseFloat(readStored(SIDEBAR_WIDTH_STORAGE_KEY) ?? '');
  return Number.isFinite(width) ? clampSidebarWidth(width) : SIDEBAR_WIDTH.default;
}

/** Remembers the side panel width; ignores storage errors (e.g. blocked site data). */
export function storeSidebarWidth(width: number): void {
  writeStored(SIDEBAR_WIDTH_STORAGE_KEY, String(width));
}

import { BreakpointObserver } from '@angular/cdk/layout';
import { inject, Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';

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

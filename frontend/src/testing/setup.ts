/**
 * Runs before each spec file (`setupFiles` of the `test` target). Not part of the app build.
 */
import { afterEach, vi } from 'vitest';

/**
 * jsdom has no canvas. `canvas/backdrop-blur.ts` reads this class at import, so each test that loads
 * the editor store needs it. It is empty: nothing can be drawn in a test.
 */
if (!('CanvasRenderingContext2D' in globalThis)) {
  Object.defineProperty(globalThis, 'CanvasRenderingContext2D', {
    value: class CanvasRenderingContext2D {},
    configurable: true,
    writable: true,
  });
}

/** All spec files share one environment, so nothing of a test may stay for the next one. */
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

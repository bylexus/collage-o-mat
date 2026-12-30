/** Longest wait in ms: a hidden tab gets no animation frames. */
const MAX_WAIT_MS = 200;

/**
 * Resolves after the browser painted the current state. Use it before work that blocks the main
 * thread, so that a busy indicator is on the screen before the block starts.
 */
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    // The frame callback runs before the paint, a timer that starts there runs after it.
    requestAnimationFrame(() => setTimeout(resolve));
    setTimeout(resolve, MAX_WAIT_MS);
  });
}

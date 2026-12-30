// Small general helpers without Angular.

/**
 * A new random UUID (version 4). `crypto.randomUUID` exists only on HTTPS and `localhost`;
 * `crypto.getRandomValues` also exists on plain HTTP (e.g. a server in the local network).
 */
export function newUuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 9562
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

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

/**
 * True if both values hold the same data (plain objects, arrays and simple values). A missing key is the
 * same as `undefined`. Not for DOM objects such as images: compare them by reference.
 */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b || Object.is(a, b)) {
    return true;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) =>
    sameData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
}

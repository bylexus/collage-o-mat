/** The localStorage value of `key`; `null` if it is missing or not readable (e.g. blocked site data). */
export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Stores a value in localStorage. Ignores storage errors: the value is then not remembered. */
export function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered; the choice still applies until the page is closed.
  }
}

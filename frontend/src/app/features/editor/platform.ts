// Platform helpers of the editor for keyboard modifiers and shortcut texts.

/** True on macOS, iOS and iPadOS (Cmd is the main modifier key instead of Ctrl). */
export function isApplePlatform(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.userAgent);
}

/** Event property of the main modifier key: Cmd on Apple platforms, Ctrl on others. */
export function primaryModifierKey(): 'metaKey' | 'ctrlKey' {
  return isApplePlatform() ? 'metaKey' : 'ctrlKey';
}

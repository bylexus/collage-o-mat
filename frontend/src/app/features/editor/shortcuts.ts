// Keyboard shortcuts of the editor and their tooltip texts. Pure functions on DOM events: no Angular.

/** True on macOS, iOS and iPadOS (Cmd is the main modifier key instead of Ctrl). */
export function isApplePlatform(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.userAgent);
}

/** Event property of the main modifier key: Cmd on Apple platforms, Ctrl on others. */
export function primaryModifierKey(): 'metaKey' | 'ctrlKey' {
  return isApplePlatform() ? 'metaKey' : 'ctrlKey';
}

type UndoRedoCommand = 'undo' | 'redo';

/**
 * Command of a key event: Ctrl/Cmd+Z = undo, Ctrl/Cmd+Shift+Z and Ctrl+Y = redo; `null` for
 * other keys and for events in an editable element (form fields keep their own undo).
 */
export function undoRedoCommand(event: KeyboardEvent): UndoRedoCommand | null {
  if (event.altKey || isEditable(event.target)) {
    return null;
  }
  const key = event.key.toLowerCase();
  if (key === 'z' && (event.ctrlKey || event.metaKey)) {
    return event.shiftKey ? 'redo' : 'undo';
  }
  if (key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey) {
    return 'redo';
  }
  return null;
}

/** Shortcut texts for the tooltips (macOS symbols on Apple platforms). */
export function undoRedoShortcutLabels(): Record<UndoRedoCommand, string> {
  return isApplePlatform() ? { undo: '⌘Z', redo: '⇧⌘Z' } : { undo: 'Ctrl+Z', redo: 'Ctrl+Shift+Z' };
}

/** True for text inputs, text areas, selects and contenteditable elements. */
export function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input, textarea, select'))
  );
}

/**
 * Areas with their own controls: the overlays (popovers, menus, select panels) and the side panel.
 * A key press there is meant for the control, not for the selected element.
 */
const CONTROL_AREAS = '.cdk-overlay-container, .editor-panel';

/**
 * True for Delete and Backspace without Ctrl/Cmd/Alt; false in an editable element (there the keys
 * delete characters), in an overlay or the side panel, and for an event that another element has
 * already used.
 */
export function isDeleteShortcut(event: KeyboardEvent): boolean {
  return (
    (event.key === 'Delete' || event.key === 'Backspace') &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.defaultPrevented &&
    !isEditable(event.target) &&
    !isInControlArea(event.target)
  );
}

/** True in an overlay or the side panel (see `CONTROL_AREAS`). */
export function isInControlArea(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(CONTROL_AREAS) !== null;
}

/**
 * True for Ctrl/Cmd+D (Cmd on Apple platforms, Ctrl on others) without Shift, Alt or the other of
 * both keys; false in an editable element and for an event that another element has already used.
 */
export function isDuplicateShortcut(event: KeyboardEvent): boolean {
  const primary = primaryModifierKey();
  const other = primary === 'metaKey' ? 'ctrlKey' : 'metaKey';
  return (
    event.key.toLowerCase() === 'd' &&
    event[primary] &&
    !event[other] &&
    !event.shiftKey &&
    !event.altKey &&
    !event.defaultPrevented &&
    !isEditable(event.target)
  );
}

/** Shortcut text for the tooltip (macOS symbols on Apple platforms). */
export function duplicateShortcutLabel(): string {
  return isApplePlatform() ? '⌘D' : 'Ctrl+D';
}

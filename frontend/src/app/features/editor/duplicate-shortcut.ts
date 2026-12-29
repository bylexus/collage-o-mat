// Keyboard shortcut that duplicates the selected element (photo, text, shape). Pure functions on DOM events: no Angular.
import { isApplePlatform, primaryModifierKey } from './platform';
import { isEditable } from './undo-shortcut';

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

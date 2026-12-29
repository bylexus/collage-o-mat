// Keyboard shortcut that deletes the selected element (photo, text, shape or helper line). Pure function on DOM events: no Angular.
import { isEditable } from './undo-shortcut';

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

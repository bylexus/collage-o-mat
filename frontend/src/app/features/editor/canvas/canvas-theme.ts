// Shared colours and screen sizes of the editor canvas (selection, handles, crop frame, dragging,
// snapping, helper lines).

/** Colour of the selection border, the transform handles and the crop frame outline. */
export const SELECTION_COLOR = '#005cbb';
/** Fill of the transform handles. */
export const HANDLE_FILL = '#ffffff';
/** Line width (screen px) of the selection border and the crop frame outline. */
export const SELECTION_STROKE_PX = 2;
/** Pointer movement (screen px) after which a press on an element (photo, text, helper line) starts a move. */
export const DRAG_THRESHOLD_PX = 4;
/** A moved or resized element and a dragged helper line snap to a target that is at most this far (screen px). */
export const SNAP_DISTANCE_PX = 8;
/** Colour of the helper lines (magenta). */
export const HELPER_LINE_COLOR = '#ff00ff';
/** Line width (screen px) of the helper lines (the selected one: `SELECTION_STROKE_PX`). */
export const HELPER_LINE_STROKE_PX = 1;
/** Width (screen px) of the strip along a helper line that reacts to the pointer. */
export const HELPER_LINE_HIT_PX = 10;
/** `HELPER_LINE_HIT_PX` for a coarse pointer (finger): a narrow strip is easy to miss. */
export const HELPER_LINE_COARSE_HIT_PX = 30;

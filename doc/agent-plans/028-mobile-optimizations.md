# Mobile and tablet optimizations

**Ticket/Source:** none (test of the developer on an iPad, 2026-12-29)
**Branch:** none
**Status:** findings (not planned yet)

## Goal

The editor is easier to use on touch devices and small screens. The test on an iPad showed that the app already works
very well there. The findings below are enhancements.

Developer's original wording: "Support for multitouch gestures: move view pane (canvas) with 2 fingers: now, it moves 2
photos when dragging with 2 fingers. resize view pane with 2 fingers (pinch-zoom). rotate a photo with 2 fingers
(rotation gesture). photo edit popup icons not described: maybe they need a bigger version with a small text so that the
user can see what the icon does. Collapsible sidebar menu (for smaller screens / portrait usage)"

## Findings

| # | Area | Today | Wanted |
|---|---|---|---|
| M1 | Canvas: move the view | A drag with 2 fingers moves 2 photos | A drag with 2 fingers moves the view |
| M2 | Canvas: zoom the view | No pinch zoom with 2 fingers | Pinch with 2 fingers zooms the view |
| M3 | Canvas: rotate a photo | No rotation gesture | A rotation gesture with 2 fingers rotates a photo |
| M4 | Photo edit popup (selection toolbar) | Icons without a description | The user can see what each icon does; idea: larger buttons with a small text |
| M5 | Sidebar | Always open, uses much width on small screens and in portrait | The user can collapse the sidebar |

## Facts from the code (2026-12-29)

Read in the code, not tested on a device. Paths below `frontend/src/app/features/editor/`:

- **View (M1, M2):** `canvas/stage-navigator.ts` pans and zooms the stage.
  - It tracks only one pointer (`press.pointerId`). A press starts a pan only on the empty workspace, or with the pan
    key held. Touch devices have no pan key.
  - Zoom comes from `wheel` events (Ctrl/Cmd + wheel, trackpad pinch) and the zoom buttons. There is no code for a
    pinch with 2 touch pointers.
  - `canvas/viewport.ts` already has the calculations `panBy` and `zoomBy` (zoom around an anchor point).
  - `canvas/editor-canvas.ts` sets `touch-action: none` on the canvas, so the browser does not use the gestures there.
- **Elements (M1, M3):** photos, texts and shapes are draggable Konva groups (`canvas/photo-view.ts`,
  `canvas/text-view.ts`, `canvas/shape-view.ts`).
- **Rotation (M3):** today with the rotation handle of `canvas/selection-transformer.ts`. It snaps at 0/90/180/270°
  (tolerance 4°); Alt/Option held turns the snap off.
- **Crop mode:** `canvas/crop-mode.ts` has its own pan, also with only one pointer.
- **Toolbar (M4):** `toolbar/selection-toolbar.html` has icon buttons (`matIconButton`) with `matTooltip` and
  `aria-label`. The label texts exist, but they are not permanently visible.
- **Sidebar (M5):** `.editor-panel` in `editor.page.html` / `editor.page.scss`. The width is 320 to 640 px, default
  400 px (`sidebar/sidebar-width.ts`), and the user changes it with `sidebar/sidebar-resize-handle.ts`. There is no
  collapse function.

## Open questions (for the planning)

1. M1 to M3: how does the app know if a 2-finger gesture is for the view or for a photo? For example: rotation only if
   a photo is selected and the gesture starts on it.
2. M3: does the gesture also rotate texts and shapes? Does it also resize the element (pinch)? Does the snap apply?
3. M1 to M3: what do 2-finger gestures do in crop mode?
4. M4: are the texts always visible, only on touch devices, or optional? Is it also for the toolbars of texts and
   shapes?
5. M5: does the sidebar collapse automatically on small screens? Does it then push the canvas or lie over it? Does the
   browser remember the state?
6. Are phones a target too, or only tablets?

## Landing page

Open: decide during the planning.

## Current state / Next action

Findings written, no code changed. Next: planning with the developer (feature-workflow), starting with the open
questions.

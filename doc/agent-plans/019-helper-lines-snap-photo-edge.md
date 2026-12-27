# Helper lines: snap to the border or to the photo

**Ticket/Source:** none (rough idea of the developer, 2026-12-27)
**Branch:** none
**Status:** idea (not planned yet)
**Builds on:** [done/014-helper-lines.md](done/014-helper-lines.md)

## Goal

Today, a photo snaps to the helper lines with the outer edge of its border. With a toggle, the user can select which
edge snaps:

- **Outer border (default):** the outer edge of the border, as today.
- **Photo:** the edge of the visible photo inside the border.

Use case: align for example a text with the photo itself, not with a (possibly large) border.

Developer's original wording: "helper lines snapping: snap to photo border OR to photo within border (toggle, default:
outer border). use case: align e.g. text with the photo, not with a (possible large) border"

## Facts from the code (2026-12-27)

Paths below `frontend/src/app/features/editor/`:

- Snapping uses the frame, which includes the border:
  - Move: `snapMove` in `canvas/collage-renderer.ts` (`frameBounds(view.frameBox())`, then `snapRectDelta`).
  - Resize: `adjustBox` in `canvas/photo-transformer.ts` (`snapResizeRect`).
  - Drag of a helper line: `dragHelperLine` in `canvas/collage-renderer.ts` (`helperLineTargetsMm` with the bounds of
    all photos and texts).
- `borderLayout` in `border-geometry.ts` already gives the area inside the border (`inner`, frame-local mm):
  - `color`: the frame minus the border width on each side.
  - `polaroid`: the borders are not equal (thick border at the bottom), so the centre of `inner` is not the centre of
    the frame.
  - `none` and `corners`: `inner` is the full frame, so the toggle has no effect.
- `snapRectDelta` and `snapResizeRect` in `geometry/snap-grid.ts` use one rectangle for the helper lines and the snap
  grid.
- The helper line settings are `CollageSettings.helperLines` (`enabled`, `lines`) in `core/models/collage.ts`. The
  toolbar menu of the helper lines is in `editor.page.html`.

## Open questions (for the grilling)

1. Where is the toggle: in the helper lines menu (per collage, in `helperLines`), or per photo?
2. Does the toggle also apply when the user drags a helper line to a photo?
3. Does the toggle also apply to the snap grid, or only to the helper lines?
4. Does the toggle also apply to the resize of a photo? The border size can change with the frame (Polaroid), so the
   snap math must include this.
5. Mode "Photo": does the centre of the photo area snap, or the centre of the frame (different for Polaroid)?
6. UI texts of the toggle (English and German).

## Next step

Research the current code, grill the developer (feature-workflow), then write the detailed plan.

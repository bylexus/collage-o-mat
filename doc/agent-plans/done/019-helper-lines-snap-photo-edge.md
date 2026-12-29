# Helper lines: snap to the border or to the photo

**Ticket/Source:** none (rough idea of the developer, 2026-12-27; planned with the developer 2026-12-29)
**Branch:** none (work on `main`, developer decision)
**Status:** done
**Builds on:** [014-helper-lines.md](014-helper-lines.md)

## Goal

A photo snaps to the helper lines with the outer edge of its border. A new switch lets the user select the edge that
snaps:

- **Off (default):** the outer edge of the border, as before.
- **On:** the edge of the visible photo inside the border.

Use case: align for example a text with the photo itself, not with a (possibly large) border.

## Scope

**In scope:**
- Setting per collage and a checkbox in the helper lines menu of the toolbar.
- The switch applies to: move of a photo, resize of a photo, drag of a helper line to a photo.

**Out of scope:** a setting per photo, the snap grid (always the outer border), "zoom to fit" (always the full frame),
texts and shapes (no photo border), snapping between photos, backend changes, new libraries, automated tests.

## Rough Architecture / Concept

Frontend only; the backend stores `settings` as opaque JSON.

- **Model:** `CollageSettings.helperLines.snapToPhoto: boolean`, default `false`. `normalizeHelperLines` gives old
  collages the default.
- **Photo area:** the area inside the border is `borderLayout(...).inner` (frame-local mm). In world coordinates it is
  turned with the frame; its bounding box is what snaps.
- **Two rectangles per moved photo:** the helper lines use the photo area, the snap grid uses the frame.
- **Resize:** the frame changes, but the edge of the photo area must land on the line. The border can depend on the
  frame size (Polaroid), so the frame size is solved from the line position.

*Why:* smallest change that follows the existing patterns (settings JSON with normalization, scene for the renderer,
pure geometry modules). `borderLayout` stays the only source of the border geometry.

## Context for a new agent

- **Sources read:** `doc/agent-plans/done/014-helper-lines.md`. Still valid from there: magnetic snapping within 8
  screen px (`SNAP_DISTANCE_PX`); a helper line wins over a grid line; edges and centre snap to helper lines, only edges
  snap to the grid; a resize snaps only the moved edges and only at rotations of a multiple of 90°; Alt / Option = no
  snap; the switch "Helper lines" shows and activates the lines.
- **Key files** (below `frontend/src/app/`; editor = `features/editor/`):
  - `core/models/collage.ts`: `HelperLinesSettings`, `defaultCollageSettings`, `normalizeHelperLines`.
  - editor `editor.store.ts`: `setHelperLinesEnabled` (pattern for the new store method), `addHelperLine`.
  - editor `editor.page.html` / `editor.page.ts`: `helperLinesMenu`, `helperLinesEnabled`.
  - editor `border-geometry.ts`: `borderLayout`; `photo-border.ts`: `effectiveBorder` (own border or collage default).
  - editor `geometry/snap-grid.ts`: `snapTargetsOf`, `snapRectDelta` (move), `snapResizeRect` (resize).
  - editor `geometry/resize-box.ts`: `snapResizeBox` (converts the Konva box to world mm and back), `ratioResizeBox`.
  - editor `canvas/frame-transformer.ts`: `FrameTransformer.adjustBox`, `snapBox`; base of `canvas/photo-transformer.ts`
    and `canvas/shape-transformer.ts`.
  - editor `canvas/photo-view.ts`: `drawBorder` (effective border), `frameBox`.
  - editor `canvas/viewport.ts`: `frameBounds`.
  - editor `canvas/collage-renderer.ts`: `render`, `elementBounds` (used by zoom to fit and by the line drag),
    `dragHelperLine`, `snapMove`.
  - editor `canvas/scene.ts` (`Scene`), `canvas/editor-canvas.ts` (builds the scene), `canvas/page-image-renderer.ts`
    (static scene for export and thumbnail).
- **Border types:** `color`: the same width on all sides, clamped to half the shorter side. `polaroid`: borders scale
  with `min(frameW / cardW, frameH / cardH)`, thick border at the bottom of the frame. `none`, `corners`: the photo area
  is the full frame.
- **Commands:** `cd frontend && npx ng build`; dev server: `make dev-up`, then in the container `make backend-run` and
  `make frontend-serve` (port 4200).
- **Translations:** after new UI texts run
  `cd frontend && npx ng extract-i18n --format json --output-path src/locale` and add the German text to
  `frontend/src/locale/messages.de.json` (Swiss spelling: "ss", never the sharp s).
- **Rules:** no commits, no new libraries, UI texts English with i18n ids `@@editor.*`.
- **Domain terms:** "frame" = the photo with its border; "photo area" = the visible photo inside the border.

### Interfaces between the steps

| Interface | File | Step |
|---|---|---|
| `HelperLinesSettings.snapToPhoto: boolean` | `core/models/collage.ts` | 1a |
| `photoArea(border: BorderSettings, widthMm, heightMm): Rect` (frame-local; full frame if the area has no positive size) | `border-geometry.ts` | 1b |
| `PhotoView.photoArea(widthMm, heightMm): Rect` (the same for the drawn effective border) | `canvas/photo-view.ts` | 1b |
| `areaBounds(box: FrameBox, area: Rect): Rect` (world bounding box of a frame-local area of the frame) | `canvas/viewport.ts` | 1b |
| `Scene.snapToPhoto: boolean` (static scene: `false`) | `canvas/scene.ts` | 1b |
| `snapRectDelta(lineRect, gridRect, targets, toleranceMm)` | `geometry/snap-grid.ts` | 3 |
| `PhotoTransformer.setSnapToPhoto(on: boolean): void`, called in `CollageRenderer.render` | `canvas/photo-transformer.ts` | 3 |

## Decision log

- **Place of the switch:** per collage, in the helper lines menu. *Rationale:* smallest change; the user can switch
  before each move. Rejected: per photo (new property and control); per browser (not part of the collage, no undo).
- **Snap grid:** always the outer border. *Rationale:* the switch is in the helper lines menu, and the grid has its own
  button. Rejected: the same edge as the helper lines (simpler math, but it changes the grid also with the lines off).
- **Drag of a helper line:** uses the same edge as the switch. *Rationale:* necessary for the use case (line on the photo
  edge, then text to the line). Rejected: always the outer border; both edges as targets.
- **Resize:** applies too, for all border types. *Rationale:* move and resize act the same. Rejected: without Polaroid;
  move only.
- **Centre:** with the switch on, the centre of the photo area (for Polaroid it is not the frame centre). *Rationale:*
  one rule, the border does not exist for the helper lines. Rejected: centre of the frame.
- **UI:** one checkbox item below "Helper lines", in the same style: "Snap to photo without border" / "Am Foto ohne Rand
  einrasten". Rejected: two radio items.
- **Undo:** a change of the checkbox is one undo step, as for the "Helper lines" switch.
- **Helper lines off:** the checkbox can still be changed; it has no effect and does not switch the lines on.
- **No photo area** (the border fills the frame): the frame snaps.
- **Rotated photo:** move and line drag use the bounding box of the rotated photo area.
- **Work mode:** parallel sub-agents (Sonnet; Opus only for complex work) without review stops; the developer tests at
  the end. The plan is "done" only after that test.

## Testing strategy

No automated tests (project rule). `cd frontend && npx ng build` must pass. The developer tests manually at the end.

## Landing page

No change: the site has only the general feature "Snap grid and helper lines" (`features.snap.*`), which stays correct.

## Steps

Steps 1a, 1b / 2 and 3 run in parallel; each has its own files.

### Step 1a: Setting, checkbox, docs
- **Status:** done (reviewed 2026-12-29)
- **What:** `snapToPhoto` in the model, defaults and normalization; store method `setHelperLinesSnapToPhoto`;
  `addHelperLine` keeps the value; checkbox in the menu; English and German text; one sentence in `README.md` and in
  `doc/architecture.md`.
- **Acceptance criteria:** the checkbox keeps its state after a reload and follows undo / redo; old collages open with
  the checkbox off.
- **Notes:** `setHelperLinesSnapToPhoto` in `editor.store.ts`, computed `helperLinesSnapToPhoto` in `editor.page.ts`, second
  `menuitemcheckbox`. `ng extract-i18n` confirms the locale key.

### Step 1b: Move of a photo
- **Status:** done (reviewed 2026-12-29)
- **What:** photo area functions, `Scene.snapToPhoto`, `snapMove` uses the photo area for the lines and the frame for the
  grid.
- **Acceptance criteria:** switch on: the photo edges and the photo centre snap to a line (colour border and Polaroid);
  switch off: as before; the grid always uses the outer border.
- **Notes:** As in the interface table. `areaBounds` agrees with a four-corner calculation (0°, 30°, 90°, 180°, 270°).

### Step 2: Drag of a helper line
- **Status:** done (reviewed 2026-12-29)
- **What:** `dragHelperLine` uses the photo areas as targets if the switch is on; zoom to fit keeps the frames.
- **Acceptance criteria:** a dragged line lands on the edge or centre of the visible photo; a text then snaps to the line.
- **Notes:** `elementBounds(scene, photoAreas = false)` in `collage-renderer.ts`: only the line drag asks for the photo areas.

### Step 3: Resize of a photo
- **Status:** done (reviewed 2026-12-29)
- **What:** with the switch on, the moved edge of the photo area lands on the helper line, for edge and corner handles,
  free and with a fixed aspect (Shift, Cmd / Ctrl), at each multiple of 90°. The opposite outer edge of the frame stays.
  The grid snaps the outer edge. Shapes do not change.
- **Acceptance criteria:** as in "What", with a colour border and a Polaroid border.
- **Notes:** `snapResizeRect` has an optional `insetsOf(width, height)`; a short fixed-point iteration finds the frame size, so the
  photo edge of the final frame is on the line. `FrameTransformer.lineSnapArea` is the hook, only `PhotoTransformer`
  overrides it. Checked with a temporary script (random cases with all handles, quarter turns, border types): with the
  switch off and for shapes identical to the old code.

## Open questions

Known limits of the resize (step 3), accepted:
- Colour border that almost fills the frame: near that size there can be no snap. With a free corner handle, the snap of
  the other axis is then cancelled too.
- The minimum frame size (5 mm) wins over the snap, as before. With a Polaroid border and a free corner handle, the limit
  on one side can move the photo edge of the other axis a little off its line.

## Current state / Next action

All steps are done; tested and approved by the developer (2026-12-29). Nothing is open.

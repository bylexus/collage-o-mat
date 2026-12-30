# Object snapping: element edges as snap targets

**Ticket/Source:** none (feature description of the developer, 2026-12-30)
**Branch:** none
**Status:** idea (draft from the description and the code; grilling not done)
**Builds on:** [done/014-helper-lines.md](done/014-helper-lines.md),
[done/019-helper-lines-snap-photo-edge.md](done/019-helper-lines-snap-photo-edge.md)

## Goal

Elements snap to the edges of other elements while the user moves or resizes them. Thus the user can align elements
without a grid and without helper lines. A new toggle in the snap grid menu sets this on or off.

Developer's original wording: "enhance snapping: in addition to grid and helper line snapping, also object snapping
should be enabled: object edges can be enabled to act as snap target, too. this allows aligning of objects while
moving/resizing etc. this can be placed as additional toggle in the grid menu."

## Scope

**In scope:**
- Edges of placed photos, texts and shapes as snap targets for move and resize.
- Toggle in the snap grid popover, saved with the collage. It operates independently of "Snap to grid".

**Out of scope (proposal):** equal-distance snapping, snapping to rotated edges, snapping of the text box width (texts
have no resize snap today), changes to the drag of helper lines (they snap to elements already), new libraries.

## Context for a new agent

Paths below `frontend/src/app/features/editor/`, if not given in full:

- **Snap math:** `geometry/snap-grid.ts`. `SnapTargets` has one `SnapAxis` per axis: `grid` and `linesMm` (helper
  lines). `snapTargetsOf(settings)` makes them from the settings only and returns `null` if there is no target.
  `snapRectDelta` (move): edges and centre snap to helper lines, else edges to the grid. `snapResizeRect` (resize):
  moving edges only. A helper line wins over the grid.
- **Move:** `canvas/collage-renderer.ts`, `snapMove` (photos, texts, shapes).
- **Resize:** `canvas/frame-transformer.ts`, `setSnapTargets` and `snapBox` (photos, shapes); only for rotations that
  are a multiple of 90°. The renderer sets the targets in `render`.
- **Element bounds:** `elementBounds(scene, photoAreas)` in `canvas/collage-renderer.ts` gives the axis-aligned bounding
  boxes of all elements, also of the active one. The drag of a helper line uses them (`helperLineTargetsMm` in
  `helper-lines/helper-lines.ts`: edges and centres).
- **Shared rules:** snap distance `SNAP_DISTANCE_PX`; Alt/Option = no snap.
- **"Snap to photo without border"** (`helperLines.snapToPhoto`): helper lines use the visible photo, the grid uses
  the frame.
- **Settings:** `SnapGridSettings` (`enabled`, `sizeMm`), defaults and `normalizeSnapGrid` in
  `frontend/src/app/core/models/collage.ts`.
- **Menu:** `snap-grid/snap-grid-popover.ts`; toolbar button in `editor.page.html`, highlighted by `snapGridEnabled`.

## Rough Architecture / Concept (proposal)

- **Setting:** new boolean `snapGrid.snapToObjects`, default `false`. Old collages get the default from
  `normalizeSnapGrid`.
- **Targets:** a third list per `SnapAxis`, `objectLinesMm`: the left and right edges on x, the top and bottom edges
  on y, from the bounding boxes of the other elements. The active element must not be in the list, or it snaps to
  itself.
- **When:** the targets depend on the element positions, not only on the settings. Calculate them once at the start of
  a move or resize, without the active element.
- **Priority:** helper line, then object edge, then grid. Each one applies only within the snap distance.
- **`null` case:** `snapTargetsOf` returns `null` without grid and lines. Object snapping must also operate then.
- **Static scenes** (export, thumbnail): no snap targets, as today.

## Open questions (for the grilling)

1. Is the priority correct (helper line, object edge, grid), or does the nearest target win?
2. Are the centres of other elements also targets, or only the edges? Does the centre of the moved element snap?
3. Are the page edges and the page centre also targets?
4. Does "Snap to photo without border" also apply to object snapping (both the moved photo and the target photos)?
5. Does the canvas show a temporary guide line at the edge that is the snap target?
6. Are all elements targets, or only those near the moved element or on the page? Many elements give many targets.
7. Rotated elements: is the bounding box the target (as for helper lines), or are they no target?
8. Is the setting saved per collage (as the grid), and is it off by default?
9. Is the toolbar button highlighted if only object snapping is on? Do the menu name "Snap grid" and the icon stay?

## Steps (draft)

### Step 1: Setting and toggle
- **Status:** todo
- **What:** `snapToObjects` in the model, defaults and normalization; toggle "Snap to objects" in the popover; German
  text in `frontend/src/locale/messages.de.json`.
- **Acceptance criteria:** the toggle is saved with the collage, is one undo step and does not change the grid toggle;
  old collages load with the default.

### Step 2: Snap while moving
- **Status:** todo
- **What:** object targets in `geometry/snap-grid.ts`; the renderer supplies them without the active element.
- **Acceptance criteria:** photos, texts and shapes snap to the edges of other elements, also with grid and helper
  lines off; no element snaps to itself; Alt/Option moves freely; with the toggle off, all operates as before.

### Step 3: Snap while resizing
- **Status:** todo
- **What:** the same targets for the photo and shape transformers.
- **Acceptance criteria:** a moved edge or corner snaps to the edges of other elements; the opposite edge stays; a
  fixed aspect stays correct.

### Step 4: Documentation
- **Status:** todo
- **What:** update the snapping parts of `doc/architecture.md`.
- **Acceptance criteria:** the document describes the setting, the targets and the priority.

### Step 5: Landing page
- **Status:** todo
- **What:** see "Landing page".
- **Acceptance criteria:** the text is changed in both languages and committed separately on `site`.

## Package format

`snapToObjects` is a new collage setting, thus the rule for `packageFormatVersion`
(`backend/internal/collage/package.go`) applies. The version is 1, and the file is not in the last release tag 0.18.0.
If 0.18.0 is still the last tag at implementation, no increase is necessary; else increase it. No new photo id field,
thus no change in `duplicate.go`.

## Landing page

Small change on `site` (proposal, developer to confirm): the feature list has "Snap grid and helper lines" /
"Place photos and texts exactly" (`features.snap.title`, `features.snap.text` in `web/texts/{en,de}.json`). Add object
snapping there, in English and German. Write the texts after the grilling.

## Testing strategy

No backend logic changes, thus no new backend tests. After each step `npx ng build` (in `frontend/`) must pass; then
the developer tests manually: move and resize of each element type, rotated elements, each combination of the grid,
helper line and object toggles, Alt/Option, different zoom levels, touch.

## Current state / Next action

Idea written, no code changed. Next: grill the developer about the open questions (feature-workflow), then finalize
the concept and the steps.

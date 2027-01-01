# Object snapping: element edges as snap targets

**Ticket/Source:** none (feature description of the developer, 2026-12-30; planned with the developer 2026-12-31)
**Branch:** none (work on `main`, developer decision)
**Status:** done
**Builds on:** [014-helper-lines.md](014-helper-lines.md),
[019-helper-lines-snap-photo-edge.md](019-helper-lines-snap-photo-edge.md)

## Goal

Elements snap to the edges of other elements and of the page while the user moves or resizes them. Thus the user can
put elements edge to edge without a grid and without helper lines. A new toggle in the snap grid menu sets this on or off.

Developer's original wording: "enhance snapping: in addition to grid and helper line snapping, also object snapping
should be enabled: object edges can be enabled to act as snap target, too. this allows aligning of objects while
moving/resizing etc. this can be placed as additional toggle in the grid menu."

## Scope

**In scope:**
- Edges of placed photos, texts and shapes, and the 4 page edges, as snap targets for move and resize.
- Toggle in the snap grid popover, saved with the collage, independent of the grid and of the helper lines.
- New name "Snapping" for the toolbar button and the popover.

**Out of scope:** guide lines, alignment across gaps, centre snapping between elements, equal-distance snapping,
resize snap of rotated elements and of the text box width (none today), changes to the drag of helper lines,
new libraries, permanent frontend tests.

## Rough Architecture / Concept

- **Edges:** each element gives a list of edges per axis: a position and the start and end of its length. A corner of
  a rotated element is an edge with length 0 on both axes. Thus one rule applies to all cases: two edges snap if their
  positions are within the snap distance, and their lengths overlap or are at most the snap distance apart.
- **Targets:** `SnapAxis` gets a list `objectEdges` in addition to `grid` and `linesMm`. The renderer calculates it once
  at the start of a move or resize, without the active element.
- **Priority:** the nearest of helper line and object edge; the grid only if there is neither.
- **Why:** pure math stays in `geometry/`, the scene and the settings follow the existing patterns. A common list with
  the helper lines is not possible: helper lines are infinite and also take the centre of a moved element.

## Context for a new agent

Paths below `frontend/src/app/features/editor/`, if not given in full:

- **Snap math:** `geometry/snap-grid.ts`: `SnapTargets`, `SnapAxis`, `snapTargetsOf(settings)` (`null` without targets),
  `snapRectDelta` (move), `snapResizeRect` (resize; `insetsOf` = photo border). `geometry/resize-box.ts`:
  `snapResizeBox` converts the Konva box to world mm and back.
- **Move:** `canvas/collage-renderer.ts`: `onDragStart`, `snapMove`, `onDragEnd`.
- **Resize:** `canvas/frame-transformer.ts` (`setSnapTargets`, `snapBox`), `canvas/photo-transformer.ts`
  (`setSnapToPhoto`, `snapAreas`). `CollageRenderer.render` sets the targets; a render can also occur during a gesture
  (e.g. the selection at the start of a drag).
- **Bounds:** `elementBounds` in `canvas/collage-renderer.ts`; `frameBounds`, `areaBounds` in `canvas/viewport.ts`;
  `photoArea`, `effectiveBorder` for the photo inside its border.
- **Scene:** `canvas/scene.ts`; built in `canvas/editor-canvas.ts`; static scene (export, thumbnail) in
  `canvas/page-image-renderer.ts`.
- **Settings:** `SnapGridSettings`, `defaultCollageSettings`, `normalizeSnapGrid` in
  `frontend/src/app/core/models/collage.ts`.
- **Menu:** `snap-grid/snap-grid-popover.ts`, `editor.page.html`, `editor.page.ts` (`snapGridLabel`, `snapGridEnabled`).
- **Shared rules:** snap distance `SNAP_DISTANCE_PX` (8 screen px); Alt/Option = no snap.
- **Commands:** `cd frontend && npx ng build`; `make test`; dev server: `make dev-up`, then in the container
  `make backend-run` and `make frontend-serve` (port 4200).
- **Translations:** `cd frontend && npx ng extract-i18n --format json --output-path src/locale`, then add the German text
  to `frontend/src/locale/messages.de.json` ("ss", never the sharp s).

### Interfaces between the steps

| Interface | File | Step |
|---|---|---|
| `SnapGridSettings.snapToObjects: boolean` | `core/models/collage.ts` | 1 |
| `ObjectEdge { positionMm; fromMm; toMm }`, `ObjectEdges { x: readonly ObjectEdge[]; y: readonly ObjectEdge[] }` (`x`: left/right edges, length along y; `y`: top/bottom edges, length along x) | `geometry/object-edges.ts` (new) | 2 |
| `objectEdgeDelta(edge: ObjectEdge, targets: readonly ObjectEdge[], toleranceMm: number): number \| null` (shift to the nearest target that is in reach, else `null`) | `geometry/object-edges.ts` | 2 |
| `SnapAxis.objectEdges: readonly ObjectEdge[]` (empty if off) | `geometry/snap-grid.ts` | 2 |
| `Scene.snapToObjects: boolean` (static scene: `false`) | `canvas/scene.ts` | 2 |
| Targets with object edges given to both transformers during a gesture (`setSnapTargets`) | `canvas/collage-renderer.ts` | 2 |
| `quarterTurnsOf(rotationRad)` moved out of `resize-box.ts` (no import cycle) | `geometry/quarter-turns.ts` (new) | 3 |

## Decision log

- **Priority:** the nearest of helper line and object edge, then the grid. *Rationale:* each target stays reachable.
  Rejected: helper line first; object edge first.
- **Centres:** only edges snap to edges. The centre of a moved element still snaps to helper lines. Rejected: centre to
  centre; all to all.
- **Page edges:** targets, as one more object. Rejected: only elements.
- **Photo border:** own setting `snapGrid.objectsSnapToPhoto` (default `false`), toggle "Snap to photo without border"
  below "Snap to objects"; for the moved photo and the target photos, independent of `helperLines.snapToPhoto`.
  *Rationale:* developer decision after the first test: the first version used `helperLines.snapToPhoto` for both, but the
  two toggles were in different menus and the relation was not clear. As in the helper lines menu, the toggle can also be
  changed while object snapping is off. Rejected: one shared setting; always the outer border.
- **Reach:** the real edge only, not an infinite line. Elements side by side with a gap do not align. *Rationale:*
  explicit decision of the developer, with this consequence known. Rejected: infinite; limited reach past the ends.
- **Guide line:** none. *Rationale:* the target is always directly at the moved element.
- **Which elements:** all others. *Rationale:* only edges at the moved element have an effect.
- **Rotated elements** (not a multiple of 90°): the 4 corners snap, for the moved element and as targets. No resize snap,
  as before. Grid and helper lines still use the bounding box. Rejected: no snap; bounding box.
- **Shapes and masks that are not rectangular:** the edges of the frame (selection box) count, as for the grid.
- **Setting:** `snapGrid.snapToObjects`, per collage, default `false` for new and old collages. Rejected: on by default.
- **Toolbar:** name "Snapping" / "Einrasten", highlighted if the grid or object snapping is on; the icon shows the grid
  state only. Rejected: old name; no change.
- **Work mode:** parallel sub-agents without review stops; the developer tests at the end. The plan is "done" only after
  that test.

## Package format

`snapToObjects` and `objectsSnapToPhoto` are new collage settings. The last release tag 0.19.0 contains `packageFormatVersion = 1`
(`backend/internal/collage/package.go`), thus the version becomes 2. No new photo id field, thus no change in
`duplicate.go`.

## Testing strategy

No permanent frontend tests (developer decision; the frontend has none) and no new backend tests (only a constant
changes). `npx ng build` and `make test` must pass. The snap math is checked with temporary scripts outside the
repository, also that the results without object edges are the same as with the old code. Then the developer tests manually.

## Landing page

No change (developer decision): "Snap grid and helper lines" / "Place photos, texts and shapes exactly" stays correct.

## Steps

The steps run in parallel; each has its own files or functions.

### Step 1: Setting and toggle
- **Status:** done (reviewed 2027-01-01)
- **What:** `snapToObjects` in the model, default and normalization; toggle "Snap to objects" / "An Objekten einrasten";
  new name of button and popover; highlight; `packageFormatVersion` 2.
- **Acceptance criteria:** the toggle is saved with the collage, is one undo step and does not change the grid; old
  collages open with it off.
- **Notes:** `commitSnapToObjects` in the popover; new computed `snappingEnabled` (highlight), `snapGridEnabled` stays for the icon.
  `messages.json` keeps its key order; only the snapping texts changed.

### Step 2: Snap while moving
- **Status:** done (reviewed 2027-01-01)
- **What:** `geometry/object-edges.ts`, types and `snapRectDelta` in `geometry/snap-grid.ts`, scene, all changes in
  `canvas/collage-renderer.ts` (also the targets of the transformers).
- **Acceptance criteria:** photos, texts and shapes snap to edges, corners of rotated elements and the page, also with
  grid and helper lines off; no snap across a gap; no snap to itself; Alt/Option moves freely; toggle off = as before.
- **Notes:** As in the interface table, plus `boxEdges`, `rectEdges`, `joinEdges` (`geometry/object-edges.ts`) and `withObjectEdges`
  (`geometry/snap-grid.ts`). The renderer keeps `objectEdges` from the start of a gesture to `endElementGesture`, so a render
  in a gesture does not drop them. A tie: the helper line wins. Temporary script: without object edges identical to the old
  code (300,000 random cases).

### Step 3: Snap while resizing
- **Status:** done (reviewed 2027-01-01)
- **What:** `snapResizeRect` and its helpers in `geometry/snap-grid.ts`, `geometry/resize-box.ts`,
  `canvas/frame-transformer.ts`, `canvas/photo-transformer.ts`.
- **Acceptance criteria:** the moved edge or corner lands on the target; the opposite edge stays; correct with a fixed
  aspect and with `objectsSnapToPhoto`.
- **Notes:** `EdgeSnap.toLine` is now `toGrid`; `lineSnapArea` is now `snapArea`; `snapResizeBox` takes `ratio` in place of `keepAspect`
  and sets the other side of an edge handle with fixed aspect before the snap, so the reach is correct. Temporary script:
  without object edges identical to the old code (400,000 random cases); 35,136 checks with object edges passed.

### Step 4: Documentation
- **Status:** done (reviewed 2027-01-01)
- **What:** snapping parts of `doc/architecture.md`, feature line in `README.md`.
- **Acceptance criteria:** the documents describe the setting, the targets, the reach and the priority.
- **Notes:** Section "Snapping" in `doc/architecture.md`, one feature line in `README.md`.

### Step 5: Own photo border setting for object snapping
- **Status:** done (reviewed 2027-01-01)
- **What:** `snapGrid.objectsSnapToPhoto` with its toggle; helper lines and object edges can take different photo edges.
- **Acceptance criteria:** each of the two settings changes only its own snapping, for move and resize.
- **Notes:** `snapResizeRect` has separate insets for lines and objects, `EdgeSnap.target` gives the kind of target
  (replaces `toGrid`); `FrameTransformer.snapAreas` replaces `snapArea`.

## Open questions

Known limits:
- The reach uses the position and the edge length before the snap. Near the limit of the reach, a gap of up to about the
  snap distance can stay; with a fixed aspect the difference can be larger for very long, narrow frames.
- An element that is deselected or removed in a drag loses object snapping for the rest of that drag.

## Current state / Next action

All steps are done; tested and approved by the developer (2027-01-01). Nothing is open.

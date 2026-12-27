# Helper lines (snap targets)

**Ticket/Source:** none (rough idea of the developer, 2026-12-25; planned with the developer 2026-12-27)
**Branch:** none (work on `main`, developer decision)
**Status:** done

## Goal

The user can define horizontal and vertical helper lines on the page. Photos and texts snap to these lines when the
user moves them; photos also when the user resizes them. The user can add, drag, position exactly, and delete the
lines. The snap grid and the helper lines have separate switches. All snapping becomes magnetic: an edge snaps only
if it is near a line.

## Scope

**In scope:**
- Magnetic snapping (tolerance) for the existing snap grid.
- Helper lines: stored per collage, drawn on the canvas, own toolbar button with menu (add vertical, add horizontal,
  switch on / off).
- Select a line, drag it, popup with position field and delete icon, Delete / Backspace key.
- Photos and texts snap to the lines (move); photos snap on resize.
- A dragged line snaps to photos, texts and the page.
- Delete / Backspace key for texts and photos too.

**Out of scope:** lock of lines, rulers, diagonal lines, snapping between photos (smart guides), snapping of the text
box width, visible snap grid, a snap distance setting, automated tests, backend changes, new libraries.

## Rough Architecture / Concept

Frontend only; the backend stores `settings` as opaque JSON.

- **Model:** `CollageSettings.helperLines: { enabled: boolean; lines: HelperLine[] }`, with
  `HelperLine { id: string; orientation: 'vertical' | 'horizontal'; positionMm: number }`. A vertical line has an x
  position, a horizontal line a y position (mm, page origin top-left).
- **Selection:** new kind `{ kind: 'helperLine'; id: string }` in `EditorSelection`.
- **Snap math:** stays in the pure module `geometry/snap-grid.ts`: tolerance in mm, and per axis an optional grid plus
  a list of free lines.
- **Canvas:** a new view class for the lines in `canvas/`, owned by `CollageRenderer`. Same Konva layer as the
  elements, above all photos and texts, below the selection handles.
- **Popup:** an Angular component over the canvas, placed with an anchor that the renderer reports (same pattern as
  the selection toolbar).

*Why:* the smallest change that follows the existing patterns (settings JSON with normalization, undo through
`store.updateSettings`, pure geometry modules, renderer callbacks).

## Context for a new agent

- **Sources read:** `doc/agent-plans/done/move-grid.md` (plan of the snap grid). Its decision "always snap, no
  tolerance" is replaced by this plan. All its other decisions stay: nearest bounding-box edge per axis; grid lines at
  `margin + n * size` plus the far margin line; resize snapping only for rotations of a multiple of 90 degrees; Alt /
  Option = no snap (and Konva's centred scaling on resize); the grid is never drawn.
- **Coordinates:** world unit mm; the stage scale is px per mm, so tolerance in mm = 8 / stage scale.
- **Key files** (below `frontend/src/app/`; editor = `features/editor/`):
  - `core/models/collage.ts`: `CollageSettings`, `defaultCollageSettings`, `normalizeSettings`, `normalizeSnapGrid`.
  - editor `editor.store.ts`: `updateSettings` (one undo step + auto-save), `select`, `restore` (undo / redo; clears
    the selection of an element that is gone), `deleteText`, `removeFromCanvas`, `addText` (id: `crypto.randomUUID()`).
  - editor `selection.ts`: `EditorSelection` and helpers.
  - editor `editor.page.html` / `.ts` / `.scss`: toolbar (snap grid button and popover, class `.toolbar-active`,
    `mat-menu` of the import button), key handlers, selection toolbar placement (`toolbarAnchor`).
  - editor `undo-shortcut.ts`: key helper with the private function `isEditable`.
  - editor `geometry/snap-grid.ts`: `snapGridOf`, `snapToAxis`, `snapEdgesDelta`, `snapRectDelta`, `snapResizeRect`.
  - editor `canvas/collage-renderer.ts`: `snapMove`, `applyInteractionState`, `orderByZ`, `onClick`, `selectionOf`,
    `updateToolbarAnchor`.
  - editor `canvas/photo-transformer.ts`: `setSnapGrid`, `adjustBox` (resize snapping).
  - editor `canvas/scene.ts` (`Scene.snapGrid`), `canvas/editor-canvas.ts` (builds the scene),
    `canvas/page-image-renderer.ts` (export and thumbnail; builds its own static scene, `snapGrid: null`).
  - editor `canvas/stage-navigator.ts` (pan / zoom, hover cursor), `canvas/canvas-theme.ts` (colours, px sizes),
    `canvas/press-gesture.ts` (no click after a gesture).
  - editor `fields/length-field.ts`, `geometry/length-unit.ts`: length input in the display unit (mm or whole px).
- **Commands:** build `cd frontend && npx ng build`; dev server `make dev-up`, then in the container
  `make backend-run` and `make frontend-serve` (port 4200).
- **Rules:** UI texts English with i18n ids `@@editor.*`; no new libraries; no commits.
- **Translations** (`doc/development.md`, "Translations"): after new UI texts run
  `cd frontend && npx ng extract-i18n --format json --output-path src/locale` and add the German text to
  `frontend/src/locale/messages.de.json` (Swiss spelling: "ss", never the sharp s). German term: "Hilfslinie".
- **Domain terms:** "snap grid" = invisible regular grid; "helper line" = one line set by the user; "stash" = photos
  of the collage that are not on the canvas; "arrangement" = automatic layout.

## Decision log

- **Snap strength:** magnetic with a tolerance, for the grid and the helper lines. *Rationale:* with few lines,
  "always snap" makes elements jump over a long distance.
- **Snap distance:** fixed, 8 screen px at each zoom. *Rationale:* same feel at each zoom; no setting. Effect: grid
  cells below 16 screen px always snap. Rejected: fixed mm; user setting.
- **Visibility:** one switch. On = lines visible and active; off = hidden and no snapping. Adding a line turns it on.
  *Rationale:* no invisible snap targets. Rejected: always visible; two switches.
- **Toolbar:** own button next to "Snap grid", highlighted when on, with a menu: "Add vertical line", "Add horizontal
  line", switch "Helper lines". Rejected: one shared snap popover; two buttons.
- **Start position:** page centre; if a line is already there, a small offset. *Rationale:* a line at 0 (first idea)
  lies on the page edge and is difficult to see. Rejected: 0; centre of the visible area.
- **Priority:** within the snap distance a helper line wins over a grid line. *Rationale:* with a fine grid a grid line
  is almost always nearer. Rejected: nearest line wins.
- **Element parts that snap:** to helper lines: edges and centre of the bounding box (nearest wins); to the grid: edges
  only. On resize only the moved edge.
- **Targets of a dragged line:** edges and centres of the bounding boxes of placed photos and of texts, the page edges
  and the page centre. Never the grid, never other lines. *Note:* the bounding box goes through the outer corners of a
  rotated photo, so "edges / corners" is one rule.
- **Text box width:** does not snap (as before). *Rationale:* the box edge is usually not the edge of the letters.
- **Delete / Backspace:** deletes a line or a text; a photo goes to the stash (as "Remove from canvas"). *Rationale:*
  consistent for all elements (developer extended the scope).
- **Lock:** none. A move needs 4 px of movement and can be undone; the switch hides the lines.
- **Page change:** lines keep their mm position and can be outside the page. Rejected: clamp; scale.
- **Popup place:** vertical line: beside the line at the top of the canvas; horizontal line: below the line at the left
  of the canvas. Always in the visible area, follows zoom and pan, stays open with a live value during a drag.
  Rejected: at the click point; fixed place.
- **Undo:** add, move, delete and the switch are one undo step each. Stored per collage.
- **Switch off:** a selected line is deselected; the lines stay stored.
- **Alt / Option:** free move, also for a dragged line.
- **Crop, swap and pick mode:** lines are visible, but do not react to the pointer.
- **Position field:** from minus one page side to two page sides.
- **Zoom to fit:** ignores the lines.
- **Colour:** magenta; the selected line has `SELECTION_COLOR`.
- **Export / thumbnail:** without lines.
- **Work mode:** all steps in sub-agents without a review stop; the developer tests at the end. The plan is "done" only
  after that test.

## Testing strategy

No automated tests (project rule). After each step `cd frontend && npx ng build` must pass. The developer tests
manually after the last step.

## Steps

### Step 1: Magnetic snapping of the grid
- **Status:** done (reviewed 2026-12-27)
- **What:** tolerance parameter (mm) in the snap math; `snapMove` and `PhotoTransformer.adjustBox` pass 8 screen px
  converted with the current stage scale. No line within the tolerance = no shift on that axis. Corner handle with kept
  aspect: only axes within the tolerance are candidates, then the nearer one.
- **Acceptance criteria:** grid 50 mm: a photo moves and resizes freely between the lines and snaps near a line; grid
  5 mm, zoomed out: snaps always; Alt = free.
- **Notes:** `SNAP_DISTANCE_PX = 8` in `canvas/canvas-theme.ts`. `snap-grid.ts`: `snapValueDelta`, `snapEdgesDelta`,
  `snapRectDelta`, `snapResizeRect` take `toleranceMm`; `null` = no snap, `0` = already on the line. The callers convert
  with the current stage scale. Math checked with a temporary script, not in the browser.

### Step 2: Model, toolbar menu, drawing
- **Status:** done (reviewed 2026-12-27)
- **What:** `helperLines` in the settings with defaults and normalization (invalid entries are dropped); toolbar button
  with menu; add (page centre, offset if occupied) and switch; line views on the canvas across the full visible area
  with a constant px width; zoom, pan and resize update them.
- **Acceptance criteria:** lines appear, survive a reload, follow undo / redo and the switch; not in export and
  thumbnail; old collages open without errors.
- **Notes:** New `helper-lines/helper-lines.ts` (`newHelperLinePositionMm`, offset 5 mm) and
  `canvas/helper-lines-view.ts` (`HelperLinesView`). Store: `addHelperLine`, `setHelperLinesEnabled`. The switch is a
  menu item with role `menuitemcheckbox`; a click closes the menu. `Scene.helperLines` is empty when the switch is off
  and for export / thumbnail. In crop mode the lines are drawn above the crop overlays. Not checked in the browser.

### Step 3: Select, drag, popup, delete
- **Status:** done (reviewed 2026-12-27)
- **What:** selection kind `helperLine`; click selects, drag moves (an unselected line is selected first); a new line is
  selected; popup with position field (display unit) and delete icon; live value during the drag; Delete / Backspace
  for lines; the selection is cleared when the line is gone (undo) or the switch is off.
- **Acceptance criteria:** drag = one undo step; typed value in mm and px moves the line; delete by icon and key; no
  key effect in text fields and dialogs; no reaction in crop, swap and pick mode.
- **Notes:** New `helper-lines/helper-line-popup.ts` and `delete-shortcut.ts`; `isEditable` of `undo-shortcut.ts` is
  exported. Store: `selectedHelperLine`, `updateHelperLine`, `deleteHelperLine`; `addHelperLine` selects the new line.
  Renderer callbacks `onHelperLineChange`, `onHelperLineAnchorChange`. Drag positions are rounded to 0.01 mm and clamped
  to the field limits. A press on the delete icon discards a typed value that is not committed. The popup is placed
  with CSS container query units (`container-type: size` on `.editor-canvas-area`). The sub-agent checked select, drag,
  popup, delete, undo, crop and pick mode in a browser with a temporary instance. Not checked: swap mode, touch,
  Safari, Firefox, desktop webview.

### Step 4: Elements snap to the lines
- **Status:** done (reviewed 2026-12-27)
- **What:** free lines in the snap math; move: edges and centre; photo resize: moved edge; a helper line wins over the
  grid; works with the grid off.
- **Acceptance criteria:** as in "What"; with the helper lines switch off there is no snapping to them.
- **Notes:** `geometry/snap-grid.ts` (file name kept): `SnapTargets { x, y }`, each `SnapAxis { grid | null, linesMm }`;
  `snapTargetsOf` replaces `snapGridOf`, `GridAxis` is the old `SnapAxis`. `Scene.snapTargets` and
  `PhotoTransformer.setSnapTargets` replace the `snapGrid` names in "Context". Corner resize: a helper line on one axis
  wins over the grid on the other axis. Checked by the sub-agent in Chromium with a temporary instance.

### Step 5: Lines snap to elements and page
- **Status:** done (reviewed 2026-12-27)
- **What:** a dragged line snaps to the nearest target (see decision log) within 8 screen px; Alt = free.
- **Acceptance criteria:** the line lands exactly on the edges / centres of photos and texts and on the page edges /
  centre; not on the grid.
- **Notes:** `helperLineTargetsMm` and `draggedHelperLinePositionMm` in `helper-lines/helper-lines.ts`,
  `nearestTargetMm` in `geometry/snap-grid.ts`. The snapped position is the exact target value; a free position is
  rounded to 0.01 mm. Targets outside the field limits are ignored. Checked in Chromium. Not checked for steps 4 and 5:
  other zoom levels than 93 %, touch, Safari, Firefox, desktop webview, left / top resize handles.

### Step 6: Delete key for texts and photos
- **Status:** done (reviewed 2026-12-27)
- **What:** Delete / Backspace: text = `store.deleteText`, photo = `store.removeFromCanvas`. Not in editable elements,
  not while a dialog is open, not in crop, swap and pick mode.
- **Acceptance criteria:** one undo step each; typing in the text popover never deletes the text element.
- **Notes:** `deleteSelectedElement` in `editor.page.ts`; `delete-shortcut.ts` ignores the key if the target is in an
  editable element, in `.cdk-overlay-container` (popovers, menus) or in the side panel `.editor-panel`. The popover
  surface and the side panel got `tabindex="-1"`, so that a click on an empty part keeps the focus there. Effect: after
  a selection of a photo in the side panel, Delete does nothing until the user clicks the canvas. Checked in Chromium,
  also swap mode with lines and PNG export without lines. Not checked: pick mode with the key, key during a rotate /
  resize gesture, Safari, Firefox, desktop webview, touch.

## Open questions

None.

## Current state / Next action

All steps are done; tested and approved by the developer (2026-12-27). Nothing is open.

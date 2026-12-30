# Mobile and tablet optimizations

**Ticket/Source:** none (test of the developer on an iPad, 2026-12-29)
**Branch:** `main` (decision of the developer: no feature branch)
**Status:** done

## Goal

The editor is easier to use on tablets. The test on an iPad showed that the app already works very well there. The
desktop behaviour must not change; the only visible addition there is a button to open and close the sidebar.

Developer's original wording: "Support for multitouch gestures: move view pane (canvas) with 2 fingers: now, it moves 2
photos when dragging with 2 fingers. resize view pane with 2 fingers (pinch-zoom). rotate a photo with 2 fingers
(rotation gesture). photo edit popup icons not described: maybe they need a bigger version with a small text so that the
user can see what the icon does. Collapsible sidebar menu (for smaller screens / portrait usage)"

| # | Area | Before | Wanted |
|---|---|---|---|
| M1 | Canvas: move the view | A drag with 2 fingers moves 2 photos | A drag with 2 fingers moves the view |
| M2 | Canvas: zoom the view | No pinch zoom with 2 fingers | Pinch with 2 fingers zooms the view |
| M3 | Canvas: rotate an element | Only the rotation handle | A twist with 2 fingers rotates the selected element |
| M4 | Selection toolbar | Icons without a visible description | Small text below each icon on touch devices |
| M5 | Sidebar | Always open | The user can open and close it |

## Scope

**In scope:** M1 to M5 on tablets (portrait and landscape, from approximately 744 px width); pinch zoom in crop mode; the
open/close button of the sidebar also on the desktop.

**Out of scope:** phone layout (the gestures work there, the layout is not optimized or tested); texts for the main toolbar
at the top (undo, upload, export, ...); pinch to resize an element; twist in crop mode; backend changes; changes of the
collage format (`packageFormatVersion` stays).

## Rough Architecture / Concept

- **No global `isMobile` switch.** Each part has its own check: gestures react only to touch pointers
  (`pointerType === 'touch'` / touch events), which a mouse or trackpad never sends. The toolbar texts and the "over the
  canvas" mode of the sidebar use the media query `pointer: coarse`. *Why:* an iPad identifies itself as a Mac by default,
  so user agent detection is not reliable.
- **New plain class `canvas/touch-gestures.ts`** (no Angular, like `StageNavigator`), owned by `CollageRenderer`: detects
  the second finger, cancels the running 1-finger action, decides between move, pinch and twist, reports the result.
- **Existing code stays in use:** `panBy` / `zoomBy` (`canvas/viewport.ts`) for the view, the commit functions of
  `CollageRenderer` (`commitFrame`, `commitTextBox`, `commitShapeBox`) for the rotation, the zoom of `CropMode`.
- No new library.

### Gesture rules

1. The second finger touches: a running 1-finger action (element drag, handle, helper line, view pan, crop pan) is
   cancelled. The element goes back to its start position; no commit, no undo step.
2. The app waits for a movement of approximately 10 px and compares three values in px: movement of the centre point, change
   of the finger distance, and arc length of the turn. The largest value decides. The decision stays until the fingers are
   lifted, so the view and an element never change in the same gesture. The limits must be tuned on a real iPad.
3. Result:

| Movement | Centre point (at the start) on the selected element | Other cases |
|---|---|---|
| Move or pinch | View moves and zooms | View moves and zooms |
| Twist | Element rotates around its own centre | No effect |

4. After one finger is lifted, the gesture ends. The other finger does nothing until it is lifted too. A third finger is
   ignored. No click / selection change after a gesture (`PressGestureTracker`).
5. Rotation: photos, texts and shapes. Snaps at 0/90/180/270° with a tolerance of 4°, as the rotation handle. Position and size
   do not change. One commit (one undo step) at the end. Not in swap mode and pick mode. Helper lines do not rotate.
6. Crop mode: a pinch with the centre point on the frame zooms the image in the frame (as the mouse wheel). A 2-finger move
   moves the view. Beside the frame, move and pinch are for the view. A twist has no effect.

### Sidebar rules

| Case | Layout | Start state |
|---|---|---|
| Desktop, or touch device from 1024 px width | Beside the canvas (as before) | Open |
| Touch device (`pointer: coarse`) below 1024 px width | Over the canvas | Closed |

- The state is not remembered: each time a collage opens, the start state applies. The width is still remembered.
- A change between the two layouts (the user turns the iPad) sets the start state of the new layout.
- Over the canvas: only the button closes it, not a tap on the canvas (the user sees the effect of a setting).
- Over the canvas: during a photo drag from the stash the sidebar is invisible; after the drop it is visible again.

## Context for a new agent

Paths below `frontend/src/app/features/editor/` if not given in full.

- **Sources read:** `AGENTS.md` (rules, i18n, landing page), `doc/development.md` (translations, verification), the code
  below, Konva 10.9.1 (`node_modules/konva/lib/DragAndDrop.js`, `Stage.js`).
- **Key files:**
  - `canvas/collage-renderer.ts` — owner of the stage, creates `PressGestureTracker`, `StageNavigator`, the transformers
    and `CropMode`; element drag handlers and commit functions; `applyInteractionState()` (modes).
  - `canvas/stage-navigator.ts` — pan and zoom of the stage, tracks one pointer (`press`).
  - `canvas/viewport.ts` — pure view calculations (`panBy`, `zoomBy`, `zoomTo`).
  - `canvas/crop-mode.ts` — 1-finger pan, `handleWheel` (zoom at the pointer, commit after a delay).
  - `canvas/selection-transformer.ts` — handles, rotation snap constants.
  - `canvas/photo-view.ts`, `text-view.ts`, `shape-view.ts` — draggable Konva groups; `beginGesture` / `endGesture`.
  - `canvas/helper-lines-view.ts` — draggable helper lines.
  - `toolbar/selection-toolbar.{ts,html,scss}` — toolbar of photo, text and shape; labels are `$localize` fields.
  - `editor.page.{ts,html,scss}` — `.editor-body` with `.editor-panel` (sidebar), resize handle, `.editor-canvas-area`.
  - `sidebar/sidebar-width.ts`, `sidebar/sidebar-resize-handle.ts` — width 320 to 640 px, default 400 px.
  - `photo-stash/photo-stash.ts` — `dragActive` output; the page has it in the signal `stashDragging`.
- **Konva facts (10.9.1):** Konva starts one drag for each finger. Drags start on `mousedown` / `touchstart`, not on
  `pointerdown`. `node.stopDrag()` fires `dragend`, and the handlers of the app then commit the position. A cancel must thus
  restore the start position and must not commit.
- **i18n:** all texts English with `i18n="@@editor.<key>"` or `$localize`; then
  `cd frontend && npx ng extract-i18n --format json --output-path src/locale`, and add the German text (Swiss spelling, "ss")
  to `src/locale/messages.de.json`.
- **Commands:** `cd frontend && npx ng build`. Dev app: `make dev-up`, `make dev-shell`, `make backend-run`,
  `make frontend-serve` (port 4200).
- **Domain terms:** view = visible part of the canvas; stash = photos of the collage in the sidebar tab "Photos"; swap mode /
  pick mode = the user must tap another photo.

## Decision log

- **Devices:** tablets only — *Rationale:* a phone needs its own layout; that would be a separate plan.
- **`isMobile` switch:** rejected — *Rationale:* see the architecture section.
- **View or element:** the type of the movement decides — *Rationale:* the page is almost completely covered with photos, so the
  position alone cannot decide. *Rejected:* only the position of the centre point; gesture on any photo (accidental
  rotations); 2 fingers always for the view (no rotation gesture).
- **Element gesture:** rotate only — *Rationale:* 1 finger already moves; a pinch resize would break equal frame sizes.
- **Elements:** photos, texts and shapes — *Rationale:* same handles and base code today.
- **Crop mode:** pinch zooms the image, no twist — *Rationale:* same as the mouse wheel; the slider stays for the rotation.
- **Toolbar:** text always visible on touch devices, 2 rows if necessary — *Rejected:* "More" menu, button that shows the texts.
  Short visible texts (e.g. "To front"); the full text stays as `aria-label`.
- **Sidebar layout:** over the canvas in portrait, beside it in landscape — *Rejected:* always beside, always over.
- **Sidebar button on the desktop:** yes, open at the start — *Rationale:* also useful for an iPad with a trackpad.
- **Sidebar state:** not remembered (choice of the developer; the agent recommended to remember it).
- **Photo drag from the stash:** sidebar invisible during the drag — *Rejected:* close at the drag start, stay open.
- **Review:** steps 2 to 7 without a stop, one test by the developer at the end (2026-12-30).
- **Implementation:** sub-agents; Sonnet by default, Opus only for complex steps.

- **1 finger never moves the view** (iPad test, 2026-12-30): touch presses do not pan, only 2 fingers do; mouse and pen as before.
  A swipe on the empty workspace does nothing and keeps the selection. Helper lines have a 30 px hit strip with
  `pointer: coarse` (`HELPER_LINE_COARSE_HIT_PX`; 10 px else) — *Rationale:* a finger missed the 10 px strip and moved the view.

- **IDs of new elements** (iPad test, 2026-12-30): `newUuid()` (`frontend/src/app/shared/uuid.ts`, UUID v4 with
  `crypto.getRandomValues`) replaces `crypto.randomUUID()` in `editor.store.ts` — *Rationale:* `randomUUID` exists only on HTTPS and
  `localhost`, so on `http://<LAN address>` it was not possible to add or duplicate helper lines, texts and shapes (error confirmed in
  the Safari console).

## Testing strategy

No automated tests, manual review only (the frontend has no tests). `npx ng build` after each step, then manual tests by the
developer on the iPad and on the desktop.

## Landing page

No change: the feature list on `site` does not name devices or touch input.

## Steps

### Step 1 — Sidebar: button to open and close it
- **Status:** done (reviewed 2026-12-30)
- **What:** button on all devices; closed = panel and resize handle not visible, canvas has the full width. Open at each start.
- **Acceptance criteria:** desktop and iPad landscape: the button opens and closes the sidebar, the canvas follows, the
  state of tabs, forms and scroll position survives, the width stays. Reload: open.
- **Notes:** signal `sidebarOpen` in `editor.page.ts`; button is the first item of
  `.editor-toolbar`. Closed: `.editor-panel.closed` (absolute, `opacity: 0`, `inert`), so the panel keeps its size and scroll
  position; `visibility: hidden` does not hide open Material expansion panels. After an upload or import, `showInStash()` selects
  the tab "Photos", but does not open a closed sidebar.

### Step 2 — Sidebar over the canvas in portrait
- **Status:** done (reviewed 2026-12-30)
- **What:** see "Sidebar rules": layout below 1024 px with `pointer: coarse`, start state, change of the orientation, invisible
  during a photo drag.
- **Acceptance criteria:** iPad portrait: closed at the start, open sidebar covers the canvas without moving the page, photo drag
  to any place works. Desktop with a narrow window: no change.
- **Notes:** media query only in `sidebar/sidebar-overlay.ts` (`injectSidebarOverlay()`), CSS by the class `over-canvas`
  (`z-index: 3`: above the selection toolbar, below the leave overlay). `sidebarOpen` is a `linkedSignal` of the layout. During a
  drag from the stash: class `drag-hidden` (opacity) and `inert`; the panel stays in the DOM. The CDK moves the dragged element to
  `body`, so the drag goes on; `dropPhoto` comes before `dragActive(false)`, so the drop point hits the canvas.

### Step 3 — Selection toolbar: texts on touch devices
- **Status:** done (reviewed 2026-12-30)
- **What:** with `pointer: coarse`, a short text below each icon, wraps to 2 rows if necessary.
- **Acceptance criteria:** iPad: toolbars of photo, text and shape, swap and pick mode, English and German; the popovers open at
  the correct place. Desktop: no change.
- **Notes:** texts `@@editor.toolbar.short.*` in a `.label` (`aria-hidden`, `display: none` without `pointer: coarse`). Buttons
  68 × 52 px, at most 7 in a row, dividers hidden on touch devices. Checked in a static page in headless Chrome, not on an iPad.

### Step 4 — 2 fingers move and zoom the view (M1, M2)
- **Status:** done (reviewed 2026-12-30)
- **What:** `canvas/touch-gestures.ts` with gesture rules 1 to 4; a twist has no effect yet.
- **Acceptance criteria:** iPad: move and pinch work from any place; no element moves, no undo step, no selection change.
- **Notes:** `canvas/touch-gestures.ts` (`TouchGestures`). The second finger sends a synthetic `touchcancel` to the Konva content, so
  Konva ends its drags and transforms itself; while `cancelling` is true, the commit functions of `CollageRenderer` restore the
  scene props. New: `StageNavigator.moveAndZoom()` / `cancelPress()`, `CropMode.cancelPan()`. Constant to tune:
  `DECISION_THRESHOLD_PX`; formula in `decide()`. The decision runs on `touchmove`, because `pointermove` comes for one finger at a
  time and a parallel movement would look like a twist. Tested with synthetic touches in headless Chromium, not in Safari.

### Step 5 — Twist rotates the selected element (M3)
- **Status:** done (reviewed 2026-12-30)
- **What:** gesture rule 5.
- **Acceptance criteria:** iPad: photo, text and shape rotate, snap at 0/90/180/270°, one undo step; an unselected element does not
  rotate; move and pinch above the selected element still change the view.
- **Notes:** `twistAt()`, `rotateElement()`, `endTwist()` in `collage-renderer.ts`; `snapRotationDeg()` in
  `selection-transformer.ts` (same constants as the handle); `boxContains()` in `viewport.ts`. The snap uses the free angle, so the
  user can turn out of it. The first lifted finger commits; a browser cancel restores. Tested with synthetic touches in headless
  Chromium, not in Safari.

### Step 6 — Pinch zoom in crop mode
- **Status:** done (reviewed 2026-12-30)
- **What:** gesture rule 6.
- **Acceptance criteria:** iPad: pinch on the frame zooms the image (the slider follows, one undo step), beside it the view.
- **Notes:** `CropMode.pinchAt()`; shares the anchor calculation with `handleWheel`. On the frame, a pinch changes only the crop zoom
  and a move only pans the view (no zoom). Tested in headless Chromium; not tested: Polaroid border, rotated frame.

### Step 7 — Documentation
- **Status:** done (reviewed 2026-12-30)
- **What:** `doc/architecture.md`: touch gestures, sidebar, toolbar texts.
- **Acceptance criteria:** the text agrees with the code.
- **Notes:** new section "Touch devices" in `doc/architecture.md`, and the side panel in "Photo stash and canvas".

## Open questions

- An iPad with a trackpad can report `pointer: fine`; it then gets the desktop layout. Accepted.

## Current state / Next action

Done. All steps were tested and approved by the developer on 2026-12-30 (iPad and desktop). The gesture limits
(`DECISION_THRESHOLD_PX` = 10) did not need a change. No temporary changes.

# Small fixes and bugs (collection)

**Ticket/Source:** none (collected by the developer, started 2026-12-27)
**Branch:** none
**Status:** open (collection, to be continued)

## Goal

This file collects small fixes and bugs that will be fixed later. Add new items at the end of the list.
Tick an item when it is fixed.

## Items

- [x] **Export: normalize the file name.** The collage title "Demo: Fun" gives the export name `Demo_ Fun.jpg`, with a
  space in the file name. Expected: `demo_fun.jpg`.
  - Code: `exportFileName()` in `frontend/src/app/features/editor/export/download.ts`
  - Decision (2026-12-29): lowercase the name; replace each run of whitespace or invalid file-name characters with one
    `_`; remove `_` at the start and end; keep other Unicode characters; use `collage` if nothing remains. This applies
    to PNG, JPG and `.collageomat` exports because they all use `exportFileName()`.
  - Testing: no automated tests (existing frontend strategy). Verify with `npx ng build` in `frontend/` and a manual
    export.
  - Status: done (reviewed 2026-12-29).
  - Notes: `exportFileName()` now lowercases the name, replaces runs of separators and trims outer underscores. Its doc
    comment was updated. `npx ng build` and `git diff --check` passed; the developer approved the manual JPG export.
- [x] **Settings panel: a custom page size is not shown.** A collage was created with the custom page size
  30 × 16.875 mm. The canvas and the export size (354 × 199 px at 300 DPI) are correct, but the fields "Width" and
  "Height" in the settings panel show 297 × 210 mm (A4 landscape). Expected: the fields show the size of the page.
  - Code: `setPage()` in `frontend/src/app/shared/page-size-form.ts`
  - Cause (from the code, not tested): `setPage()` sets width and height first, then `orientation`. The change event of
    `orientation` calls `syncSizeWithPreset()` while `preset` still has the old value (default page). This overwrites
    width and height with the size of the old preset. The later change to `Custom` does not restore them.
  - Risk: the next change in this section (e.g. DPI) calls `commit()` and saves the wrong size to the page.
  - Decision (2026-12-29): in `setPage()`, set `preset` first, then `orientation`, then restore `widthMm` and `heightMm`
    without emitting events. This makes the orientation change handler use the new preset and restores custom dimensions
    after preset synchronization. No other form logic changes.
  - Testing: no automated tests (existing frontend strategy). Verify with `npx ng build` in `frontend/`, then manually
    check the custom size, a subsequent DPI change, and fixed-preset orientation changes.
  - Status: done (reviewed 2026-12-29).
  - Notes: `setPage()` now sets preset and orientation before restoring width and height. `npx ng build` and
    `git diff --check` passed; the developer approved the manual custom-size, DPI and fixed-preset checks.
- [x] **Editor: size and position of the toolbar popovers.** Some popovers of the selected element (e.g. text edit) become
  very large and are most of the time not fully visible in the view area. Expected:
  - The popovers have a maximum size. Longer content scrolls automatically.
  - A popover opens at the best position: below, left or right of the toolbar of the element. Not above, because there it
    covers the element that the user edits.
  - Code: `POPOVER_POSITIONS` and `placePopover()` in `frontend/src/app/features/editor/toolbar/selection-toolbar.ts`,
    `.toolbar-popover` and `.popover-body` in `selection-toolbar.scss` (same directory)
  - Cause (from the code): the only position is below the button, and the popover can go below the window bottom (the user
    must drag it up). The maximum height is the window height minus the margins, not the free space below the toolbar.
    Thus the content scrolls only when it is higher than the full window.
  - Note: this behaviour was intentional (see the comments in the code). The fix changes that decision.
  - Decision (2026-12-30, replaces the first approach): the size of a popover does not depend on its place: 340 px wide,
    natural height up to 480 px (or the window height minus the margins), then the body scrolls. Thus it is always usable,
    also after a drag. It can go partly out of the window. Automatic placement: the first side (below, right, left) where
    the popover is fully visible; else the first side where at least 75 % is visible; else the side that shows the most.
    Right and left are beside the element (not beside the button) and above or beside the toolbar. Never above. The side
    stays while the popover is open and visible enough; after a drag the popover only follows its button.
  - Exception: if the element fills the window, no side has space. Then at least 200 × 120 px of the popover (with the
    grip bar) stay in the window, also if this covers a part of the element.
  - Toolbar (2026-12-30, request of the developer): the toolbar of the selected element goes over the side panel and is no
    longer cut at the left canvas edge. It is hidden when the element is completely left of the canvas. The canvas area
    clips it only at the top and bottom, the window at the right (`editor.page.scss`).
  - Architecture: the canvas toolbar anchor also has the bounding-box size of the selected element
    (`canvas/element-anchor.ts` through `collage-renderer.ts`, `editor-canvas.ts` and `editor.page.{ts,html}`). The
    geometry is in `toolbar/popover-placement.ts` (pure functions); `placePopover()` applies the result as offsets of the
    Angular CDK overlay. No new dependency and no content-component changes.
  - Rejected: a maximum height from the free space at the selected place (first approach, 2026-12-29/30). It shrank the
    popover to almost 0 px, also after a drag, and the side places started at the button and thus covered the element.
    Using only the canvas area as placement bounds was rejected by the developer in favour of whole-window bounds.
  - Testing: no automated tests (existing frontend strategy). Verify with `npx ng build` in `frontend/`, then manually
    check below placement, side placement near the window bottom, narrow-window fallback, scrolling and dragging.
  - Status: done (reviewed 2026-12-30).
  - Notes: popovers keep a usable size and open below, right or left of the element; the toolbar goes over the side
    panel. `npx ng build` and `git diff --check` passed; the developer approved the result.

- [x] **Collage deletion: Missing loading spinner**: When deleting a collage in the overview grid, it may take some seconds. During this time, the browser shows no indication.
        A loading spinner should be displayed during this time.
  - Code: `delete()` in `frontend/src/app/features/collages/collages.page.ts`, with `collages.page.{html,scss}`
  - Decision (2026-12-30): while the delete request runs, an overlay with a spinner and the text "Deleting…" covers the
    card of this collage and blocks its link and menu. The other cards stay usable. After an error the card is normal again.
  - Testing: no automated tests (existing frontend strategy). Verify with `npx ng build` in `frontend/` and a manual
    delete.
  - Status: done (reviewed 2026-12-30).
  - Notes: the card shows the overlay while its id is in `deletingIds`. `npx ng build` and `git diff --check` passed; the
    developer approved the result.

- [x] **Blur should not be affected by transparency**: If a gradient fill is semi-transparent, and blurred,
      then the blur is also semi-transparent. This should not be the case: The blur should also work in transparent areas.
  - Code: `glassFade()` in `frontend/src/app/features/editor/fill.ts`, used by `photo-view.ts`, `text-view.ts` and
    `shape-view.ts` in `frontend/src/app/features/editor/canvas/`
  - Cause: no technical limitation. It was a decision in `done/003-border-gradient-transparency.md` (2026-12-24): the blur
    of a gradient faded with the colour, so that 0 % opacity was invisible. Solid colours and images had a constant blur.
  - Decision (2026-12-30, replaces the decision of plan 003): the blur has full strength for all fills, also at 0 %
    opacity. `glassFade()` and its gradient masks are removed.
  - Effect: existing collages with a blurred gradient of two different opacities look different.
  - Testing: no automated tests (existing frontend strategy). Verify with `npx ng build` in `frontend/`, then manually
    check photo border, Polaroid card, text and shape with a gradient from 100 % to 0 %, and the export.
  - Landing page: no change (no new feature).
  - Status: done (reviewed 2026-12-30).
  - Notes: photo borders, Polaroid cards, texts and shapes all use the constant blur. `npx ng build` and
    `git diff --check` passed; the developer approved the result.
- [x] **New geometric shape: Heart**: a new polygon forming a Heart as geometric shape
  - Code: `traceHeart()` in `frontend/src/app/features/editor/geometry/shape-contour.ts`; new form `{ kind: 'heart' }` in
    `frontend/src/app/core/models/shape.ts`; menu item in `editor.page.html`
  - Decision (2026-12-31): the heart is an own shape type with a fixed form of
    Bézier curves, not a polygon with many corners (smooth at every size). It has no form values and no corner radius, as
    the oval. Regular ratio 1.1 (width / height). Fill, border, shadow, blur and resize work as for the other shapes.
  - Package format: `packageFormatVersion` is 2 (an older app shows a heart as an oval).
  - Testing: no automated tests (existing frontend strategy). Verify with `npx ng build` in `frontend/` and `make test`,
    then manually check add, fill, border, shadow, resize with Cmd / Ctrl, save and reload, and the export.
  - Landing page: changed `features.text.text` on `site`: en "16 fonts, ovals, polygons, stars, hearts, photo fill",
    de "16 Schriften, Ovale, Polygone, Sterne, Herzen, Fotofüllung".
  - Status: done (reviewed 2026-12-31).
  - Notes: `npx ng build`, `make test` and `git diff --check` passed; the developer approved the result.
- [x] **Export package name does not follow same rules as image export**: should follow the same rules.
  - Code: `PackageFileName()` in `backend/internal/collage/package.go`
  - Cause: the package download has a `Content-Disposition` header with the name from `PackageFileName()`. The browser
    uses this name and not the name from `exportFileName()`. The backend still had the old rules.
  - Fix: `PackageFileName()` uses the same rules as `exportFileName()`. The limit of 255 bytes stays.
  - Testing: `TestPackageFileName` (extended), then a manual package export.
  - Landing page: no change (only the file name changes).
  - Status: done (reviewed 2026-12-30).
- [x] **New helper lines: in the center of the actual viewport**: Now, if adding a helper line, it is added in the center of the collage page.
    This is unfortunate if the user is zoomed-in and off-center. So new lines should be added to the actual viewport's center.
  - Code: `newHelperLinePositionMm()` in `frontend/src/app/features/editor/helper-lines/helper-lines.ts`; `viewCentre()` in
    `canvas/stage-navigator.ts`, passed by `editor.page.ts` to `addHelperLine()` in `editor.store.ts`
  - Decision (2027-01-01, replaces the decision of `done/014-helper-lines.md`): a new line starts at the centre of the
    visible canvas area, limited to the permitted helper line positions. More lines in the same view move by 5 mm each.
    Without a view: the page centre.
  - Testing: no automated tests (existing frontend strategy). Verify with `npx ng build` in `frontend/` and manually.
  - Landing page: no change (no new feature).
  - Status: done (reviewed 2027-01-01).
- [x] **Object snapping: also snap on center of objects**: An earlier decision excluded center snapping for objects - but it seems to be a useful
    and consistent way of snapping, also for objects.
  - Code: `geometry/object-edges.ts`, `geometry/snap-grid.ts` and `canvas/collage-renderer.ts` in
    `frontend/src/app/features/editor/`
  - Decision (2027-01-01, replaces the decision of `done/029-object-snapping.md`): in a move, the centre of the element
    snaps to the edges and centres of other objects and of the page (edges do not snap to centres). Same toggle and same reach as for the
    edges, not in a resize. Priority: the nearest of helper line, object edge and object centre, then the grid.
  - Testing: no automated tests (existing frontend strategy). The math was checked with a temporary script. Verify with
    `npx ng build` in `frontend/` and manually.
  - Landing page: no change (the snapping text stays correct).
  - Status: done (reviewed 2027-01-01).

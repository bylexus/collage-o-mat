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
- [ ] **Settings panel: a custom page size is not shown.** A collage was created with the custom page size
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
  - Status: in progress.
- [ ] **Editor: size and position of the toolbar popovers.** Some popovers of the selected element (e.g. text edit) become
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
  - [ ] **Collage deletion: Missing loading spinner**: When deleting a collage in the overview grid, it may take some seconds. During this time, the browser shows no indication.
        A loading spinner should be displayed during this time.

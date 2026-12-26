# Photo stash

**Ticket/Source:** none (idea of the developer, 2026-12-26)
**Branch:** none (work on `main`, nothing committed)
**Status:** done (2026-12-26)

## Goal

A collage can contain photos that are not on the canvas, for reference or for later use. A "photo stash" in the
sidebar shows all photos of the collage. The user decides which of them are on the canvas.

Before this feature, all photos were placed on the canvas, each re-arrangement used all of them, and "delete" on the
canvas deleted the photo permanently.

## Scope

**In scope:**

- Sidebar tabs "Settings" / "Photos"; sidebar resizable with the mouse.
- Stash grid with thumbs, "Add to canvas", permanent delete, drag from the stash to the canvas.
- "Remove from canvas" instead of "Delete photo" on the canvas.
- Re-arrange uses only the photos on the canvas; one-time option "All photos from stash".
- Backend endpoint for small photo thumbs.

**Out of scope:**

- Drag from the canvas to the stash (dropped by the developer: removal is only by the toolbar button).
- Replacing a photo by a drop on it.
- Drag of a photo that is on the canvas already.
- File names in the stash (the backend does not store the original names).
- Multi-selection in the stash.
- Stash as source for the page background or the text fill.
- Collapsing the sidebar.

## Rough Architecture / Concept

- **No database change.** Stash = all photos of the collage. "On the canvas" = `isPlaced(photo.props)`
  (`frontend/src/app/core/models/photo.ts`); a photo that is not on the canvas has `props = {}`. The canvas, the
  export and the undo history support this state already.
- **Thumbs:** new endpoint `GET /api/collages/{id}/photos/{photoId}/thumb`. The backend creates a small JPEG at the
  first request and stores it beside the original. This works for existing photos without a migration.
- **Drag:** `@angular/cdk/drag-drop` 22.2.6 (already installed and used by `toolbar/selection-toolbar.html`).
  `CdkDragEnd.dropPoint` is the pointer position in client px; the canvas converts it to page mm.
- **Why:** the smallest change on top of the existing data model; no new library.

## Context for a new agent

Frontend paths are below `frontend/src/app/features/editor/` if not given in full.

**Sources read:** `AGENTS.md`, `doc/architecture.md`, `doc/agent-plans/done/013-editor-sidebar-menu.md` (sidebar:
left, was 320 px fixed, accordion groups, open state not remembered).

**Key files:**

| Path | Role |
|---|---|
| `editor.page.html` / `.scss` / `.ts` | Page: toolbar, `.editor-panel` (sidebar), canvas, selection toolbar; `openArrangement()` |
| `editor.store.ts` | State and all commands: `addToStash`, `arrange`, `placeBesidePage`, `rearrange`, `rearrangeWith`, `setCenterPhoto`, `swapPhotos`, `deletePhoto`, `commit`, `restore` |
| `layout-snapshot.ts` | Undo snapshots: the props of each photo, so "remove from canvas" can be undone |
| `arrange/beside-page.ts` | `placeBesidePage`: x = page width + 10 mm, ¼ page width, cascade of 10 mm |
| `arrange/center.ts` | `resolveCentrePhotoId`: set centre photo, else the smallest id of the given photos |
| `arrange/frame.ts` | `fullFrame`, `photoAspect`, `MIN_FRAME_SIZE_MM` |
| `settings-panel/collage-settings-panel.*` | Accordion of the sidebar |
| `settings-panel/arrangement-settings-dialog.*` | "Re-arrange…" dialog (+ `.service.ts`) |
| `settings-panel/arrangement-settings-section.*` | Mode, "Re-arrange…" and "Re-arrange again" |
| `toolbar/selection-toolbar.*` | Toolbar at the selected element; `delete` output is shared by photo and text |
| `canvas/editor-canvas.ts`, `canvas/collage-renderer.ts`, `canvas/stage-navigator.ts`, `canvas/viewport.ts` | Konva canvas; stage scale (px per mm) and position are the view transform: mm = (px - offset) / scale |
| `import/import-size.ts` | Pattern for a value in localStorage (safe read / write) |
| `backend/internal/photo/{handler,service,process}.go` | Photo routes, `OpenFile`, `Delete`, `FileStorage`, use of the decode limiter |
| `backend/internal/imaging/imaging.go` | `Process` / `DecodeLimiter`: decode, EXIF orientation, scale, JPEG |
| `backend/internal/filestore/filestore.go` | Atomic file store; `Remove` ignores missing files |

**Facts:**

- `FileName` of a photo is `<collageId>/<random><ext>`, not the original name. Deleting a collage removes the full
  directory. Duplicate and `recalc-size` work from the DB rows, so extra thumb files do not disturb them.
- `GET .../file` uses `httpapi.ServeImmutable` (cached forever, because a photo file never changes).
- No Delete key handling exists in the editor.
- Background image and text fill use a photo id and also work with a photo that is not placed.

**Commands:**

```sh
cd backend && go build ./... && go vet ./...
cd frontend && npx ng build
cd frontend && npx ng extract-i18n --format json --output-path src/locale   # then add German to messages.de.json
```

**Rules:** UI texts English with `i18n="@@<feature>.<key>"` or `$localize`; German in
`frontend/src/locale/messages.de.json` (Swiss spelling: "ss", not "ß"). No new libraries. No commits without a request
of the developer.

**Terms:** *beside the page* = workspace area right of the page, visible in the editor but not in the export.
*Placed* = on the canvas (on or beside the page).

## Decision log

- **Location:** tabs in the existing sidebar. *Rationale:* full height and no canvas width lost. Rejected: right
  panel (canvas loses width), accordion group (long scroll list), floating window (covers the drop target), second
  left sidebar, bottom panel (uses height).
- **Sidebar width:** resizable by a handle at its right edge, 320 to 640 px, default 400 px, stored in localStorage,
  double-click resets. *Rationale:* three thumbs of about 120 px fit. Rejected: server-side storage.
- **Thumb look:** square cells of about 120 px with the full image inside (not cropped), 3 columns at the default
  width; a wider sidebar adds columns. Rejected: square crop, 2 columns.
- **File name:** not shown. *Rationale:* needs a new column, and old photos would have no name.
- **Thumb source:** created at the first request, stored beside the original as `<name>_thumb.jpg`. Rejected: creation
  at import (needs a backfill), full images (slow).
- **Thumb format:** JPEG, long edge max. 320 px; does not count to the storage quota (as the collage thumbnails).
- **A photo is on the canvas at most once.** No placement table.
- **New photos** (import, upload) go to the stash only, and the "Photos" tab opens. The user places them manually or
  with a re-arrangement ("All photos from stash", or any re-arrangement of an empty canvas). No undo step, no
  re-arrange question; the choice "Re-arrange" / "Keep layout" after an import is removed. *Rationale:* changed by
  the developer after the first test (2026-12-26). Before, new photos also went to the canvas, which re-arranged the
  collage at each upload.
- **Undo / redo and new photos:** a photo that is not in the undo snapshot (added later) is taken off the canvas.
  *Rationale:* an import is no undo step now, so undo of the placement of a new photo must remove it.
- **Photo removed from the canvas** loses its look (border, shadow, adjustment, rotation, crop); placed again, it
  starts with the collage defaults. Undo restores the look.
- **"Delete photo" on the canvas becomes "Remove from canvas":** no confirm dialog, one undo step. It is no manual
  layout change (no additional re-arrange question).
- **No drag from the canvas to the stash.**
- **Delete in the stash:** permanent, with the confirm dialog, also for a photo that is on the canvas; the text of
  the dialog then says so.
- **Photo that is on the canvas:** dimmed in the stash, not draggable; a click selects it on the canvas.
- **Drop on the canvas:** centre at the pointer, ¼ of the page width, image ratio kept, in front. A drop on another
  photo is the same (no replacement).
- **Alternative to the drag:** overlay button at the bottom left of the thumb. It puts the photo beside the page (not
  on it, see `placeBesidePage`), and selects it. The delete button is at the bottom right.
- **Cascade beside the page:** added photos continue 10 mm below the last photo that is still at the beside-page
  position. Applies to the "Add to canvas" button.
- **"All photos from stash":** checkbox in the arrangement dialog, one time only, off at each opening. "Re-arrange
  again" never uses it. Rejected: stored setting (puts removed photos back each time).
- **Empty canvas:** a re-arrangement uses all stash photos; the checkbox is checked and locked.
- **Photos that do not fit** in a grid or center layout go beside the page, as before.
- **Centre photo:** only photos on the canvas count. The setting stays when the photo is removed; until it is back,
  the placed photo with the smallest id is the centre.
- **Tab at start:** "Settings". **Order in the stash:** import order.
- **Import of a photo that is only in the stash:** skipped as "already in the collage", as before.
- **Review:** the developer approved all steps in one run and tests at the end (2026-12-26).

## Testing strategy

No automated tests (project rule). Each step: `go build` / `go vet` or `ng build`. The developer tests manually at
the end. The plan is "done" only after this test.

## Steps

### Step 1 — Thumb endpoint (backend)
- **Status:** done (reviewed 2026-12-26)
- **What:** `GET /api/collages/{id}/photos/{photoId}/thumb`: owner check as `/file`; serve the stored thumb, or create
  it through the shared decode limiter, store it and serve it (immutable cache). `Delete` also removes the thumb.
- **Acceptance criteria:** the URL shows a small upright JPEG; `<name>_thumb.jpg` is in `data/photos/<collageId>/`;
  it is gone after the photo is deleted; a foreign or unknown photo gives 404.
- **Notes:** New `photo/thumb.go` (`thumbName`, `OpenThumb`), JPEG quality 80. If the save fails, the created bytes are still served. After the save, the row is checked again, so a parallel delete leaves no thumb. Tested against a temporary data directory (not: WebP originals; the delete race only by reading the code).

### Step 2 — Sidebar tabs and resize
- **Status:** done (reviewed 2026-12-26)
- **What:** tabs "Settings" (existing accordion) and "Photos"; resize handle with the width rules above.
- **Acceptance criteria:** the width survives a reload, stays in 320 to 640 px, double-click resets to 400 px; the
  canvas adapts; the accordion state survives a tab change.
- **Notes:** `sidebar/sidebar-width.ts` (localStorage key `collageomat.sidebarWidth`) and `sidebar/sidebar-resize-handle.ts` (arrow keys: 10 px). `mat-tab-nav-bar` with two `[hidden]` contents, so that the state survives a tab change.

### Step 3 — Stash grid
- **Status:** done (reviewed 2026-12-26)
- **What:** presentational component `photo-stash/`, thumbs of all photos, dimmed if placed, click on a placed photo
  selects it, delete button (permanent, confirm), empty state.
- **Acceptance criteria:** the grid agrees with the canvas, also after undo / redo, import and delete.
- **Notes:** `photo-stash/photo-stash.{ts,html,scss}`, `photoThumbUrl()` in `core/models/photo.ts`. The overlay buttons are semi-transparent and opaque on hover or focus (developer feedback). The labels are "Photo 1", "Photo 2", ... because photos have no names.

### Step 4 — Canvas rules
- **Status:** done (reviewed 2026-12-26)
- **What:** "Remove from canvas", "Add to canvas" button, cascade beside the page, re-arrange only with placed photos
  (empty canvas: all), centre photo only from placed photos.
- **Acceptance criteria:** remove / add / undo / redo work; several added photos do not cover each other fully; an
  import changes nothing on the canvas and opens the "Photos" tab.
- **Notes:** Store: `removeFromCanvas`, `addToCanvas`, `placedPhotos`, `arrange(photos)` (was `arrangeAll`). `nextBesidePageIndex` continues the cascade. After "Add to canvas" the next "Re-arrange again" asks for confirmation. Changed after the first developer test: `applyImport` is replaced by `addToStash` (new photos only in the stash). If the stored centre photo is not placed, "Set as centre" or a swap with the current centre overwrites the setting.

### Step 5 — Option "All photos from stash"
- **Status:** done (reviewed 2026-12-26)
- **What:** checkbox in the arrangement dialog for all modes; not part of the saved settings.
- **Acceptance criteria:** off at each opening; checked and locked with an empty canvas; one undo step.
- **Notes:** The dialog result is `{ settings, includeStash }`, so the option cannot get into the saved settings. Locked and off if the stash has no photo that is not on the canvas.

### Step 6 — Drag to the canvas
- **Status:** done (reviewed 2026-12-26)
- **What:** thumbs that are not placed can be dragged; a drop on the canvas places the photo at the pointer.
- **Acceptance criteria:** correct position at each zoom and pan; a drop outside the canvas changes nothing; the
  sidebar does not clip the dragged thumb; the order in the stash does not change.
- **Notes:** `CdkDrag` in a `CdkDropList` without sorting (preview at the end of `body`). `EditorCanvas.clientToPage`, `arrange/place-at.ts`, `placeOnCanvas`. Escape cancels; touch: 300 ms press. No snap to grid. Positions tested in headless Chromium at three zoom levels.

### Step 7 — Texts and docs
- **Status:** done (reviewed 2026-12-26)
- **What:** German translations, texts of the dialogs, hints and empty states that no longer agree with the
  behaviour, `doc/architecture.md`.
- **Acceptance criteria:** no untranslated text in the German UI; docs agree with the code.
- **Notes:** German terms: canvas = "Arbeitsfläche", stash = "Ablage", badge "On canvas" = "Platziert". New section in `doc/architecture.md`.

## Open questions

None.

## Current state / Next action

Done: all steps are implemented and approved by the developer (2026-12-26). No next action.

Not tested: Safari, Firefox, the desktop webview, real touch devices, imports from a
connector (only uploads, same code path), a text fill whose photo is removed from the canvas.

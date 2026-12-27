# Copy a photo in the photo stash

**Ticket/Source:** none (feature request of the developer, 2026-12-27)
**Branch:** none (work on `main`, no commits by the agent)
**Status:** done
**Builds on:** [done/018-photo-stash.md](018-photo-stash.md), [done/duplicate-collage.md](duplicate-collage.md)

## Goal

The user wants the same photo on the canvas more than one time. A photo row holds the image and its one placement,
so a photo can be on the canvas at most once. The new action "Copy photo" in the photo stash makes a second,
independent photo with its own file. The stash cells get an action menu, with room for later actions.

## Scope

**In scope:**
- Endpoint that copies one photo in its collage.
- One menu button per stash photo; it replaces the direct "Add to canvas" and "Delete" icons.
- Menu entries: "Add to canvas" (only if the photo is not on the canvas), "Copy photo", "Delete photo".

**Out of scope:** copy on the canvas or in the selection toolbar, copy of the look (border, crop, ...), shared files
between copies, multi-selection, sort order of the stash, new libraries.

## Rough Architecture / Concept

A copy is a new `photos` row plus a copy of the file. The photo id stays the id of the canvas element, so
arrangements, renderer, undo, export and layout save do not change. The backend uses the file copy code of the
collage duplicate again.

**Fixed interfaces between the steps:**

- **HTTP:** `POST /api/collages/{id}/photos/{photoId}/copy`, body `{}` with `Content-Type: application/json`
  (`httpapi.RequireJSON` rejects a POST without it) → 201 with the photo DTO (`collage.PhotoView`, same as in the
  collage detail). Unknown or foreign collage/photo → 404; over the storage limit → 409 (`quota.PhotoError`).
- **`PhotoStash`** (`photo-stash/photo-stash.ts`): new input `copying: boolean` (default `false`; disables "Copy
  photo"), new output `copyPhoto: number` (photo id), new public method `scrollToPhoto(id: number): void` (scrolls
  the cell into view after the next render). Existing inputs and outputs stay.
- **`EditorStore`:** `copyPhoto(id: number): Promise<Photo | null>` (null on an error or while another copy runs) and
  the readonly signal `copyingPhoto: Signal<boolean>`.
- **`PhotoApi`:** `copyPhoto(collageId: number, photoId: number): Observable<Photo>`.
- **i18n ids:** `editor.stash.menu` "Photo actions" (tooltip), `editor.stash.menuLabel`
  "Actions for photo ${number}:number:" (aria-label), `editor.stash.copy` "Copy photo", `editor.copyPhoto.done`
  "Photo copied". Kept: `editor.stash.add`, `editor.stash.delete`. Removed: `editor.stash.addLabel`,
  `editor.stash.deleteLabel`.

## Context for a new agent

- **Backend:** `backend/internal/photo/`: `handler.go` (routes), `service.go` (`Upload`, `Delete`, `find`),
  `collage_photos.go` (`copyPhoto`, `CopyAllForCollage` of the collage duplicate), `store.go` (`Create` with quota
  check), `model.go` (unique index `idx_photos_source` on `collage_id, connector_id, source_asset_id`; rows with a NULL
  `connector_id` do not conflict).
- **Frontend:** `frontend/src/app/features/editor/`: `photo-stash/` (presentational), `editor.store.ts` (`addToStash`,
  `deletePhoto`), `editor.page.ts` / `.html` (owner of the stash); `frontend/src/app/core/api/photo.api.ts`.
- **Menu pattern:** `mat-menu` in `editor.page.html` (import menu) and `features/collages/collages.page.html`.
- **Rules:** `AGENTS.md`, `doc/architecture.md`; UI texts English with i18n ids, German in
  `frontend/src/locale/messages.de.json` (Swiss spelling, no "ß", "du" form). Extraction:
  `cd frontend && npx ng extract-i18n --format json --output-path src/locale`.
- **Undo:** a photo that is not in the snapshot (added later) is taken off the canvas, but stays in the stash.

## Decision log

- **Model:** duplicate the photo row and file — *Rationale:* small change, low risk. Rejected: separate `placements`
  entity (new table, migration, changes in about 28 editor files, no automated tests).
- **Result of a copy:** stash only, `props = {}`, no look, no undo step, the same as an upload. Rejected: placement
  on the canvas like the original; always on the canvas.
- **Menu:** all actions in the menu, only one icon per cell (choice of the developer). Rejected: "Add to canvas" as a
  direct icon; a menu with "Copy" only.
- **Database:** the copy has `connector_id = NULL` and keeps `source_asset_id` — *Rationale:* no migration, the
  protection against double imports stays. Accepted effect: if the original is deleted and the copy stays, the import
  dialog does not show the asset as "Imported". Rejected: remove the unique index.
- **Position:** end of the stash (id order), scroll to the copy and message "Photo copied". Rejected: no scroll; next
  to the original (needs a sort field).
- **Double click:** "Copy photo" is disabled while a copy request runs.
- **Plan 021:** the draft `021-select-background-photo.md` also changes the stash cells. The developer does not want a
  note there. Its pick mode must switch off the menu button instead of the add and delete icons.
- **Work mode:** all steps in parallel sub-agents (developer, 2026-12-27); each step owns its files.

## Testing strategy

No automated tests (project rule). `go build ./... && go vet ./...` in `backend/` (also with `-tags desktop`),
`npx ng build` in `frontend/`, then the manual test of the developer.

## Steps

### Step 1 — Backend: copy endpoint
- **Status:** done (reviewed 2026-12-27)
- **Files:** `backend/` only
- **What:** route, handler and `Service.Copy`; share the copy code with `CollagePhotos`.
- **Acceptance criteria:** 201 with a new row (`connector_id` NULL, `props` `{}`) and a new file; 404 and 409 as above; the
  collage duplicate works as before (it keeps connector and props).
- **Notes:** `Service.Copy`; `copyPhoto` in `collage_photos.go` is now a package function for the copy and the collage duplicate. Checked with curl on temporary data: 201, 404 (foreign, unknown), 409 (limit), copy of a connector photo, collage duplicate keeps the props, delete of the original keeps the copy.

### Step 2 — Stash menu
- **Status:** done (reviewed 2026-12-27)
- **Files:** `frontend/src/app/features/editor/photo-stash/` only
- **What:** one menu button per cell with the three entries; `copying`, `copyPhoto`, `scrollToPhoto`.
- **Acceptance criteria:** works with mouse, touch and keyboard; a click on the menu starts no drag and no selection.
- **Notes:** One shared `mat-menu` with lazy content. Tested in the browser by the developer.

### Step 3 — Copy in the editor
- **Status:** done (reviewed 2026-12-27)
- **Files:** `core/api/photo.api.ts`, `features/editor/editor.store.ts`, `editor.page.ts`, `editor.page.html`
- **What:** API call, store method with message and error, connection to the stash, scroll to the copy.
- **Acceptance criteria:** a copy of a placed or not placed photo appears at the end of the stash; original and copy can
  both be on the canvas; delete of one keeps the other; the state is the same after a reload.
- **Notes:** As planned. Tested in the browser by the developer.

### Step 4 — Texts and documentation
- **Status:** done (reviewed 2026-12-27)
- **Files:** `frontend/src/locale/messages.de.json`, `doc/architecture.md`
- **What:** German texts, stash and API description. `messages.json` is extracted after steps 2 and 3.
- **Acceptance criteria:** same ids in `messages.json` and `messages.de.json`.
- **Notes:** `messages.json` extracted; same ids in both files.

## Open questions

None.

## Current state / Next action

Done. All steps are implemented, and the developer tested them on 2026-12-27. No next action.

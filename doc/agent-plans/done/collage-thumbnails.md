# Collage thumbnails in the collage list

**Ticket/Source:** none (idea of the developer, 2026-11-29; planned 2026-12-06)
**Branch:** none
**Status:** done (implemented; manual test by the developer open)

## Goal

The collage list shows a small thumbnail of each collage, and the list changes from a table to a
card/grid view. The editor makes and updates the thumbnail automatically in the background. A new
thumbnail on each save is too much work, so the editor makes one at most every 30 s while the user
edits, plus one when the user leaves the editor. The thumbnail can be a bit out of date; that is
accepted.

Developer's original wording: "in the collage list, a small thumbnail of the collage should be displayed.
this is created / upated automatically. when exactly has to be defined: it will be too much to generate a
thumb on each save - so this has to be done either periodically (when something changed, e.g. all 1
minutes), or otherwise (e.g. on list load / thumb image request when the thumb is older than the last
collage change)"

## Scope

**In scope:**
- Backend: store one JPEG thumbnail per collage as a file, upload (PUT) and serve (GET) it (owner only),
  delete it with the collage, copy it on duplicate, show its version in the collage list API.
- Frontend editor: render the thumbnail with the export renderer and the images that the editor has
  loaded already; upload it throttled (max. 1 per 30 s), on tab hidden, on editor leave (with loader),
  and on editor open if it is missing or stale.
- Frontend list: replace the table with a card grid (square cover image or placeholder icon, name, last
  change, three-dot menu with Rename / Duplicate / Delete). i18n en + de.
- Docs.

**Out of scope:**
- Rendering on the server (no Go page renderer, no headless browser).
- Generating missing thumbnails from the list page (the list never renders; it shows a placeholder).
- A one-time generation for existing collages (they get a thumbnail on the next editor open).
- Storage quota for thumbnails (not counted).
- Encrypted collages (`doc/agent-plans/006-encrypted-photos.md`, not implemented): this feature ignores
  encryption. A note is added to that plan (step 6).
- A table/grid toggle (the table is removed).
- Page format, photo count and storage size in the list (removed with the table; the data stays in the
  API).

## Rough Architecture / Concept

- **Render in the frontend (editor only).** The collage page is rendered only in the frontend (Konva).
  `renderPageImage` (`frontend/src/app/features/editor/canvas/page-image-renderer.ts`) is the offscreen
  export renderer and is used only by the export dialog. It gets an optional map of images that are
  already loaded (from the editor's `ImageCache` in `CollageRenderer`), so the thumbnail does not load
  and decode the (possibly original-size) photos again. A new function renders at max. edge 512 px as
  JPEG quality 0.8. Drawing + encoding at this size is cheap.
- **Throttle in the editor.** A small plain class (`ThumbnailUpdater`) holds a "changed since the last
  thumbnail" flag. Set after each successful layout save. It renders + uploads when the flag is set and
  the last thumbnail is older than 30 s (one limit, no idle condition), on `visibilitychange` → hidden
  (upload with `fetch(..., { keepalive: true })`), on editor leave (async `canDeactivate` guard with a
  loader overlay, max. 5 s), and once on editor open if the stored thumbnail is missing or older than the
  collage's `updatedAt`.
- **Store as a file in the backend.** `<DATA_DIR>/thumbs/<collageId>.jpg`, and a nullable column
  `collages.thumbnail_updated_at` (version + stale check). The upload is decoded and re-encoded with
  `backend/internal/imaging` (like the avatar). The upload changes only `thumbnail_updated_at`, not
  `updated_at` ("Last change" stays the same).
- **Owner check on GET and PUT** with the same pattern as the photo files: `requireAuth`, then
  `FindForUser(userID, id)`; foreign, unknown, or no thumbnail → 404.

## Context for a new agent

- **Sources read:**
  - `AGENTS.md`: stack (Go 1.27 stdlib `net/http` + GORM + pure-Go SQLite; Angular 22 standalone +
    signals + Angular Material + Konva), layering rules, no automated tests, verify with
    `go build ./... && go vet ./...` and `npx ng build`, all UI texts English + i18n
    (`i18n="@@<feature>.<key>"`, `$localize`), no new libraries without approval, no commits unless asked.
  - `doc/architecture.md`: data dir layout (`<DATA_DIR>/collageomat.db`, `<DATA_DIR>/photos/<collageId>/<photoId>.<ext>`),
    domain packages, API table (`GET /api/collages` list entry has `id`, `name`, `settings`, `photoCount`,
    `sizeBytes`, `updatedAt`), storage quota rules, admin user delete calls `collage.Service.Delete` per
    collage.
- **Key files and directories:**
  - `backend/internal/collage/model.go` — `Collage` (add `ThumbnailUpdatedAt *time.Time`).
  - `backend/internal/collage/service.go` — `Service` (`List`, `Get`, `Delete`, `SaveLayout`),
    `Summary`; `Delete` must also remove the thumbnail file.
  - `backend/internal/collage/duplicate.go` — `Duplicate` (transaction, cleanup of files after a
    rollback with `outerCtx`); copy the thumbnail here.
  - `backend/internal/collage/store.go` — `GormStore` (`FindForUser`, `ListByUser`, `UpdateName`, ...).
  - `backend/internal/collage/handler.go` — routes and `summaryResponse` / `toSummaryResponse`.
  - `backend/internal/photo/handler.go` — `file` handler: pattern for owner-checked file serving
    (`requireAuth`, service checks owner, `Cache-Control: private, max-age=31536000, immutable`,
    `X-Content-Type-Options: nosniff`, `http.ServeContent`).
  - `backend/internal/profile/service.go` — `SetAvatar`: pattern for upload size limit
    (`io.LimitReader`, `apperr.ErrTooLarge`) and `imaging.Process(data, format, imaging.Options{MaxEdge, Quality})`.
    Note: the avatar is stored as a BLOB in table `user_avatars`; the thumbnail is stored as a file (see
    decision log).
  - `backend/internal/imaging/imaging.go` — `Format(contentType)`, `Process(data, format, Options)`,
    `Options{MaxEdge, Square, Quality}`, `Result{Data, MimeType, Ext, Width, Height}`.
  - `backend/internal/config/config.go` — `PhotosDir()`; add `ThumbnailsDir()` (`<DATA_DIR>/thumbs`).
  - `backend/internal/photo/` `NewDiskStorage(cfg.PhotosDir())` — pattern for a disk store.
  - `backend/cmd/collageomat/main.go` — composition root (`collage.NewService(...)` at about line 228,
    AutoMigrate list at about line 191).
  - `frontend/src/app/features/editor/canvas/page-image-renderer.ts` — `renderPageImage(content, options)`,
    `loadPhotoImages`, `loadBackgroundImage`, `createStage`, `drawScene`, `encodeCanvas`.
  - `frontend/src/app/features/editor/export/page-export.ts` — `ExportContent`, `ExportOptions`,
    `exportPixelSize`, `PixelSize`, `ExportError`.
  - `frontend/src/app/features/editor/canvas/collage-renderer.ts` — `CollageRenderer`, holds
    `images = new ImageCache(...)` (line ~91).
  - `frontend/src/app/features/editor/canvas/image-cache.ts` — `ImageCache` (keyed by photo id),
    `isLoaded`, `loadImage`.
  - `frontend/src/app/features/editor/canvas/editor-canvas.ts` — `EditorCanvas` component, owns the
    `CollageRenderer`.
  - `frontend/src/app/features/editor/editor.store.ts` — `EditorStore`: `AutoSaver` (`saveLayout`),
    `exportContent` computed, `load(id)`, `DestroyRef` hook that flushes the auto-save.
  - `frontend/src/app/features/editor/auto-saver.ts` — `AutoSaver` (debounce 1 s, `flush()`).
  - `frontend/src/app/features/editor/editor.page.ts` — `EditorPage`; `openExport()` is the only caller
    of `renderPageImage`; `(window:beforeunload)` warning.
  - `frontend/src/app/app.routes.ts` — route `collages/:id` (editor, lazy `loadComponent`); add
    `canDeactivate` here.
  - `frontend/src/app/core/api/collage.api.ts` — `CollageApi` (only place with `HttpClient` for
    collages); add thumbnail upload + URL helper.
  - `frontend/src/app/core/models/collage.ts` — `CollageSummary` (add `thumbnailUpdatedAt`).
  - `frontend/src/app/features/collages/collages.page.{html,scss,ts}` — the list (now a `mat-table`).
  - `frontend/src/locale/messages.json`, `frontend/src/locale/messages.de.json` — i18n (en, de).
- **Existing patterns to follow:** owner-checked file GET → `backend/internal/photo/handler.go` `file`;
  upload + re-encode → `backend/internal/profile/service.go` `SetAvatar`; plain non-Angular classes in
  the editor (`auto-saver.ts`, `image-cache.ts`); i18n ids like `@@collages.<key>`.
- **Commands:**
  - Host: `make dev-up && make dev-shell`
  - Container: `make install`, `make backend-run` (:8080), `make frontend-serve` (:4200, proxies `/api`)
  - Verify backend: `cd backend && go build ./... && go vet ./...`
  - Verify frontend: `cd frontend && npx ng build`
  - i18n extraction: see `doc/development.md` (check the exact command there before step 5).
- **Environment / prerequisites:** dev container; a user (`collageomat user add`); some collages with
  photos.
- **Domain terms:** *collage* = one page with photos and texts; *layout save* = `PUT /api/collages/{id}/layout`
  by the auto-saver; *stale thumbnail* = `thumbnailUpdatedAt == null || thumbnailUpdatedAt < updatedAt`.
- **External references:** `fetch` `keepalive` (body limit 64 KiB per page for all keepalive requests):
  https://developer.mozilla.org/en-US/docs/Web/API/RequestInit#keepalive

## Decision log

- **Where to render:** in the frontend editor with `renderPageImage` — *Rationale:* the only page
  renderer is in the frontend; a Go renderer would be large work and look different; a headless browser
  is a heavy dependency. `renderPageImage` is used only by the export, so the editor canvas is not
  affected. *Rejected:* backend renderer, headless browser, snapshot of the live editor stage (would need
  to hide transformer, snap grid and workspace → flicker).
- **Reuse loaded images:** `renderPageImage` gets optional pre-loaded images (editor `ImageCache`);
  images that are not loaded yet are loaded with `loadImage` as before. *Rationale:* photos can be
  originals; loading/decoding them again is the expensive part.
- **Update trigger while editing:** one limit of 30 s: render + upload when the flag "changed since
  last thumbnail" is set and the last thumbnail is older than 30 s; also while the user continues to
  edit. *Rejected:* idle 10 s/30 s + 60 s minimum gap (two timers, more complex).
- **Flag source:** set after each successful layout save (the thumbnail shows the saved state); cleared
  after a successful upload.
- **Tab hidden:** on `visibilitychange` → `hidden`, if the flag is set: render and upload with
  `fetch(..., { method: 'PUT', keepalive: true, credentials: 'same-origin' })` in `CollageApi`
  (Angular `HttpClient` uses XHR in this app — `provideHttpClient` without `withFetch` — and cannot do
  keepalive). Best effort; the cookie session needs no extra header. If the blob is larger than 60 KB,
  use a normal request (keepalive limit 64 KiB).
- **Editor leave (route change):** async `canDeactivate` guard on `collages/:id`; if the flag is set,
  show a small loader overlay ("Updating preview…") while it flushes the auto-save, renders and uploads.
  Max. 5 s; on timeout or error: log (`console.warn`), navigate anyway, no error message. *Rationale:*
  the existing `DestroyRef` hook is fire-and-forget and the editor is gone when it runs, so no loader is
  possible there.
- **Editor open:** after all images are loaded, if the thumbnail is stale or missing, render + upload
  once. Covers existing collages, lost uploads, and closed tabs.
- **Size / format:** max. edge 512 px (page aspect, no crop in the file), JPEG quality 0.8 (about
  30–60 KB). *Rejected:* 400 px (soft on HiDPI), WebP (Safari encoding support).
- **Storage:** file `<DATA_DIR>/thumbs/<collageId>.jpg` + nullable column `collages.thumbnail_updated_at`.
  *Rejected (by the developer):* BLOB table `collage_thumbnails` like `user_avatars`, although it would
  give delete/duplicate through the DB.
- **Upload does not change "Last change":** the PUT sets only `thumbnail_updated_at` with `UpdateColumn`
  (GORM), so `updated_at` stays the same.
- **Server validation:** max. request body 1 MB (413 if larger); accepted types through
  `imaging.Format` (jpeg/png/webp); re-encode with `imaging.Process` to JPEG, `MaxEdge: 512`,
  `Quality: 80`. Write to a temp file in the same dir, then rename (atomic replace).
- **Owner check:** GET and PUT use `requireAuth` and `Service` loads the collage with `FindForUser(userID, id)`.
  Foreign, unknown, or no thumbnail → 404 (not 403: does not show that a foreign collage exists).
  GET headers: `Content-Type: image/jpeg`, `Cache-Control: private, max-age=31536000, immutable`,
  `X-Content-Type-Options: nosniff`, served with `http.ServeContent`. The URL has `?v=<unix ms of
  thumbnailUpdatedAt>` to bust the cache.
- **Quota:** thumbnails do not count towards the storage limit.
- **Delete:** `collage.Service.Delete` removes the thumbnail file after the row delete; a missing file
  is not an error; other file errors are logged (`slog.Error`), not returned. Admin user delete uses
  `collage.Service.Delete`, so it is covered.
- **Duplicate:** copy the thumbnail file and the `thumbnail_updated_at` value of the source inside the
  `Duplicate` transaction; a missing source file → no thumbnail for the copy (column null), not an error.
  On rollback, the existing cleanup also removes the copied thumbnail file. The copy's `updated_at` is
  newer, so it is re-rendered on its first editor open.
- **List API:** list / create / rename / duplicate entries get `thumbnailUpdatedAt` (ISO time or `null`).
- **List layout:** card grid replaces the table. *Rejected:* new table column, table + grid toggle.
- **Card image box:** square, `object-fit: cover`, centred. *Rejected:* 4:3 cover (cuts ~47% of an A4
  portrait page), square contain, page aspect with variable height.
- **Card content:** image, name, last change; actions Rename / Duplicate / Delete in a three-dot menu;
  click on the card opens the editor. Page format, photo count and size are no longer shown.
- **No thumbnail:** placeholder with a Material icon (e.g. `photo_library`) on a neutral background.
- **Encrypted collages:** out of scope; note in `doc/agent-plans/006-encrypted-photos.md`.

## Testing strategy

No automated tests (project rule). Each step: `go build ./... && go vet ./...` (backend) and/or
`npx ng build` (frontend), then manual review by the developer with the test steps of the step.

## Steps

### Step 1 — Backend: storage, API, delete, duplicate
- **Status:** done (build only; developer tests at the end)
- **What:**
  - `Collage.ThumbnailUpdatedAt *time.Time` (AutoMigrate adds the column).
  - `config.ThumbnailsDir()` (`<DATA_DIR>/thumbs`), created on start.
  - Small disk store for thumbnails in package `collage` (interface in `collage`, implementation e.g.
    `collage/thumbnail_files.go`): write (temp + rename), open, copy, delete.
  - `Service.SetThumbnail(ctx, userID, id, contentType, body)` and `Service.OpenThumbnail(ctx, userID, id)`.
  - Routes `PUT /api/collages/{id}/thumbnail` (204) and `GET /api/collages/{id}/thumbnail`.
  - `Delete` and `Duplicate` handle the file; list DTO `thumbnailUpdatedAt`.
  - Wire it in `main.go`.
- **Acceptance criteria:**
  - Build + vet pass.
  - `curl -X PUT --data-binary @x.jpg -H 'Content-Type: image/jpeg'` with a session cookie → 204; file
    in `data/thumbs/<id>.jpg` (max. 512 px); `GET /api/collages` shows `thumbnailUpdatedAt`; `updatedAt`
    is unchanged.
  - GET with the owner session → image with the headers above; with another user's session or without
    a thumbnail → 404; without a session → 401.
  - Body > 1 MB → 413; non-image → 400.
  - Duplicate → copy has its own file; Delete → file is gone.
- **Notes:** implemented 2026-12-06 (sub-agent); `gofmt`, `go build`, `go vet` pass; curl test open
  (developer tests at the end).
  - New file `backend/internal/collage/thumbnail_files.go`: interface `ThumbnailFiles`,
    `DiskThumbnails`, `NewDiskThumbnails(dir)` (write via temp + rename, open, copy, delete).
  - `collage.NewService(..., thumbs ThumbnailFiles)` (+ the shared `*imaging.DecodeLimiter`, see
    below); `Store.SetThumbnailUpdatedAt` / `GormStore.SetThumbnailUpdatedAt` (`UpdateColumn`).
  - `Service.SetThumbnail(ctx, userID, id, contentType, body io.Reader)`: owner check first, then
    type/size; `Service.OpenThumbnail(ctx, userID, id)`.
  - `config.ThumbnailsDir()`; created on start in `main.go`.
  - Added after review: `SetThumbnail` uses the server-wide `imaging.DecodeLimiter` (like
    `SetAvatar`); `detailResponse` (`GET /api/collages/{id}`) has `updatedAt` and
    `thumbnailUpdatedAt` (needed for the stale check on editor open; `CollageDetail` in the frontend
    too).
  - Fixed in step 6: the CSRF middleware `httpapi.RequireJSON`
    (`backend/internal/httpapi/middleware.go`) rejected `PUT /api/collages/<id>/thumbnail` with
    `image/jpeg` (415). It now allows image types on that path (helper `isCollagePath(path, suffix)`
    replaces `isUploadPath`). A non-image Content-Type (e.g. `text/plain`) gets 415 from the
    middleware, not 400.

### Step 2 — Frontend: renderer with pre-loaded images, thumbnail render, API client
- **Status:** done (build only; developer tests at the end)
- **What:**
  - `page-image-renderer.ts`: internal core that renders a given pixel size with optional pre-loaded
    images (photo id → `HTMLImageElement`, plus the bg image), falls back to `loadImage`; `renderPageImage`
    keeps its signature and behaviour; new `renderThumbnail(content, images?)` → JPEG blob, max. edge 512,
    quality 0.8.
  - `CollageRenderer` (and `EditorCanvas`) expose the loaded images (only `isLoaded` ones).
  - `CollageSummary.thumbnailUpdatedAt`; `CollageApi.uploadThumbnail(id, blob)` (HttpClient),
    `CollageApi.uploadThumbnailKeepalive(id, blob)` (fetch keepalive), `thumbnailUrl(summary)`.
- **Acceptance criteria:** `npx ng build` passes; export (PNG/JPG, several dpi) works as before.
- **Notes:** implemented 2026-12-06 (sub-agent), `npx ng build` passes; browser test open (developer
  tests at the end). Public APIs:
  - `page-image-renderer.ts`: `type PreloadedImages = ReadonlyMap<number, HTMLImageElement>` (photo id;
    the bg photo uses the same key, like the editor's `ImageCache`), `renderThumbnail(content, images?)`,
    `THUMBNAIL_MAX_EDGE_PX = 512`, `THUMBNAIL_JPEG_QUALITY = 0.8`. `renderPageImage` unchanged
    (calls the shared core without pre-loaded images). A bg file without `photoId` is loaded by URL.
  - `ImageCache.loaded()`, `ImageCache.allSettled()` (failed loads count as settled), optional
    `onSettled` constructor callback.
  - `CollageRenderer.loadedImages()`, `allImagesLoaded()`, new required callback
    `RendererCallbacks.onImagesSettled`.
  - `EditorCanvas.loadedImages()`, `allImagesLoaded()` (false before the renderer exists), output
    `imagesSettled` (fires only when the last pending load ends — not if nothing had to load, so check
    `allImagesLoaded()` first).
  - `CollageSummary.thumbnailUpdatedAt: string | null`; free function
    `thumbnailUrl(collageId, thumbnailUpdatedAt)` in `core/models/collage.ts` (like `photoFileUrl`).
  - `CollageApi.uploadThumbnail(id, blob): Observable<void>`,
    `CollageApi.uploadThumbnailKeepalive(id, blob): Promise<void>`.

### Step 3 — Frontend: editor thumbnail job
- **Status:** done (build only; developer tests at the end)
- **What:** plain class `ThumbnailUpdater` in `frontend/src/app/features/editor/` (flag, 30 s limit,
  one job at a time, errors only logged), connected in `EditorStore`/`EditorPage`: flag after each
  successful save, `visibilitychange` → hidden with keepalive upload, stale/missing check on open after
  all images are loaded. Not part of undo/redo; does not block the editor.
- **Acceptance criteria:** while editing, the network tab shows at most 1 `PUT .../thumbnail` per 30 s,
  only after changes; switching the tab after a change sends one keepalive PUT; opening a collage with
  no or a stale thumbnail sends one PUT after the photos are shown; opening an up-to-date one sends none.
- **Notes:** implemented 2026-12-06 together with step 4 (sub-agent); `npx ng build` passes; browser
  test open.
  - `frontend/src/app/features/editor/thumbnail-updater.ts`: `ThumbnailUpdater` (`markChanged()`,
    `updateNow({ keepalive? })`, `hasChanges()`, `dispose()`); timer fires at last job start + 30 s
    only while the flag is set; flag cleared at job start, set again on failure; keepalive only if
    `blob.size <= 60_000`.
  - `EditorStore` owns it: `saveLayout()` calls `markChanged()` after a successful PUT (AutoSaver
    unchanged); `setThumbnailImages()`, `updateThumbnailIfStale()`, `updateThumbnailOnHide()`,
    `hasPendingLeaveWork()`, `saveAndUpdateThumbnail()`. `DestroyRef`: `dispose()` first, then the
    existing flush.
  - `EditorPage`: `(document:visibilitychange)` host listener; open check runs once after
    `canvas.sceneRendered()` (new signal on `EditorCanvas`; before the first render
    `allImagesLoaded()` is wrongly true) and `allImagesLoaded()` / `(imagesSettled)`.
  - Decisions taken during implementation: no wait before the first upload of a session (the first
    save after open uploads at once); a successful photo delete also sets the flag (does not always
    cause a layout save); `setDisplayUnit` saves and so sets the flag (harmless extra upload); tab
    hidden does not flush a pending auto-save first (changes of the last second can be missing; next
    save / open check fixes it).

### Step 4 — Frontend: leave guard with loader
- **Status:** done (build only; developer tests at the end)
- **What:** `canDeactivate` on route `collages/:id`; if the flag is set (or the auto-save is not
  saved): loader overlay, flush save, render + upload, max. 5 s, then allow navigation in all cases.
  i18n text for the loader (en + de).
- **Acceptance criteria:** change something, click "back to list" at once → short loader → list shows
  the new image. With the backend stopped → loader max. 5 s, then navigation. Without changes → no
  loader.
- **Notes:** implemented 2026-12-06 (sub-agent); `npx ng build` passes; browser test open.
  `frontend/src/app/features/editor/editor-leave.guard.ts` (`CanDeactivateFn<EditorPage>`, type-only
  import keeps the editor lazy) → `EditorPage.prepareLeave()`: no pending work → `true` at once;
  else `leaving` signal shows a full-editor overlay (blocks input) with spinner and
  `@@editor.thumbnail.updating` ("Updating preview…" / "Vorschau wird aktualisiert…"), flush + render
  + upload raced with 5 s, always resolves `true`. If the guard timed out, the save still finishes in
  the `DestroyRef` flush but no new thumbnail starts (next open finds it stale).

### Step 5 — Frontend: collage list as card grid
- **Status:** done (build only; developer tests at the end)
- **What:** replace the `mat-table` in `collages.page.*` with a responsive card grid (CSS grid,
  `repeat(auto-fill, minmax(220px, 1fr))`): square cover image (`?v=` URL) or placeholder icon, name,
  last change, three-dot `mat-menu` (Rename / Duplicate / Delete, existing handlers), card click opens
  the editor, keyboard accessible (link/focus). Remove now unused columns/fields from the page. i18n
  en + de.
- **Acceptance criteria:** list shows cards with images/placeholders; all actions work; new image after
  editing; loading/error/empty states as before; German UI texts are correct.
- **Notes:** implemented 2026-12-06 (sub-agent); `npx ng build` passes; browser test open.
  - Card click: the name `routerLink` has a `::after` overlay over the full card (no extra `(click)`);
    the menu button is above it (`z-index: 1`). Focus: primary outline on `:focus-within`.
  - Image load error → placeholder; signal `failedThumbnails` with key `<id>:<thumbnailUpdatedAt>`, so
    a new version is tried again.
  - Menu items with icons (`edit`, `content_copy`, `delete`); page `max-width` 1000 px kept.
  - i18n: added `collages.card.updatedAt`, `collages.card.menu`; removed `collages.column.*` (per
    `doc/development.md`); reused `collages.action.*`. `messages.json` regenerated with
    `ng extract-i18n`.

### Step 6 — Docs
- **Status:** done (developer reads at the end)
- **What:** `doc/architecture.md` (data dir `thumbs/`, model column, API rows, list DTO, editor thumbnail
  job, leave guard); note in `doc/agent-plans/006-encrypted-photos.md` (encrypted collages must not have a
  plain thumbnail; delete an existing one when encryption is turned on); set this plan to done and move
  it to `doc/agent-plans/done/`.
- **Acceptance criteria:** developer reads the docs.
- **Notes:** done 2026-12-06 (sub-agent): `doc/architecture.md` (overview, `collage`/`imaging` rows,
  storage quota, new section "Collage thumbnails", frontend rows, data model, API rows, CSRF exception
  list), `doc/agent-plans/006-encrypted-photos.md` (section "Related features"), `doc/deployment.md`
  (backup list incl. `thumbs/`), `doc/development.md` (`COLLAGEOMAT_DATA_DIR` row). i18n id
  `editor.thumbnail.updating` added to `messages.json` (extract) and `messages.de.json`; both have 687
  ids. The docs agent found the missing CSRF exception (see step 1 notes); fixed.

## Open questions

- None.

## Current state / Next action

Plan approved by the developer on 2026-12-06. The developer chose: stay on `main`, run all steps
without a review gate per step (sub-agents), test everything at the end. All 6 steps are implemented;
`gofmt -l`, `go build ./...`, `go vet ./...` and `npx ng build` pass. Nothing is committed.
Next action: manual test by the developer (acceptance criteria of steps 1–5); fix findings; commit
only on request.

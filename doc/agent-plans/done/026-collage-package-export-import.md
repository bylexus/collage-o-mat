# Export and import a collage as a package

**Ticket/Source:** none (idea and inputs of the developer, 2026-12-29)
**Branch:** none (work on `main`, uncommitted)
**Status:** done (2026-12-29)

## Goal

The user exports one collage completely as one package file: photos, settings, texts and shapes. The user imports this
package on the same or another instance. The result is always a new collage that looks the same and can be edited.

Developer's original wording:

- "export a single collage completely in a package (e.g. zip), including photos and settings. then, such a package can be
  imported on another instance."
- "export: in 3-dot menu in the collage grid view, and in the collage edit view as 3rd option in the export menu"
- "import: in the collage grid view only, import btn that let the user choose a package. always creates a new collage, no
  import into existing one."
- "on errors / unsupported features: show report at the end, import what's possible."

## Scope

**In scope:** package format, export (collage list, export dialog of the editor), import (collage list only), report of
the import problems, desktop app, German texts, documentation, one text on the landing page.

**Out of scope:** import into an existing collage, export of more than one collage, transfer between two instances,
removal of photo metadata, a report that names the unsupported settings, a system setting for the maximum size, new
libraries, automated tests.

## Rough Architecture / Concept

The backend makes and reads the package with `archive/zip` (Go standard library). The `collage` service orchestrates, as
for "Duplicate" (`backend/internal/collage/duplicate.go`): the `collage` package must not import `photo`, so all photo
work goes through the `collage.Photos` interface (implemented in `backend/internal/photo/collage_photos.go`).

- **Export:** the server streams the ZIP. The browser downloads it directly (no blob in the browser memory).
- **Import:** the server writes the upload to a temporary file (`archive/zip` needs random access), checks all content,
  then makes the collage in one transaction with new photo ids, text ids and shape ids.
- **Report:** the import answer has a list of warnings (key + params, like the API errors). The frontend shows them.

**Why this architecture:** it uses the existing id mapping and storage limit code, needs no new library, and large
packages do not fill the memory of the server or the browser.

### Package format (version 1)

File name `<collage name>.collageomat`, content ZIP. Photos use the method "Store" (already compressed).

| Entry | Content |
|---|---|
| `manifest.json` | `{"format": "collageomat-collage", "formatVersion": 1, "exportedAt": "<RFC 3339>"}` |
| `collage.json` | `{"name", "settings", "photos": [{"id", "file", "mimeType", "props"}], "texts": [{"id", "props"}], "shapes": [{"id", "props"}]}` |
| `photos/<id>.<ext>` | Stored photo files, unchanged. `<id>` is the photo id of the source collage |
| `thumbnail.jpg` | Thumbnail of the collage list; optional |

- The photo ids in `settings` and in the props stay as they are in the source. The import maps them to the new ids.
- A photo whose file is missing on the server: entry in `photos` with `"file": ""`.
- No user data, no connector id, no source asset id.

### API

| Route | Behaviour |
|---|---|
| `GET /api/collages/{id}/package` | Streams the package as attachment. `Content-Type: application/octet-stream` (not ZIP, so that browsers do not unpack or rename it), `Content-Disposition` with the file name (UTF-8 safe), `Cache-Control: no-store`. `HEAD` checks only that the collage exists and belongs to the user. An error in the stream aborts the connection (`panic(http.ErrAbortHandler)` or equal), so that the browser does not show a broken file as complete |
| `/api/collage-imports...` | Import in chunks, see [Chunked upload](#chunked-upload-step-7) (step 7; it replaced `POST /api/collages/import` with one large body) |
| `POST /api/desktop/collages/{id}/save-package` | Desktop mode only, JSON content type, body `{"name": "<file name>.collageomat"}`. Shows the save dialog, then writes the package to the file (atomic). Answer `{"saved": bool}` like `save-file` |

**Errors (no new collage):**

| Case | Error key |
|---|---|
| Not a ZIP, wrong `format`, `manifest.json` or `collage.json` missing or not readable, settings not a JSON object | `collagePackage.invalid` (400) |
| Upload larger than 2 GiB | existing `apperr.ErrTooLarge` (413) |
| Too many entries or too much unpacked data | `collagePackage.tooLarge` (400) |
| Photos do not fit into the storage limit | `quota.*` conflict (409), as for "Duplicate" |

**Warnings (collage is created):** `number` is the 1-based position in the list of the package.

| Key | Params | Case |
|---|---|---|
| `collagePackage.newerVersion` | - | `formatVersion` is newer than this app supports |
| `collagePackage.photoMissing` | `number` | Photo file is not in the package |
| `collagePackage.photoInvalid` | `number`, `detail`, optional `reasonKey`, `reasonParams` | Photo file or its props are not valid |
| `collagePackage.textInvalid` | `number` | Text is not valid |
| `collagePackage.shapeInvalid` | `number` | Shape is not valid |
| `collagePackage.thumbnailInvalid` | - | Thumbnail is not readable |
| `collagePackage.nameReplaced` | - | Name is empty or too long; it was shortened or replaced by "Collage" |

### Chunked upload (step 7)

The browser cuts the file with `File.slice()` and sends the chunks with `fetch` (`HttpClient`), 6 at the same time. All
routes need a session. An upload of another user gives 404.

| Route | Behaviour |
|---|---|
| `POST /api/collage-imports` | JSON `{"size": <bytes>}` -> 201 `{"id": "<random>", "chunkSize": <bytes>, "chunkCount": <n>}`. Size < 1 -> 400 `collagePackage.invalid`; > 2 GiB -> 413; too many open uploads -> 409 `collagePackage.tooManyUploads` |
| `PUT /api/collage-imports/{id}/chunks/{number}` | Raw body, `Content-Type: application/octet-stream` (exception in `httpapi.RequireJSON` for exactly this route). `number` is 0-based. All chunks have `chunkSize` bytes, only the last one can be shorter. Wrong length or number -> 400. 204. Each order is allowed; the same chunk can be sent again (retry) |
| `POST /api/collage-imports/{id}/finish` | JSON content type, no body fields. 201: the collage summary fields plus `"warnings"`. Chunks missing or still being written -> 409 `collagePackage.uploadIncomplete` (the upload stays open). In all other cases, the upload is closed and its file is removed |
| `DELETE /api/collage-imports/{id}` | Cancels the upload and removes its file. 204, also if the upload does not exist |

Unknown, cancelled or expired upload -> 404 `collagePackage.uploadNotFound`.

- **Assembly:** one temporary file per upload. Chunk `n` is written directly at the position `n * chunkSize`. The result is
  the same as a concatenation in the order of the numbers, but without a copy at the end and without double disk space.
  A chunk counts as received only when it is written completely.
- **State:** in the memory of the server (one instance, as for the other in-memory states). A restart ends open uploads.
- **Limits:** 2 open uploads per user (3 before step 8); an upload without activity expires after 15 minutes.
- **Chunk size:** environment variable `COLLAGEOMAT_IMPORT_CHUNK_MB` (MiB, whole number 1 to 100, default 2). An invalid
  value is an error at start. The frontend gets the size from the server. The desktop app uses the default.
- **Frontend:** a failed chunk (network error, 408, 429, 5xx) is sent again, at most 3 attempts with a growing delay. Other
  errors stop the import and cancel the upload. Leaving the page cancels the upload. Progress = finished bytes.

### Security of the import (the package is untrusted input)

- Limits: upload 2 GiB, 10,000 ZIP entries, `manifest.json` and `collage.json` 32 MiB each, one photo 100 MiB, all
  unpacked data 2 GiB. Count the bytes that are really read; do not trust the sizes in the ZIP header.
- Entry names are never used as paths on the disk. The server makes its own file names (`newFileName`).
- Photos: only JPEG and WebP, the data must have the declared type, at most `imaging.MaxPixels` pixels. Width and height
  come from the file.
- The thumbnail goes through the same processing as an uploaded thumbnail (`Service.SetThumbnail`).
- The temporary file is in `<DATA_DIR>/tmp`, is always removed after the request, and old files are removed at start.
- Read and check everything before the transaction. The storage limit is checked before the transaction (sum of the
  valid photos) and again for each photo in the transaction. An error in the transaction removes all rows and files.

## Context for a new agent

- **Rules:** `AGENTS.md` at the repo root, `doc/architecture.md` (layering, error keys, i18n), `doc/development.md`
  (translations).
- **Backend, below `backend/internal/`:** `collage/duplicate.go` (pattern to follow: `Duplicate`, `remapPhotoIDs`,
  `copyElements`, removal of files after an error), `collage/service.go` (`Photos` interface, `validName`,
  `SetThumbnail`), `collage/handler.go`, `photo/collage_photos.go`, `photo/preview.go` (check of JPEG and WebP),
  `httpapi/middleware.go` (`RequireJSON`), `desktop/` (native save dialog, `writeFileAtomic`), `app/app.go` (wiring).
- **Frontend, below `frontend/src/app/`:** `features/collages/collages.page.*` (list, 3-dot menu),
  `core/api/collage.api.ts`, `core/api/desktop.api.ts`, `core/models/collage.ts`, `features/editor/export/`
  (`export-dialog.*`, `download.ts` with `exportFileName`), `features/editor/editor.page.ts` (`openExport`),
  `features/editor/editor.store.ts` (auto save, `flush`), `shared/error-texts.ts` (`localizeError`: text per key).
- **The export menu of the editor** is a dialog with the format buttons PNG and JPG. "Package" is the third button.
- **Settings and props** belong to the frontend. The backend only checks that they are JSON objects.
- **Commands:** `cd backend && go build ./... && go vet ./...`; `go build -tags desktop ./... && go vet -tags desktop
  ./...`; `cd frontend && npx ng build`; `npx ng extract-i18n --format json --output-path src/locale`.
- **Desktop webview:** no `<a download>`. On macOS, the file dialog of Wails v3.1.0 ignores the `accept` filter of the
  file input, so the user can select each file; the server check is sufficient.

## Decision log

- **Unsupported features:** only a format version number and one general warning. *Rationale:* choice of the developer,
  simple. *Rejected:* the frontend compares the imported data and names the affected parts; both together.
- **Format version rule:** a developer increases the number for each new setting or prop. *Rationale:* without this, the
  warning does not work. The rule goes into `AGENTS.md`.
- **Maximum size:** fixed 2 GiB. *Rejected:* 512 MiB (too small for many originals), system setting (more work).
- **Storage limit:** refuse the import if not all valid photos fit. *Rejected:* import what fits (full storage and an
  incomplete collage).
- **Extension:** `.collageomat`. *Rationale:* Safari can unpack `.zip` files automatically after the download, and the
  file chooser can filter. *Rejected:* `.zip`, `.collage.zip`.
- **After the import:** stay in the list. No problems: message "Collage imported". Problems: report dialog with "Close"
  and "Open collage". *Rejected:* always a report, open the editor immediately.
- **Photo metadata:** files unchanged; a note in the export dialog. *Rejected:* remove EXIF (own code for two formats).
- **Stash photos:** always in the package.
- **Photo origin:** not in the package. Imported photos are like uploads (`ConnectorID` = `NULL`, `SourceAssetID` =
  `sha256:<hash of the file>`).
- **Name:** unchanged, also if the name exists already.
- **Missing photo file at the export:** the export continues; the import report shows it.
- **Editor:** saves open changes before the export of the package.
- **Implementation:** all steps with sub-agents and without a review stop. The developer tests at the end. The plan stays
  "in progress" until then.

- **Upload of the package:** in chunks with own code, `File.slice()` and `fetch`; 2 MiB per chunk, set with an environment
  variable; 6 chunks in parallel, numbered. *Rationale:* progress without XHR, no large body limit in the reverse proxy, a
  failed chunk can be sent again. *Rejected:* XHR for this request, flow.js (uses XHR, last npm change 2022, no server
  part), one `fetch` with a stream (not in all browsers).

## Testing strategy

No automated tests (rule in `AGENTS.md`). Build checks, checks with `curl` by the agent, manual test by the developer.

## Steps

### Step 1 - Backend: export
- **Status:** done 2026-12-29, tested by the developer
- **What:** package format, `GET /api/collages/{id}/package`.
- **Acceptance criteria:** the package opens as ZIP and has the entries above.
- **Notes:** `collage/package.go`, `package_export.go`. `collage.json` is the last ZIP entry, so that photos deleted during the export are listed with `"file": ""`. Checked with `curl`: content, headers, `HEAD`, 404, 401, abort after a read error.

### Step 2 - Backend: import
- **Status:** done 2026-12-29, tested by the developer
- **What:** `POST /api/collages/import`, checks, warnings, temporary files.
- **Acceptance criteria:** a good package gives an equal collage; damaged and newer packages give the warnings or errors.
- **Notes:** `collage/package_import.go`, `filestore/temp.go`. `Duplicate` and the import share `fillCopy` and `removeCopiedFiles`. More limits than planned: ZIP directory 4 MiB, 10,000 items for each list, thumbnail 1 MiB. Checked with `curl`: all 7 warnings, all errors (no rows or files left), upload above 2 GiB, client abort, 1.4 GB package (3.3 s, max. 333 MB server memory).

### Step 3 - Frontend: export
- **Status:** done 2026-12-29, tested by the developer
- **What:** "Export package" in the 3-dot menu, "Package" in the export dialog (no DPI and quality fields, note about the
  metadata). Browser: `HEAD` request for the error check, then direct download.
- **Acceptance criteria:** export from both places; the last change in the editor is in the package.
- **Notes:** `features/collages/collage-package-export.service.ts`, export dialog (title now "Export collage"). `EditorStore.saveChanges` saves the layout and updates the thumbnail before the export. Checked in Chrome from both places.

### Step 4 - Frontend: import
- **Status:** done 2026-12-29, tested by the developer
- **What:** import button in the header of the collage list, progress, report dialog, German texts.
- **Acceptance criteria:** import with and without problems shows the correct result.
- **Notes:** `collages.page.*`, `collage-import-report-dialog.ts`, `error-texts.ts`. The first version sent the package in one XHR request; step 7 replaced this. Checked in Chrome: good package, damaged package with report, file that is not a package.

### Step 5 - Desktop app
- **Status:** done 2026-12-29, tested by the developer
- **What:** `POST /api/desktop/collages/{id}/save-package`, use in the frontend in desktop mode.
- **Acceptance criteria:** export and import work in the desktop app.
- **Notes:** `desktop/` (interface `Packages`), registered only in desktop mode. Checked with the real handler and a fake save dialog. Not checked in the real app window.

### Step 6 - Documentation and landing page
- **Status:** done 2026-12-29, tested by the developer
- **What:** `doc/architecture.md`, `doc/deployment.md` (body size limit of a reverse proxy), rule in `AGENTS.md`, landing
  page text.
- **Acceptance criteria:** the texts agree with the code.
- **Notes:** `doc/architecture.md`, `doc/development.md`, `doc/deployment.md`, `AGENTS.md`; on `site`: `features.export.text` in both languages (`make check` passed). Uncommitted on both branches.

### Step 7 - Import in chunks
- **Status:** done 2026-12-29, tested by the developer
- **What:** the routes and rules of "Chunked upload". Remove `POST /api/collages/import`, its content type exception and
  `core/upload-progress.interceptor.ts`.
- **Acceptance criteria:** import with parallel chunks gives the same result as before; progress is visible; a failed chunk
  is sent again; no temporary files are left after finish, cancel and expiry.
- **Notes:** backend `collage/package_upload.go` (`PackageUploads`), new `apperr.NotFound`; frontend
  `features/collages/collage-package-import.ts`. If a chunk is sent again while the earlier request still runs, the newest
  request wins and the earlier one gets 429. Checked with the race detector (parallel chunks, retries, cancel, expiry,
  shutdown) and in Chrome: 256 MB package in 123 chunks, 6 in parallel, 2 simulated network errors, photos identical, no XHR,
  cancel when the page is left. Documentation and `README.md` updated.

### Step 8 - Security fixes
- **Status:** done 2026-12-29, tested by the developer
- **What:** fixes from the security review of 2026-12-29, decided by the developer:
  - **H1, storage limit includes the collage data.** `collage.json` was not limited: a 31 KB package added 31 MB to the
    database. The used storage of a user = photo files + settings, texts, shapes and photo props (bytes of the stored JSON)
    of all collages. New column in `collages` with these bytes, updated in the same transaction as each change, filled for
    existing rows at the start. With a full storage: create, duplicate, import, photo upload, photo copy and connector import
    are refused. **Saving an existing collage always works**, also above the limit, so that no work is lost (accepted gap: at
    most 1 MiB per collage). *Rejected:* fixed limits per document, limit for the number of collages, refuse saves that grow.
  - **M1, temporary uploads.** An upload that is larger than the free storage of the user plus 5 MiB is refused at the start
    (409 `quota.copy`; no check without a limit). 2 open uploads per user (before: 3); a third one is refused. *Rejected:*
    1 upload (blocks the user after a page reload), a new upload that replaces the old one, maximum lifetime, total limit.
  - **M2, short write lock.** The import writes and syncs the photo files first, then does a short transaction (rows,
    rename of the files into the directory of the collage, one check of the storage limit).
  - **M3, at most 3 running imports** on the server; others wait. A waiting request stops when the client disconnects.
  - **L1, time limit for a chunk request:** 2 minutes plus 1 minute per MiB of the chunk size (default: 4 minutes). Then 408.
  - **L4, Content-Security-Policy header** for the pages of the app, as strict as the app allows.
  - **Collage list without `settings`:** the answers of list, create, rename, duplicate and import do not contain the settings
    any more, and the list does not load them from the database (155 MB answer in the review). The list page never used them.
- **Not changed:** L2 (rate limit, accepted), L3 (metadata note in the 3-dot menu, not selected).
- **Acceptance criteria:** each attack of the review fails; normal use works; no CSP errors in the browser console.
- **Notes:**
  - Each collage, text, shape and photo row also counts 256 bytes (`collage.RowBytes`). Without this, a package with
    10,000 empty elements counted only 20 KB.
  - The photo files of an import are in `<DATA_DIR>/photos/.staging/` until the transaction; leftovers of a crash are
    removed at the start.
  - The CSP header is only in the server mode. The production build needs `inlineCritical: false`.
  - Tested on a temporary server: with a limit of 200 MB, 6 packages with 31 MB settings are accepted, then 409; 20,000
    empty elements count 4.9 MB; third upload 409; too large upload 409; another user waits max. 18 ms during an import of
    960 MB; list answer without settings; with a full storage, save works and create, duplicate and upload give 409; export,
    import and report in Chrome without CSP errors.
  - Remaining: "Duplicate" still copies the photo files inside its transaction. Two uploads that were stopped without a
    cancel request (e.g. browser crash) block new imports of this user for up to 15 minutes.

## Landing page

No new entry in the feature list. The text `features.export.text` in `web/texts/{en,de}.json` on `site` changes:

- English: "PNG or JPG in print resolution, or a package for another instance"
- German: "PNG oder JPG in Druckauflösung, oder ein Paket für eine andere Instanz"

## Open questions

- With an unlimited storage limit (e.g. desktop app), a collage can be larger than 2 GiB. The export works, but the import
  refuses the package.
- Not tested: the real desktop app window (save dialog, import in chunks, large packages), Safari, Firefox, Windows, Linux.
- Storage limit error of an import: the text says "the copy needs ..." (key `quota.copy`, shared with "Duplicate").
- The import sets the thumbnail time to "now". If the preview image of the source was out of date (export from the list), it
  stays old until the next change in the editor.

## Related

- [006-encrypted-photos.md](../006-encrypted-photos.md): with encrypted photos, the export must decrypt the files.
- [011-object-storage.md](../011-object-storage.md): changes the read and write path of the photo files.

## Current state / Next action

All steps are done and tested by the developer.

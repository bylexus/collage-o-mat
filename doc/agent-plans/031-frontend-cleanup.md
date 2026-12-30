# Frontend cleanup

**Ticket/Source:** none (request of the developer, 2026-12-30)
**Branch:** not decided (the developer decides)
**Status:** in progress

## Goal

Less duplication, fewer very small modules and no dead code in `frontend/src/app`, as commit `2c0af8f` did for the
backend. The behaviour and the stored data format stay the same, except where a step says something else.

## Rules for all steps

- One package = one step. After each step: automatic checks, then manual test by the developer, then the next step.
- Line numbers and line counts of the review are not in this plan. Read the code again before each change.
- All `@@` i18n ids and source texts stay the same when texts move.
- Update file names in `doc/architecture.md` in the same step as the move.
- No new library. `packageFormatVersion` stays (no new or changed fields).
- `E/` = `frontend/src/app/features/editor/`

**Checks after each step:** `npx ng build` and `npx tsc --noEmit -p tsconfig.app.json --noUnusedLocals
--noUnusedParameters` (in `frontend/`). Step 6 also: `make test`, `go build ./... && go vet ./...` (in `backend/`).

## Decisions

- `shared/app-version.ts` stays separate: `make release` rewrites and commits this file.
- The `ng test` script and `tsconfig.spec.json` stay: the developer plans frontend tests.
- `backgroundColor` (settings from before release 0.1.0) is no longer supported.
- 2.8: one shared helper for safe localStorage access. The keys, defaults and value checks stay in their feature,
  because one module for all of them would make `shared` depend on collages, sidebar and import.
- 3.2: only the parts that make the dialogs easier to read. Some duplication is accepted.
- The cache headers of the backend are in scope (6.3).

## Steps

### 1. Dead code

- [x] 1.1 Remove `ensureLoaded`, `loadMe`, `loaded` and `AuthApi.me()`; synchronous guards; `INITIAL_USER` is required
- [x] 1.2 Remove `mirrorHorizontally`, `mirrorVertically`, `ConnectorPublicConfig`, the unused `Point` import
- [x] 1.3 Remove `contains()` of the text and shape views, and the store signals `texts` and `shapes`
- [x] 1.4 Remove options that no caller sets (`limit`, `intervalMs`, `now`, `delayMs`, `random` of `arrangePhotos`,
      `locales`)
- [x] 1.5 Zoom limits of the crop mode: use the constants directly
- [x] 1.6 Remove `export` from names that only their own file uses
- [x] 1.7 Remove the support for `backgroundColor`

**Manual test:** login, logout, open a protected URL when signed out, admin page as admin and as normal user; crop mode
zoom; undo/redo; auto-save and thumbnail; all arrangement modes; old collage with a background colour.

### 2. Merge small modules

- [x] 2.1 `uuid`, `next-paint` → `shared/helpers.ts`
- [x] 2.2 `password-validators`, `number-limits`, `collage-name`, `passkeyNameRules`, `storageLimitRules` →
      `shared/validators.ts` (no import of `core/models/collage.ts`; the collage name keeps its own length rule)
- [x] 2.3 `undo-shortcut`, `delete-shortcut`, `duplicate-shortcut`, `platform` → `E/shortcuts.ts`
- [x] 2.4 `text-limits`, `settings-limits` and the limits in `E/fields/*` → `E/limits.ts`
- [x] 2.5 `adjust-limits` → `E/limits.ts` too
- [x] 2.6 `history`, `undo-history` → one class `UndoHistory` in `E/history.ts`
- [x] 2.7 `shadow`, `photo-shadow` → `E/shadow.ts`
- [x] 2.8 New `shared/local-storage.ts` (read and write, ignores storage errors), used by `collage-sort`, the sidebar
      width and the import size; `original-size` → `E/import/import-size.ts`
- [x] 2.9 / 2.10 `import-result-message`, `upload-failure-message`, `export-error-message` → `E/messages.ts`
- [x] 2.11 `sidebar-overlay`, `sidebar-width` → `E/sidebar/sidebar-layout.ts`
- [x] 2.12 `sync-from-input`, `control-value` → `E/fields/form-signals.ts`
- [x] 2.13 `color-alpha` → `E/fill.ts`
- [x] 2.14 `user-language`, `storage-limit` → `features/admin/users/user-fields.ts`
- [x] 2.15 `arrangement-settings-dialog.service` → function in `arrangement-settings-dialog.ts`
- [x] 2.16 `frame-size` → `transform.ts`; `place-at` → `beside-page.ts`; `shuffle` → `lanes.ts`; `pointer` →
      `viewport.ts`
- [x] 2.17 `models/layout` → `models/collage.ts`; `connector-types` → `models/connector.ts`

**Manual test:** all forms with validation (user, password, passkey, collage name, storage limit); keyboard shortcuts;
sort order, sidebar width and import size after a page reload; import, upload and export messages.

### 3. Duplicate UI code

- [x] 3.1 One shadow section for text and shape
- [x] 3.2 Import dialogs: shared selection bar component; shared logic only if the dialogs become easier to read
- [x] 3.3 `app-slider-field`
- [x] 3.4 `app-element-fill-fields` for text and shape
- [x] 3.5 Popover buttons of the selection toolbar from one list
- [x] 3.6 Shared save state of the dialogs
- [x] 3.7 Shared form binding of the element sections (a reset must not emit a preview)
- [x] 3.8 `fields/`: use `panel-section.scss` and `controlValue`
- [x] 3.9 Shared gap/margin fields and shared user limit fields

**Manual test:** each toolbar popover for photo, text and shape (preview, commit, one undo step per change); the three
import dialogs; user, connector and passkey dialogs with save and with an error; arrangement settings.

### 4. Editor logic

- [x] 4.2 Store: shared private helpers for text and shape operations; the public methods stay
- [x] 4.4 Normalise the photo border once on load (an invalid border becomes `null`)
- [x] 4.3 Use `sameData` for comparisons; keep `sameShadow` (a missing `spreadMm` is 0) and the image comparison by
      reference
- [x] 4.5 Simplify `border-fields.ts`
- [x] 4.6 One definition each: `naturalLength`, `Point`, `Rect`, URL pattern, adjustment comparison
- [ ] 4.7 Renderer and views: shared base class and one handler set per element kind. Last, as its own change with its
      own manual test, because it touches drag and gestures

**Manual test:** duplicate, delete, copy/paste, restack, swap, undo/redo for all element kinds; old collages with own
borders; drag, resize, rotate with mouse and touch; drag speed with many photos and blurred elements.

### 5. Structure

- [ ] 5.1 `collage-package-export.service` and `download` → `shared/`

**Manual test:** package export from the collage list and from the editor; PNG and JPG export.

### 6. Efficiency

- [ ] 6.1 One shared cache for adjusted photos (editor, thumbnail, export)
- [ ] 6.2 The export uses the images that are already loaded
- [ ] 6.3 Backend `internal/web`: `immutable` for build files with a hash in the name, `no-cache` for `index.html` and
      for files without a hash

**Manual test:** export before and after looks the same; adjusted photos in the thumbnail; cache headers in the browser
network view, also after a new build.

## Testing strategy

- Frontend: no test setup exists; build checks and the manual tests above.
- Backend (6.3): handler tests for the `Cache-Control` header of a hashed file, a file without a hash, `index.html`, an
  SPA route and a missing file.

## Landing page

No change: no feature, platform, address or look changes.

## Not in this plan

- 4.1 (one function for the three photo previews): not selected by the developer.
- Split of `core/models/collage.ts` and of `editor.page.ts`: moves code, removes almost none.

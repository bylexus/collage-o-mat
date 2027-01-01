# Frontend unit tests

**Ticket/Source:** none (developer request, 2027-01-01)
**Branch:** none (work on `main`, developer decision)
**Status:** done (approved by the developer 2027-01-01)
**Similar to:** [027-backend-tests.md](027-backend-tests.md)

## Goal

Automated logic tests for the critical frontend code: access control, stored collage data, save and undo, upload and
import, arrangement and geometry. The tests run without a browser UI and without a backend.

## Scope

**In scope:** test setup, the selected tasks of the list below, a make target, update of `doc/development.md`,
`doc/architecture.md` and `AGENTS.md`.

**Out of scope:**
- UI behaviour: templates, clicks, dialogs, focus, drag gestures, end-to-end tests.
- Canvas drawing and everything that needs real pixels (see "Not tested").
- Calls to a real backend.
- Fixes in production code without an order of the developer (ordered: F1, F2).
- The GitHub action that runs the tests.

## Requirements of the developer

- No UI behaviour tests: only logic tests that do not need a running browser UI.
- No backend calls: fetching logic gets a mock.
- Use the test framework of Angular.
- Plan and test what the function **should** do, not what it does now.
- Update the developer and architecture docs and `AGENTS.md`.
- First the list of planned tests, then the developer decides which to implement.

## Facts

A trial in a temporary copy of `frontend/` (2027-01-01, removed again) showed:

- `frontend/` has no `test` target in `angular.json` and no test libraries. `npm test` (`ng test`) and
  `tsconfig.spec.json` exist.
- Angular 22 uses the builder `@angular/build:unit-test` with Vitest. Without the `browsers` option it runs in Node.js
  with `jsdom` or `happy-dom`. It works with `vitest` 5.1.2 and `jsdom` 31.3.0. Both are new dev dependencies.
- `tsconfig.spec.json` also needs the type `@angular/localize`. Without it, `$localize` does not compile.
- `EditorStore` imports the canvas code. `canvas/backdrop-blur.ts` reads `CanvasRenderingContext2D` at import, which
  jsdom does not have. A setup file with an empty class solves it: load, add text and undo then work with a mocked
  HTTP backend.
- The store saves when its injector is destroyed. Tests must replace `NotificationService` and answer this request, or
  Vitest reports an unhandled error.
- The full run of 4 trial tests needed a few seconds.

## Rough architecture / concept

- Vitest and jsdom with the Angular builder `@angular/build:unit-test`, in Node.js, no browser.
- A setup file defines an empty `CanvasRenderingContext2D`, only if it is missing. It does not draw.
- `<file>.spec.ts` is next to the tested file.
- **Pure functions** (geometry, arrangement, models): call them directly, without `TestBed`.
- **Services, guards, interceptor, store:** `TestBed` with `provideHttpClient()`, `provideHttpClientTesting()` and
  `HttpTestingController`. `verify()` after each test finds unexpected requests.
- **Direct `fetch`, `navigator.credentials`, `localStorage`:** replaced in the test and restored after it.
- **Time:** fake timers of Vitest, no real waiting. **Random:** the functions accept `random`; tests give a fixed
  sequence.
- **Shared test data:** small builders for photo, text, shape and collage in one helper file, not in the app build.

## Test rules

1. First read the doc comment, `doc/architecture.md` and the related plan. The expected value comes from there or from
   an independent calculation, never from the output of the present code.
2. One standard case and the relevant edge cases: empty, limit, limit + 1, `NaN` / infinite, zero and negative size,
   unknown id, repeated call.
3. Security-related functions and stored or foreign data also get destructive values.
4. Geometry: test properties that must always be true (inside the image, aspect kept, no overlap, sum of the lengths),
   plus a few examples calculated by hand. Compare with a tolerance. No snapshot tests.
5. Inputs stay unchanged: settings, photos and history snapshots are immutable.
6. Check the effect: request method, URL and body, number of requests, state after an error.
7. No exact UI texts, except where the text is the result (e.g. the fallback order of error messages).
8. Make sure that the test can fail: break the code for a moment.
9. A test that shows a bug keeps the correct expectation. The bug goes to "Findings".

## Planned tests

All tasks are selected (developer decision). Status: open | written | approved.

Priority: **A** = error gives data loss, a security problem or a broken collage. **B** = error gives a wrong layout or a
wrong message. **C** = small effect or simple code. `E/` = `features/editor/`. Paths are in `frontend/src/app/`.

### Setup

| Task | Content | Status |
|---|---|---|
| T01 | Libraries, `test` target, `tsconfig.spec.json`, setup file, test data builders, make targets `test-backend`, `test-frontend` and `test` (both) | approved |

### Access and security

| Task | Prio | File | What must be proven | Status |
|---|---|---|---|---|
| T02 | A | `core/auth.guard.ts` | Signed out: redirect to login with the return URL. Signed in: no login page. Admin page only for admins; missing user is no admin | approved |
| T03 | A | `core/auth.interceptor.ts` | 401 clears the user and reloads once, also with parallel 401s. No reload for login, passkey and logout requests, on the login page, for foreign URLs and for 403/500. The error always reaches the caller. Return URL is encoded | approved |
| T04 | A | `features/login/login.page.ts` (`returnUrl`) | Only targets in the app are accepted. Destructive: `//host`, `/\host`, tab and newline in the path, `javascript:`, absolute URL, `/login`. The check moves from the page to an own function, with the fix of F1 | approved |
| T05 | A | `core/auth.service.ts`, `core/initial-user.ts` | Login sets the user, failed login does not. Cancelled passkey gives `null` and sends no finish request. Logout clears the user also if the request fails. Start user: 401, 500, network error and broken JSON give `null` | approved |
| T06 | B | `core/webauthn.ts` | Support check with missing parts. Cancel and timeout give `null`, other errors are thrown. "Already registered" is found | approved |
| T07 | B | `core/desktop-links.ts` | Foreign origin and `_blank` open in the system browser. Links in the app, `mailto:`, `javascript:` and already handled clicks do not. Removal of the listener | approved |
| T08 | B | `shared/validators.ts` | Password limits in characters and UTF-8 bytes (emoji, umlauts), repeated password, blank text, integer, optional values, http(s) URL with destructive values. Limits equal to the server; collage name with emoji (fix of F2) | approved |

### Stored data and API

| Task | Prio | File | What must be proven | Status |
|---|---|---|---|---|
| T09 | A | `core/models/collage.ts` (`normalizeSettings` and the other `normalize*`) | Empty, `null`, array, wrong types and `NaN` give a complete document. Valid values of each section stay. Missing fields of old collages get defaults. Unknown enum values get defaults. A second run changes nothing. Defaults are not shared between two calls | approved |
| T10 | A | `E/text-props.ts`, `E/shape-props.ts`, `E/photo-border.ts` | Old and damaged texts, shapes and borders get valid values; valid ones stay. Limits of the shape forms. Form change keeps the centre and a stretched box. Blank text with only spaces or line breaks | approved |
| T11 | B | `core/models/collage.ts` (pages), `core/models/units.ts`, `E/geometry/length-unit.ts` | Orientation, square presets, custom size, labels. mm to px and back gives the same px. Limits in px | approved |
| T12 | B | `core/api/*.ts` | Only calls with own logic: content types, encoding of foreign ids in the URL (`/`, `?`, `#`, `..`), chunk upload, keepalive upload rejects on an HTTP error. Plain one-line calls: not tested | approved |
| T13 | B | `shared/error-message.ts`, `shared/error-texts.ts` | Order: known key, English `msg`, fallback, generic text. Status 0. Bodies without JSON, missing and wrong params. Nested reason. Each key has a German translation | approved |
| T14 | C | `shared/helpers.ts`, `shared/storage-size.ts`, `shared/download.ts`, `shared/local-storage.ts` | UUID version and variant; `sameData` (missing key, nested, array order, `NaN`); storage sizes at the limits; file name rules equal to the backend; blocked `localStorage` gives no error | approved |

### Save, undo and editor state

| Task | Prio | File | What must be proven | Status |
|---|---|---|---|---|
| T15 | A | `E/auto-saver.ts` | One save after the delay. Changes during a save give exactly one more save. Never two saves at once. Error keeps the change; next change or `flush` tries again. `flush` with no change, with a waiting change and during a save. Status in each state | approved |
| T16 | A | `E/history.ts`, `E/layout-snapshot.ts` | Undo and redo at both ends, new change removes redo, reset. Restore with deleted photos, later imported photos, deleted centre photo and deleted fill photos | approved |
| T17 | A | `E/editor.store.ts`: load and save | Load: success, 404, other error, invalid id. Save sends the full layout (settings, placed and stash photos, texts, shapes). Previews are never saved and not in the history. Error keeps the changes | approved |
| T18 | A | `E/editor.store.ts`: photos | Add to canvas, place, remove, delete, copy, duplicate, swap, centre photo, background. For each: one undo step or none as documented, other photos unchanged, unknown id changes nothing, delete only after confirm, failed request changes nothing | approved |
| T19 | A | `E/editor.store.ts`: arrangement | Question only if work can be lost (after load, manual change, undo). Cancel changes nothing. Only placed photos, or all if the canvas is empty. Texts and shapes keep their place. With and without stash | approved |
| T20 | B | `E/editor.store.ts`: texts, shapes, helper lines, looks | Add, duplicate, update, delete, z-order across all element kinds. Blank text is deleted. Neutral adjustment is stored as `null`. Apply to all. Unchanged value gives no undo step. Display unit is no undo step | approved |
| T21 | B | `E/thumbnail-updater.ts` | Interval between updates, one at a time, change during an update, error keeps the flag, keepalive only up to the size limit, `dispose` | approved |
| T22 | C | `E/z-order.ts`, `E/selection.ts`, `E/shadow.ts`, `E/fill.ts` | Empty lists, equal and negative z, own order kept. Missing `spreadMm`. Colours with and without alpha, invalid colours | approved |

### Upload and import

| Task | Prio | File | What must be proven | Status |
|---|---|---|---|---|
| T23 | A | `features/collages/collage-package-import.ts` | Each byte is sent once and in the correct chunk. At most 6 requests at once. Retry only for temporary errors, at most 3 attempts. Finish only after all chunks. Cancel at each stage also cancels on the server, also before the first answer; no cancel after success | approved |
| T24 | B | `E/upload/upload-batch.ts` | At most 3 at once, a failed file does not stop the others, wrong type without a request, counts and order, empty list, cancel | approved |
| T25 | C | `E/import/import-size.ts`, `E/messages.ts`, `E/export/page-export.ts` | Pixel limit and limit + 1, unknown size, formats without original import. Message parts. Export size and side limit | approved |

### Arrangement

| Task | Prio | File | What must be proven | Status |
|---|---|---|---|---|
| T26 | B | `E/arrange/arrange.ts`, `grid.ts`, `beside-page.ts`, `frame.ts` | Each photo has exactly one frame, in each mode. Same input gives the same result; random order only if selected. Grid: cells, gaps, margin, surplus photos beside the page. 0 and 1 photo, margin larger than the page, invalid image size | approved |
| T27 | B | `E/arrange/masonry.ts`, `justified-line.ts`, `lanes.ts` | Lines fill the area without overlap, gaps are exact, fixed counts are kept, sum of `largestRemainder` is the total, more lines than photos, search ends | approved |
| T28 | B | `E/arrange/center.ts`, `center-grid.ts`, `center-masonry.ts` | Centre photo is in the middle with its aspect; fallback if the photo is gone; no overlap with the centre; lane counts; few photos | approved |
| T29 | B | `E/arrange/blocks.ts`, `heap.ts` | Blocks fill the area without overlap, count limit, rest beside the page. Heap: limits of coverage and rotation, all centres on the page. Properties only, because both are random | approved |

### Geometry

| Task | Prio | File | What must be proven | Status |
|---|---|---|---|---|
| T30 | A | `E/geometry/crop.ts`, `transform.ts`, `image-orientation.ts` | The crop is always inside the image and keeps the frame aspect: move, zoom, rotate, mirror, resize. Zoom limits. Point under the cursor stays. Values that are not finite. Rotation range | approved |
| T31 | B | `E/geometry/frame-ratio.ts`, `E/swap-frames.ts` | Centre, rotation and area stay. Detection finds the ratio that was set. Swap twice gives the same frames. Own border, shadow and adjustment go as documented | approved |
| T32 | B | `E/geometry/snap-grid.ts`, `object-edges.ts`, `E/helper-lines/helper-lines.ts` | Limit and just outside the tolerance, nearest target, tie, priority helper line / object before grid, switched off, invalid cell size, rotated elements | approved |
| T33 | B | `E/geometry/resize-box.ts` | Opposite corner or edge stays, ratio is kept, minimum size, resize from the centre, snap only for multiples of 90° | approved |
| T34 | C | `E/geometry/gradient.ts`, `image-fill.ts`, `rect.ts`, `numbers.ts`, `quarter-turns.ts`, `E/border-geometry.ts` | Gradient at 0, 45, 90 and 180°. Image position at the limits. Border wider than the frame. Values that are not finite | approved |
| T35 | C | `E/canvas/viewport.ts`, `scene.ts` (only the pure functions) | Bounds of rotated boxes, fit to view, zoom around a point, z-order with equal z, missing fill photo | approved |

### Other

| Task | Prio | File | What must be proven | Status |
|---|---|---|---|---|
| T36 | C | `core/i18n/languages.ts`, `features/collages/collage-sort.ts`, `features/admin/users/user-fields.ts`, `E/sidebar/sidebar-layout.ts` | User setting before browser language before English. Sort order with equal entries, source list unchanged. Storage limit with and without server default. Stored invalid values | approved |
| T37 | C | `E/shortcuts.ts`, `E/toolbar/popover-placement.ts` | Keys on Apple and other platforms, not in input fields. Side selection of the popover at the window border | approved |
| T38 | B | `src/locale/messages*.json` | Each English id has a German text and the reverse, placeholders are equal, no `ß`. Today no check exists | approved |

## Not tested

| Code | Reason |
|---|---|
| `E/canvas/*` except T35, `E/geometry/shape-contour.ts` | Konva, pixels and gestures: needs a real browser |
| Pages, dialogs, panels, fields, layout | UI behaviour |
| `app.config.ts`, `app.routes.ts`, `main.ts` | Configuration, no logic |
| Label and option lists, `limits.ts`, DTO types | No logic |
| Angular, Material, Konva, RxJS | Libraries |

## Findings

F1 and F2: from reading the code for this plan. From F3: found during the test work.

| No. | Place | Problem | Status |
|---|---|---|---|
| F1 | `features/login/login.page.ts:206` | Open redirect: the check rejects `//host`, but accepts `/\host` and `/<tab>/host`. The URL parser reads both as `https://host/` (checked with Node.js). A prepared login link can thus send the user to a foreign site after the sign-in | Fixed (2027-01-01), with T04 |
| F2 | `shared/validators.ts` (`collageNameValidators`) | `Validators.maxLength` counts UTF-16 units, the server counts characters (`utf8.RuneCountInString`). A name with more than 100 emoji can be rejected in the form although the server accepts it. Low effect | Fixed (2027-01-01), with T08 |
| F3 | `collage-name-dialog.ts`, `collage-create-dialog.html` (native `maxlength`); also the username, connector and passkey name inputs | The browser counts UTF-16 units for the attribute, the server counts characters. Example: an input with 200 stops at 100 emoji, so the fix of F2 has no effect while the user types. Found by reading the code, no unit test (UI) | Fixed (2027-01-01): attribute removed from the 5 name inputs, validator and "too long" text instead |
| F4 | `E/layout-snapshot.ts` (`restoreSnapshot`) | Undo and redo bring back the id of a deleted background photo; the centre photo and the fill photos are reset. Example: background photo 2, delete photo 2, undo: `background.image.photoId` is 2 again and is saved. The page shows only the colour, but the setting still has a photo. Test: `layout-snapshot.spec.ts`, "resets a background photo that was deleted since" | Accepted (2027-01-01), no fix and no test: photo ids are never used again (`AUTOINCREMENT`), the old id is ignored in the editor and becomes `null` in a duplicate or import |
| F5 | `E/text-props.ts` (`normalizeText`) | Only the fill and the blur of a loaded text are completed (as its comment says), for shapes all values. The package import of the server does not check the fields of a text. Example: a package with the text `{"text":"Hi"}` has no `shadow` and no `outline`; the editor reads `shadow.enabled` and fails. Test: `text-props.spec.ts`, "completes a text without position, shadow and outline" | Fixed (2027-01-01): `normalizeText` completes all values, as `normalizeShape` |
| F6 | `core/models/collage.ts` (`pageLabel`) | The comment and the plan `display-units.md` show "3543 × 2362 px", the code gives "3,543 × 2,362 px" (`formatPx`: number in the UI locale). Comment or code is wrong; no test for this case | Fixed (2027-01-01): comment corrected |
| F7 | `E/thumbnail-updater.ts` (`updateNow`) | "Resolves when done" is not true for the second of two callers that wait for the same running update: the first one starts the next update (flag off), the second one sees no flag and resolves during the upload. Example: an update runs, a change is saved, the page is hidden (first call), then a package export or leaving the editor (second call) goes on before the new thumbnail is stored. Low effect. Test: `thumbnail-updater.spec.ts`, "resolves for each waiting caller only after the upload" | Fixed (2027-01-01): the second caller waits for the update that the first one started |

## Documentation changes

| File | Change |
|---|---|
| `doc/development.md` | Make target, "Verification", new section "Frontend tests" (when, rules, structure, examples), table row "Frontend: No (planned for later)", "Tests in a plan" also for the frontend, translation check if T38 is selected |
| `doc/architecture.md` | Frontend section: test setup, place of the test files, mock of the HTTP layer, setup file |
| `AGENTS.md` | Commands, verification rule, rule for tests in critical frontend paths, "Testing strategy" also for plans with frontend logic |

## Testing strategy

The plan itself is the test work. Backend: no change, no new tests. Manual test: `make test` in the dev container and on
the host, `make build`, and a check that the built app contains no test code.

## Landing page

No change: tests are not visible for users.

## Decision log

Decisions of the developer, 2027-01-01:

- **Libraries:** `vitest` and `jsdom` as dev dependencies. *Rejected:* `happy-dom` (less complete DOM, not tried).
- **Scope:** all tasks, priorities A, B and C. *Rejected:* only A; A and B.
- **Found bugs:** F1 and F2 are fixed, each with a test. New bugs: production code stays unchanged, the test has the
  correct expectation and is skipped with `it.skip('BUG: <short text>')`, the bug goes to "Findings", the developer
  decides. *Rejected:* report all without a fix.
- **Make targets:** `make test` runs backend and frontend; `make test-backend` and `make test-frontend` run one part.
  *Rejected:* `make test` for the backend only. Result: on the host, `make test` also needs Node.js and the npm packages.
- **Editor store:** setup file for the missing canvas class. *Rejected:* inject the thumbnail renderer (changes
  production code). Result: the store tests do not prove the thumbnail upload; T21 tests the job with fakes.
- **Private logic:** the agents may export or move small pure functions without a change of behaviour. Each one goes to
  "Extractions" below. *Rejected:* only for T04; never.
- **Procedure:** one writer agent and one reviewer agent, all tasks without a stop, review by the developer at the end.
  *Rejected:* several writers; stop after each group.
- **Later features:** tests only for critical logic, with a table as for the backend. *Rejected:* all new logic.

## Extractions

| Function | From | To | Task |
|---|---|---|---|
| `safeReturnUrl` (check of the return URL, with the fix of F1) | `features/login/login.page.ts` | `features/login/return-url.ts` | T04 |
| `ERROR_TEXTS` (only exported) | `shared/error-texts.ts` | same file | T13 |

## Procedure of the agents

- Order: T01 first, then the tasks in the order of the list.
- Writer: writes the tests, runs them, sends "ready for review" for each task and continues. Review feedback comes first.
- Reviewer: reads the production code and its documentation **before** the test, checks the test rules, runs the tests and
  sends concrete feedback or the approval. To check that a test can fail, the reviewer changes production code only in
  a private copy of `frontend/` in a temporary directory.
- Only the writer changes tests and production code (F1, F2, extractions). Only the reviewer changes the task status and
  the findings in this plan.
- Last step: documentation changes, then all checks: `make test`, `npx ng build` in `frontend/`.
- No commits without an order of the developer.

## Current state / Next action

Done: the developer approved the tests on 2027-01-01. No test is skipped. Not part of this plan: the GitHub action that
runs `make test`.

# Development

All tools (Go 1.27, Node 26, npm, make, git, sqlite3) run in a Docker dev container. The host needs only
Docker (with compose and buildx) and `make` (the desktop app also needs Go and the Xcode Command Line Tools on
the host, see [Desktop app](#desktop-app-macos-host)). `make` without a target lists all targets.

## Dev container

Defined in `compose.yaml` (service `dev`) and `docker/Dockerfile.dev`.

- The repository is mounted at `/workspace`.
- Named volumes: `go-mod-cache` (`/go/pkg/mod`), `frontend-node-modules` (`/workspace/frontend/node_modules`).
  Host and container `node_modules` are separate.
- Ports: `8080` (Go server), `4200` (`ng serve`).

```sh
# Host
make dev-up      # build and start the dev container
make dev-shell   # open a shell in the dev container
make dev-down    # stop and remove the dev container
make desktop-run # run the desktop app (see "Desktop app")
make desktop-dist # build all desktop dists into dist/<version>/ (see deployment.md)
make publish     # full release of the tag at HEAD: image, desktop dists, GitHub draft release (see deployment.md)
```

## Make targets (inside the dev container, `/workspace`)

| Target | Command / effect |
|---|---|
| `make install` | `npm ci` (frontend) + `go mod download` (backend). First time and after dependency changes |
| `make backend-run` | `go run ./cmd/collageomat serve` on `:8080` |
| `make frontend-serve` | `ng serve --host :: --proxy-config proxy.conf.json` on `:4200` (IPv4 + IPv6, so `localhost` works also when it resolves to `::1`; WebAuthn does not accept `127.0.0.1`), `/api` proxied to `:8080` |
| `make build` | `ng build`, copy `frontend/dist/*/browser` to `backend/internal/web/dist/`, `CGO_ENABLED=0 go build -o bin/collageomat` |
| `make test` | All tests: `make test-backend` and `make test-frontend` (also on a host with Go, a C compiler and Node) |
| `make test-backend` | `go test -race ./...` in `backend/`, see [Backend tests](#backend-tests) |
| `make test-frontend` | `ng test --watch=false` in `frontend/`, see [Frontend tests](#frontend-tests) |
| `make user-add USERNAME=<name> [ADMIN=1]` | Create a user (asks for the password) |
| `make user-passwd USERNAME=<name>` | Set a new password (logs the user out) |

CLI commands without a make target (run in `backend/`):

| Command | Effect |
|---|---|
| `go run ./cmd/collageomat photos recalc-size --username <name>` | Set `photos.size_bytes` of the user's photos from the files on disk. Prints per user: updated, unchanged, missing files (row not changed, warning on stderr), used (incl. the collage data) / limit. May run while the server runs |
| `go run ./cmd/collageomat photos recalc-size --all` | Same for all users |

Normal workflow: run `make backend-run` and `make frontend-serve` in two shells, open
http://localhost:4200. After `make build`, `./bin/collageomat serve` serves the full app on
http://localhost:8080.

Without a frontend build, `backend/internal/web/dist/` holds only `.gitkeep` and the Go server answers
non-API paths with "frontend not built". This is normal for `make backend-run` + `ng serve`.

## Desktop app (macOS host)

The desktop app (`backend/cmd/collageomat-desktop`, Wails v3) runs on the macOS host, not in the dev
container (the container has no GUI). The host needs Go and the Xcode Command Line Tools (the build needs
CGO). All files of the package have the build tag `desktop`: `go build ./...` without the tag skips them.

The window loads the app handler in-process (Wails asset server, no network listener). `/wails/...` paths
go to the Wails runtime.

The desktop app has no login: the user `local` is always signed in (made at the first start). There is
no logout, no password, no passkeys, no admin area and no storage limit (see
[architecture.md](architecture.md#security)).

Webview differences (desktop app only):

- PNG/JPG export opens the native "Save as" dialog (`POST /api/desktop/save-file`); the webview has no
  browser download.
- External links (other origin or `target="_blank"`) open in the system browser
  (`POST /api/desktop/open-url`); the webview opens no new windows.
- Google Photos is not available ("Add connector", editor import menu, API). Planned in
  [007.5-desktop-google-photos.md](agent-plans/007.5-desktop-google-photos.md).

Workflow A — embedded SPA:

```sh
make build         # container: fills backend/internal/web/dist
make desktop-run   # host: go run -tags desktop ./cmd/collageomat-desktop
```

Workflow B — SPA from `ng serve` (faster frontend changes):

```sh
make frontend-serve                                                   # container (:4200)
COLLAGEOMAT_DEV_FRONTEND_URL=http://localhost:4200 make desktop-run   # host
```

- `make backend-run` is not necessary: the desktop app has its own in-process API.
- With `COLLAGEOMAT_DEV_FRONTEND_URL`, `/api` and `/api/...` stay in-process; all other paths go to this
  URL (stdlib reverse proxy). Without it, the embedded SPA is used. The log shows the mode at start.
- After a frontend change, reload the window (HMR is not guaranteed).

Data dir (`os.UserConfigDir()` + `Collage-o-mat`), `COLLAGEOMAT_DATA_DIR` overrides it:

| OS | Data dir |
|---|---|
| macOS | `~/Library/Application Support/Collage-o-mat` |
| Windows | `%AppData%\Collage-o-mat` |
| Linux | `$XDG_CONFIG_HOME/Collage-o-mat` or `~/.config/Collage-o-mat` |

- Content: `collageomat.db`, `photos/`, `thumbs/`, `tmp/` (temporary files of the package import), `secret`.
- `secret`: made at the first start (32 random bytes, base64url, mode 0600), read at every start. It
  replaces `COLLAGEOMAT_SECRET`. Do not delete or change it: stored connector API keys become unreadable.
  An empty file stops the start.
- Use `COLLAGEOMAT_DATA_DIR=<dir>` for tests, so the real data dir stays clean.

Host check of the desktop code:

```sh
cd backend && go build -tags desktop ./... && go vet -tags desktop ./...
```

The macOS linker can show "built for newer 'macOS' version ... than being linked" warnings. They are not
errors.

## Environment variables

Read in `backend/internal/config/config.go` (server). The desktop app reads only `COLLAGEOMAT_DATA_DIR`
and `COLLAGEOMAT_DEV_FRONTEND_URL` (see [Desktop app](#desktop-app-macos-host)).

| Variable | Default | Dev container | Meaning |
|---|---|---|---|
| `COLLAGEOMAT_SECRET` | — (required for `serve`) | `dev-only-secret` | Encrypts connector configs. Changing it makes stored API keys unreadable |
| `COLLAGEOMAT_DATA_DIR` | `./data` (desktop: OS data dir) | `/workspace/data` | SQLite file `collageomat.db`, `photos/`, `thumbs/` and `tmp/` (desktop: also `secret`) |
| `COLLAGEOMAT_LISTEN` | `:8080` | — | Listen address |
| `COLLAGEOMAT_COOKIE_SECURE` | `true` | `false` | `Secure` flag of the session cookie |
| `COLLAGEOMAT_COOKIE_NAME` | `collageomat_session` | — | Session cookie name (valid cookie token) |
| `COLLAGEOMAT_PUBLIC_URL` | — (dev default) | — | Public URL of the server (`scheme://host[:port]`, http or https, no path, query, fragment or user info). RP ID of the passkeys = host name (see `COLLAGEOMAT_WEBAUTHN_RP_ID`), allowed origin = this URL. Not set → dev default: RP ID `localhost`, origins `http://localhost:4200` and `http://localhost:8080`, and a warning in the log at start. Invalid value → error at start (also for the CLI commands) |
| `COLLAGEOMAT_WEBAUTHN_RP_ID` | host of `COLLAGEOMAT_PUBLIC_URL` | — | RP ID of the passkeys (trimmed, lower case): the host of `COLLAGEOMAT_PUBLIC_URL` or a parent domain of it with at least 2 labels; no scheme, port, path, leading or trailing dot, no other IP address. Needs `COLLAGEOMAT_PUBLIC_URL`. Invalid value → error at start (also for the CLI commands). See [deployment.md](deployment.md#move-to-another-address) |
| `COLLAGEOMAT_IMPORT_CHUNK_MB` | `2` | — | Size of the chunks in MiB in which the browser uploads a collage package: whole number from 1 to 100. Invalid value → error at start (also for the CLI commands). The desktop app always uses the default |
| `COLLAGEOMAT_DEV_FRONTEND_URL` | — | — | Desktop app only (dev). Absolute http/https URL of `ng serve`, e.g. `http://localhost:4200`: non-`/api` paths go to it. Invalid value → error at start |

Local data:

- `data/` — dev database and photos (git-ignored). Inspect with `sqlite3 data/collageomat.db`.
- `data-prod/` — data of a locally started prod image (see [deployment.md](deployment.md)).
- `/.env` — local Immich test URL and API key for manual tests. Git-ignored, never commit it.

## Verification

The backend and the logic of the frontend have automated tests (see [Backend tests](#backend-tests) and
[Frontend tests](#frontend-tests)). Before handing over a change:

```sh
make test
cd backend && gofmt -l . && go build ./... && go vet ./...
cd frontend && npx ng build
```

After a change of desktop code (`backend/cmd/collageomat-desktop`), also run the host check of
[Desktop app](#desktop-app-macos-host).

Then give the developer concrete manual test steps (URLs, clicks, expected results).

GitHub Actions runs `make install` and `make test` on each push to a branch (`.github/workflows/test.yml`, Ubuntu VM).
Keep its Node version equal to `docker/Dockerfile.dev`; the Go version comes from `backend/go.mod`.

### Backend tests

`make test-backend` runs `go test -race ./...` in `backend/`, in the dev container or on a host with Go and a C compiler
(the race detector needs CGO). The desktop code (build tag `desktop`) has no tests. History, decisions and known gaps of
the first tests: [027-backend-tests.md](agent-plans/done/027-backend-tests.md).

```sh
make test-backend                                                # all tests
cd backend && go test -race -run <TestName> ./internal/<package>/  # single tests
cd backend && go test -race -count=3 ./internal/<package>/         # look for unstable tests
cd backend && go test -cover ./internal/<package>/                 # hint for gaps, there is no target value
```

#### When a test is necessary

Not each code path needs a test. Decide it in the plan of the feature:

| Change in the backend | Test |
|---|---|
| Login, sessions, passkeys, permissions, admin rules | Yes |
| Access to data of a user (new query, new route with an id) | Yes: also with another user |
| Files, uploads, image decoding, collage packages, other untrusted input | Yes: also with destructive values |
| Secrets, encryption, requests to external servers | Yes |
| Storage limit, transactions, cleanup after an error, parallel requests | Yes |
| Other business rules in a service (validation, calculation, copy and remap of data) | Yes, if an error damages data or is not visible at once |
| Bug fix in one of these areas | Yes: a test that fails without the fix |
| Simple handlers, DTO mapping, sort order, getters, exact message texts, libraries | No |
| Frontend | See [Frontend tests](#frontend-tests) |

#### Tests in a plan

Each plan with changes of the backend or of frontend logic has a section "Testing strategy":

- **Test tasks:** a table with package or file, function and what must be proven (standard case, edge cases, destructive values).
  Each task belongs to the implementation step of its code, not to a test step at the end.
- **Not tested:** what has no test on purpose, and why. "No tests" with the reason is a valid answer.
- **Manual tests:** what only the developer can check (UI, real NAS, Google sign-in).

Ask the developer if you are not sure that a test is necessary.

#### Rules for tests

1. Test what the function **should** do, not what the code does now. Read the doc comment,
   [architecture.md](architecture.md) and the plan first.
2. One standard case and the relevant edge cases: empty, limit, limit + 1, unknown id, repeated call.
3. Security-related functions also get destructive values: path traversal, NUL bytes, SQL fragments, oversized input,
   broken UTF-8, forged tokens, changed ciphertext, ZIP bombs, wrong content types, ids of another user.
4. Check the effect, not only the return value: rows, files on disk, sessions, no left-over files after an error, no
   change of the data of another user.
5. Compare errors by kind and key (`apperr`), not by the message text.
6. Make sure that the test can fail: break the code for a moment, or run the test before the fix.
7. The database is always real, never a mock. Never use `data/`, `data-prod/`, `COLLAGEOMAT_*` values of the
   environment (the dev container sets some) or the internet: use `t.TempDir()`, `t.Setenv` and `httptest`.
8. No `time.Sleep` for synchronization: use an injected clock, channels or `testing/synctest`.
9. Large limits only with cheap data (generated, sparse, highly compressed). A package should not need more than about
   30 s with `-race`.
10. If a test shows a bug in existing code: do not change the expectation, and do not fix the bug without a request.
    Report it to the developer. Until the decision, the test can start with `t.Skip("BUG: <short text>")`.

#### Structure of tests

- Only the standard `testing` package, no assertion or mock library.
- `<file>_test.go` is next to the tested file, in the same package. Use the external package `<package>_test` only if an
  import cycle makes it necessary (e.g. `collage` tests that need the real `photo` package).
- Similar cases: table tests with `t.Run` and speaking names. `t.Parallel()` where possible (not with `t.Setenv`),
  `t.Helper()` in helpers.
- Helpers are in `helpers_test.go` of the package. Look there first. Many packages have a `newFixture` (services with
  a real database, real files and test users) and `wantAPIError` (HTTP status + error key).
- **Database:** `testdb.Open(t, models...)` (`backend/internal/testdb`) gives each test its own empty SQLite file with
  the real pragmas and migrations. Give the models in the order of their foreign keys, like `models()` in
  `internal/app/app.go`. `testdb` must not import domain packages (import cycle).
- **Files:** `filestore.New` in a directory of `t.TempDir()`.
- **External servers:** a fake in the test, see `newNAS` (`connector/synology`), `newGoogle`
  (`connector/googlephotos`) and the passkey authenticator `newAuthenticator` (`passkey`).
- **HTTP tests** are in `internal/app` and start the complete app (`startServer`, `addUser`, `login`). Add one only for
  what a service test cannot show: route protection, cookies, content types.

Examples to copy: `auth/loginlimit_test.go` (clock, parallel use), `imaging/orientation_test.go` (table, fuzz test),
`collage/service_test.go` (fixture, two users), `connector/source_test.go` (function without a database).

#### New API routes

The tests in `internal/app` read all routes from the source code, so they check a new route automatically: 401 without
a session, 403 on `/api/admin/` for a normal user, 404 for the data of another user. For this:

- Write the pattern as a string literal (`handle("GET /api/...", h.x)`). The search does not find other forms.
- A new **public** route: add it to `needsSession` in `app/helpers_test.go`. Do this only if the plan says that the
  route is public.
- A new route with `{id}`: if it needs a request body, add a valid one to `bodies` in `TestUserCannotReachDataOfOtherUser`
  (`app/app_test.go`). A new kind of object also needs an entry in the id map there and an object in `addData`.

### Frontend tests

`make test-frontend` runs all frontend tests once, in the dev container or on a host with Node. They are logic tests:
Vitest with jsdom in Node.js (Angular builder `@angular/build:unit-test`), no browser and no backend. History, decisions
and known gaps: [032-frontend-tests.md](agent-plans/done/032-frontend-tests.md).

```sh
make test-frontend                                                     # all tests
cd frontend && npx ng test                                             # watch mode: again after each change
cd frontend && npx ng test --watch=false --include='**/crop.spec.ts'   # single files
cd frontend && npx ng test --watch=false --filter='<test name>'        # single tests (regular expression)
```

A new dependency in `package.json` needs `make install` first (the container has its own `node_modules`).

#### When a frontend test is necessary

Decide it in the plan of the feature (see [Tests in a plan](#tests-in-a-plan)):

| Change in the frontend | Test |
|---|---|
| Sign-in, guards, interceptor, return URL, links to foreign addresses | Yes: also with destructive values |
| Load, save, undo and redo, questions before work is lost | Yes |
| Stored or foreign data: `normalize*` functions, new fields, old collages | Yes: also missing and wrong values |
| Upload, import, retry, cancel, parallel requests | Yes |
| Arrangement and geometry (crop, snap, resize, units) | Yes |
| Limits that must be equal to the server (length, size, range) | Yes |
| Other logic, if an error damages data or is not visible at once | Yes |
| Bug fix in one of these areas | Yes: a test that fails without the fix |
| Templates, clicks, dialogs, focus, layout, drag gestures, Konva drawing | No: manual test |
| One-line API calls, label lists, DTO types, exact UI texts, libraries | No |

New texts need no own test: `src/locale/messages.spec.ts` checks all translations.

#### Rules for frontend tests

The rules 1, 2, 3, 4, 6 and 10 of the [backend tests](#rules-for-tests) apply too. Also:

1. The expected value comes from the documentation or from an own calculation (write it in a comment), never from the
   output of the present code. No snapshot tests.
2. Edge cases of numbers: 0, negative, `NaN`, infinite, limit and limit + 1.
3. Geometry and random results: test what must always be true (inside the image, aspect kept, no overlap, area filled),
   plus a few examples calculated by hand. Use a tolerance (`toBeCloseTo`) and a fixed random source.
4. Inputs must stay unchanged: `deepFreeze` makes a change throw an error.
5. HTTP: check method, URL, body and number of the requests, and the state after an error.
6. No real time and no real waiting: `vi.useFakeTimers()`. No internet, no real backend.
7. No exact UI texts, except where the text is the result (e.g. the order of the error messages).
8. A test that shows a bug in existing code keeps the correct expectation and is skipped with
   `it.skip('BUG: <short text>')`. Report the bug to the developer.

#### Structure of frontend tests

- `<file>.spec.ts` is next to the tested file. `describe`, `it`, `expect` and `vi` are global (no import).
- **Pure functions:** call them directly, without `TestBed`. Similar cases: `it.each`.
- Logic in a component: move it to a pure function in an own file and test this function.
- **Services, guards, interceptor:** `TestBed` with `provideHttpClient()`, `provideHttpClientTesting()` and
  `HttpTestingController`; `verify()` after each test.
- **Classes without Angular** (`AutoSaver`, `ThumbnailUpdater`): give fakes to the constructor.
- **Browser API:** `vi.stubGlobal` or `vi.spyOn`. `src/testing/setup.ts` restores these, the timers and `localStorage`
  after each test. All test files share one environment, so clean up other changes in the test (e.g. the DOM).
- Helpers are in `src/testing/` (not in the app build). Look there first:

| File | Content |
|---|---|
| `setup.ts` | Runs before each test file: empty canvas class (jsdom cannot draw), cleanup |
| `builders.ts` | Small valid objects: `user`, `placedPhoto`, `collageText`, `collageShape`, `collage`, ... |
| `editor-store.ts` | `loadedStore()`: `EditorStore` with a loaded collage, fake backend, and checks as `expectOneUndoStep` |
| `helpers.ts` | `seededRandom`, `randomSequence`, `deepFreeze`, `deferred`, `settle` |
| `arrangement.ts` | Checks of arranged frames: one frame per photo, no distortion, area filled without overlap |
| `crops.ts` | Model of a rotated and mirrored crop: image point at a frame point, no empty corner |
| `webauthn.ts` | Fake of the passkey API of the browser |

Examples to copy: `shared/validators.spec.ts` (tables, destructive values), `core/auth.interceptor.spec.ts` (HTTP),
`editor/auto-saver.spec.ts` (timers, fakes), `editor/editor.store.photos.spec.ts` (store, undo steps),
`editor/geometry/transform.spec.ts` (geometry), `editor/arrange/masonry.spec.ts` (properties of a layout).

### Synology connector

Manual tests need a NAS with Synology Photos (DSM 7 or newer) and an account without 2FA. The developer
enters URL, account and password in the connector form; never write NAS credentials to files in the repo.

To probe the Synology Web API by hand (e.g. after a DSM update, see the note in
[architecture.md](architecture.md#synology-connector)): use only read-only calls, send the password with
`curl --data-urlencode "passwd@<file>"` (never on the command line), keep the `_sid` out of logs and log
out after probing. Repeated failed logins make DSM block the IP address (auto-block).

### Google Photos connector

Manual tests need an own Google Cloud project with the Google Photos Picker API and a "Web application"
OAuth client (setup: README section "Connect Google Photos"). For the dev setup (`ng serve` on `:4200`,
`/api` proxied to `:8080`), register the redirect URI `http://localhost:4200/api/googlephotos/oauth/callback`
in the OAuth client. Enter client ID and secret only in the connector form; never write them to files in
the repo. Tokens, sign-ins and picks are in server memory only: a backend restart (e.g. `make backend-run`
again) needs a new sign-in and a new pick. See [architecture.md](architecture.md#google-photos-connector).

### Passkeys

The dev default of `COLLAGEOMAT_PUBLIC_URL` works without config: open http://localhost:4200 (or
http://localhost:8080 after `make build`). WebAuthn on `localhost` needs no HTTPS. `127.0.0.1` or another
host name does not work with the dev default.

- Use a browser with a passkey provider (Chrome, Safari, Firefox, a password manager), or the virtual
  authenticator of Chrome: DevTools → More tools → WebAuthn → "Enable virtual authenticator environment"
  → add an authenticator with "Supports resident keys" and "Supports user verification".
- Add a passkey in Profile → Passkeys, sign out, then sign in with "Sign in with passkey" (step 1) or
  "Use passkey" (step 2).
- Open ceremonies are in server memory only: a backend restart between begin and finish gives an error;
  try again.
- A passkey-only test user gets the password login back with `make user-passwd USERNAME=<name>`.

## Translations

UI languages: English (source locale `en`) and German (`de`). Concept: [architecture.md](architecture.md#ui-language-runtime-i18n).

1. Mark every new UI text with `i18n="@@<feature>.<key>"` or `$localize` (English).
2. Extract the source messages (writes `src/locale/messages.json`):

   ```sh
   cd frontend && npx ng extract-i18n --format json --output-path src/locale
   ```

3. Add the new IDs with their German text to `src/locale/messages.de.json` (same JSON format,
   `"locale": "de"`). Swiss spelling (`ss`, never `ß`), "du" form, keep all placeholders (`{$...}`, ICU
   parts) and leading/trailing spaces exactly. Remove IDs that no longer exist. `make test-frontend` finds
   missing and old IDs, different placeholders and `ß` (`src/locale/messages.spec.ts`). It does not find a
   text that was not extracted (step 2).
4. A new backend error key (see [architecture.md](architecture.md#error-responses)) needs a text in
   `frontend/src/app/shared/error-texts.ts` (`@@error.<errorKey>`) and its German translation (steps 2–3).
   Without it, the UI shows the English `msg`.

Test German: set the browser language to German (browser settings, or DevTools → Sensors → Locale) and
reload, or sign in and set Profile → Language → "Deutsch" (the user setting wins over the browser).

## Conventions

See [architecture.md](architecture.md) for the backend layering and frontend structure. Also:

- Go: stdlib style, doc comments on exported identifiers, `gofmt`/`go vet` clean.
- Angular: standalone components, signals, `inject()`, `@if`/`@for`, Angular Material.
- i18n: every UI text has an `i18n="@@<feature>.<key>"` attribute or uses `$localize` (English source text; German in `messages.de.json`, see [Translations](#translations)).
- Keep dependencies small. New libraries need the developer's approval.
- Use common clean code conventions (DRY, separation of concern), but don't over-use it: we need a clean architecture, which is maintainable, but small deviations for simpler readability is ok.

## Feature plans

Larger features are planned in `doc/agent-plans/<slug>.md` (goal, scope, decision log, testing strategy, steps with
status). Testing strategy: see [Tests in a plan](#tests-in-a-plan).
Finished plans move to `doc/agent-plans/done/`. Read the related plan before you change a feature.

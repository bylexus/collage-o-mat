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

No automated tests exist (decision of the developer). Before handing over a change:

```sh
cd backend && gofmt -l . && go build ./... && go vet ./...
cd frontend && npx ng build
```

After a change of desktop code (`backend/cmd/collageomat-desktop`), also run the host check of
[Desktop app](#desktop-app-macos-host).

Then give the developer concrete manual test steps (URLs, clicks, expected results).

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
   parts) and leading/trailing spaces exactly. Remove IDs that no longer exist. No check script exists: a
   missing ID shows the English text (console warning only).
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

Larger features are planned in `doc/agent-plans/<slug>.md` (goal, scope, decision log, steps with status).
Finished plans move to `doc/agent-plans/done/`. Read the related plan before you change a feature.

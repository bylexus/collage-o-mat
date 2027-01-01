# Architecture

## Overview

```
Browser (Angular SPA, Konva canvas)
   │  JSON over /api/...  (session cookie)
   ▼
collageomat (server binary)  or  collageomat-desktop (Wails window, same handler in-process)
   ├─ /api/...   httpapi router → domain modules (auth, passkey, collage, photo, connector, immich, synology, googlephotos, profile, admin, settings)
   ├─ /*         embedded SPA (internal/web, go:embed, fallback to index.html)
   ├─ SQLite     <DATA_DIR>/collageomat.db   (WAL, foreign keys on)
   ├─ files      <DATA_DIR>/photos/<collageId>/<random>.<ext>   (older files: <photoId>.<ext>)
   ├─ files      <DATA_DIR>/photos/<collageId>/<random>_thumb.jpg   (photo thumb, made at the first request)
   ├─ files      <DATA_DIR>/thumbs/<collageId>.jpg   (collage thumbnail, made by the editor)
   ├─ files      <DATA_DIR>/photos/.staging/<random>/   (photo files of a running package import)
   ├─ files      <DATA_DIR>/tmp/   (collage packages during the upload and the import)
   └─ Immich, Synology Photos, Google Photos   server-side proxy (the browser never talks to Immich, the NAS
                 or the Google APIs directly; only Google's sign-in and picker pages open in a popup)
```

Main principles:

- **Two entry points, one composition root.** `backend/cmd/collageomat` (server + admin CLI) and
  `backend/cmd/collageomat-desktop` (Wails v3 desktop app, build tag `desktop`) both use
  `backend/internal/app` (`app.New(app.Config{Mode, Config})` → root `http.Handler`, `Close()`).
- **Server: one static binary** (`CGO_ENABLED=0`), no separate web server. Subcommands: `serve`,
  `user add`, `user passwd`, `photos recalc-size`. It does not link Wails.
- **Desktop: one binary with the OS webview.** The Wails asset server passes the webview requests
  in-process to the root handler (no network listener); `/wails/...` goes to the Wails runtime. Needs CGO
  on macOS and Linux. Data dir: `os.UserConfigDir()` + `Collage-o-mat` (or `COLLAGEOMAT_DATA_DIR`); the
  secret is the file `<dataDir>/secret` (made at the first start). See
  [development.md](development.md#desktop-app-macos-host).
- **Frontend owns geometry.** Arrangement algorithms, crop math, rendering and export run in the browser
  (TypeScript + Konva). The backend never renders a collage.
- **Typed key columns + JSON props.** Tables have typed columns only for identity, ownership and file data.
  Layout and settings data is one JSON `TEXT` column per row (`collages.settings`, `photos.props`,
  `collage_texts.props`). The frontend owns the JSON structure; the backend checks that it is valid JSON
  and checks ownership. A change of the editor model needs no DB migration.
- **Schema migration:** GORM `AutoMigrate` at start (`models()` in `backend/internal/app/app.go`).
  New fields in JSON props need frontend defaults for old rows.
- **Editor save model:** the editor keeps the full layout (settings + photo props + texts) in memory. Each
  change makes an undo snapshot and a debounced (1 s) `PUT /api/collages/{id}/layout` with the full layout.

## Backend (`backend/`)

Go module `collageomat`. Wiring only in the composition root `backend/internal/app/app.go` (used by both
entry points). The entry points only read their config and run the server or the window. No package-level
mutable state.

### Domain packages (`internal/<domain>/`)

| File | Role |
|---|---|
| `model.go` | GORM models only |
| `store.go` | `GormStore` / `NewGormStore(db)` — the only layer that uses `*gorm.DB` |
| `service.go` | Business rules: validation, ownership, transactions. No `net/http`. Declares the `Store` interface it needs |
| `handler.go` | HTTP only: parse, call service, write result. Implements `httpapi.Module` |

| Package | Responsibility |
|---|---|
| `auth` | Users (incl. the language setting: `language.go` with the allowed values and `ValidateLanguage`), sessions (cookie token, SHA-256 hash in DB), login rate limit (`LoginLimiter`), `RequireAuth` (rejects inactive users; updates `users.last_active_at` max. once per hour), `RequireAdmin` (403 for non-admins, used after `RequireAuth`), `auth.UserID(r)`, `auth.SessionID(r)`. `Handler.StartSession` (session start after a successful login: housekeeping, new session + cookie, last activity, limiter reset, 200 + user DTO; used by the password login and the passkey login), `BlockedLoginError` (429 `auth.loginBlocked`), `LoginUsernameTooLong`. `GormStore` (`store.go`: all queries on users and sessions; also used by `admin`). `CreateUser` (the one way to create a user: CLI, admin, local user) and `GormStore.SetPassword` (the one way to set a password: hash, `password_login_disabled = false`, deletes the sessions). `PasswordChanger` (implements `profile.Passwords` and `passkey.Passwords`: `ChangePassword`, `VerifyPassword`, `EnablePasswordLogin`; uses the same `LoginLimiter` instance as the login). Declares `AvatarVersions` (implemented by `profile.Service`) for the user DTO. `Mode` (`localuser.go`: `ModeServer`, `ModeDesktop`; given to `NewHandler` and `NewUserResponse`, sent as `appMode` in the user DTO; desktop: no login/logout routes). Desktop mode: `EnsureLocalUser` (at start: user `local` exists and is active; new user: random unusable password hash, `password_login_disabled = true`, not admin), `RequireLocalUser` (desktop auth middleware, see [Security](#security)). No `service.go`: the rules are in `users.go`, `password.go` and `passwordchange.go` |
| `passkey` | Passkeys (WebAuthn, library `github.com/go-webauthn/webauthn`): registration, list and delete in the profile, passkey login (discoverable credentials), passkey-only mode. `NewWebAuthn(rpID, origins)` (RP display name `Collage-o-mat`, no attestation, resident key + user verification required, timeout 5 min), in-memory ceremony store (`ceremonies.go`, see [Passkeys](#passkeys)), user handle (`user.go`: `UserHandle` = user ID as 8-byte big-endian, `UserIDFromHandle`). Depends on `auth` (one direction only): `auth.User`, the shared `*auth.LoginLimiter`, `SessionStarter` (implemented by `*auth.Handler`), `Passwords` (implemented by `*auth.PasswordChanger`), `Transactor` (`db.Transactor`), `auth.AvatarVersions` (user DTO) |
| `collage` | Collages, texts, layout save (one transaction), collage thumbnails (`ThumbnailFiles` interface, implemented by `*filestore.Store`; one JPEG per collage id in `<DATA_DIR>/thumbs/`). `Service.SetThumbnail` / `OpenThumbnail` check the owner; the upload is re-encoded with `imaging` (JPEG, long edge ≤ 512 px, quality 80) through the shared `*imaging.DecodeLimiter`. See [Collage thumbnails](#collage-thumbnails). Export and import as a package file (`package*.go`; `TempFiles` interface, implemented by `*filestore.TempStore`), see [Collage package](#collage-package) |
| `photo` | Photo rows and files, connector import (preview: stored as downloaded; original: `process.go` calls `imaging`, no scaling; `SourcesByType` in `sources.go` picks the `Sources` of the connector type), local upload (`process.go`: calls `imaging`, long edge ≤ 2560 px), file serving, photo thumbs (`thumb.go`, see [Photo thumbs](#photo-thumbs)). Stores the file size in `photos.size_bytes` and checks the storage limit when a photo is stored (see [Storage quota](#storage-quota)); `RecalcSizes` (`recalc.go`) for the CLI `photos recalc-size`. `CollagePhotos` (`collage_photos.go`) implements `collage.Photos`, also the file access, check and create of the [collage package](#collage-package); `staging.go` = photo files of an import before its transaction |
| `connector` | Connectors per user, `Kind` registry (strategy per connector type), config encrypted with `secretbox`. `source.go`: helpers shared by the connector types (`Loader`, `LoadTyped`, `DecodeStored`, `DecodeInput`, `SameHostRedirects`, `PageParam`, `WriteThumbnail`, ...) |
| `connector/immich` | Immich HTTP client, album/asset listing, thumbnail proxy |
| `connector/synology` | Synology Photos (DSM 7) Web API client with session cache, album/folder/item listing (Personal Space, shared albums, Shared Space), thumbnail proxy, import source. See [Synology connector](#synology-connector) |
| `connector/googlephotos` | Google Photos Picker API: OAuth sign-in per import (`golang.org/x/oauth2`), in-memory token cache and picks (selections), picker session client, thumbnail proxy, import source. See [Google Photos connector](#google-photos-connector). Not registered in the desktop mode |
| `desktop` | Desktop mode only (module registered only in `ModeDesktop`; server → 404). Interface `Native` (`SaveFile(ctx, suggestedName)` → path, ok, err; `OpenURL(url)`; `Packages`, implemented by `*collage.Service`), `Native` implemented with Wails in `cmd/collageomat-desktop/native.go` and given in `app.Config.Native`. Routes: `POST /api/desktop/save-file?name=<file>`: name = plain file name (≤ 255 bytes, no path parts, no control characters) with `.png` / `.jpg`; `Content-Type` must match the extension (other image type → 415, mismatch → 400); body max. 512 MiB (413); shows the save dialog first, then streams the body into a temp file in the target folder and renames it (atomic, an existing file is replaced) → `{saved: true}`, cancel → `{saved: false}`. `POST /api/desktop/collages/{id}/save-package` (`{name}`, plain file name with `.collageomat`): loads the collage (404), shows the save dialog, writes the [package](#collage-package) to the file (atomic, same answer). `POST /api/desktop/open-url` (`{url}`): only absolute `http` / `https` URLs with a host and no user info (else 400) → system browser, 204 |
| `profile` | Profile of the session user: password change (the handler uses the `Passwords` interface), language setting, avatar (upload → `imaging` square ≤ 500×500 JPEG, store, serve, delete), own storage usage (the handler uses the `Storage` interface, `*quota.Service`) |
| `admin` | User management for admins (`/api/admin/users...`): list with usage counts and storage usage, create, update (admin/active flags, own storage limit, language, new password), delete with all data. Rules: an admin cannot change (except the own storage limit), set the password of or delete the own account; at least one active admin always remains (checked in the same transaction). Deactivate and new password delete the user's sessions. Delete: each collage through `collage.Service.Delete` (rows + photo directory), then the `users` row (FK cascade). Uses `auth.GormStore` (no own store). Interfaces: `Collages` (`*collage.Service`, also the usage counts), `Quotas` (`*quota.Service`), `Avatars` (`*profile.Service`) |
| `settings` | System-wide settings (`/api/admin/settings`): typed `Settings` struct, one `system_settings` row per field (key = JSON name), defaults in `Defaults()`, rules in `validate()`. New setting = new field, no migration. `maxUserStorageBytes` (default 2·10⁹, 0 = unlimited) is the server default storage limit per user (see [Storage quota](#storage-quota)) |
| `quota` | Storage limit per user: effective limit (`users.max_storage_bytes` or the server default; `NewUnlimitedService` for the desktop mode: no storage limit, the limit is always 0), usage (`Usage`, `UsedBytesAllUsers`), pure helpers (`Exceeds`, `Full`, `Effective`, `FormatBytes`) and the 409 errors (`FullError`, `PhotoError`, `CopyError`). No handler. Does not import `photo`, `collage`, `admin` or `profile`; they import it only for the helpers and get `*quota.Service` through own interfaces (`photo.Quotas`, `collage.Quotas`, `admin.Quotas`, `profile.Storage`). Interfaces: `Store` (own `GormStore` on `users`), `UsedBytes` (`photo.GormStore`), `Settings` (`*settings.Service`) |

Rules:

- Cross-domain access only through small interfaces declared by the consumer and implemented by an adapter
  in the provider package (example: `collage.Photos` implemented in `internal/photo/collage_photos.go`). Exceptions: `admin` uses `auth.GormStore` directly;
  `connector.Loader` is declared in `connector`, because all connector types and `photo` use it.
- Ownership: service methods take the session `userID`. A missing record **or** one of another user gives
  `apperr.ErrNotFound` → 404.
- Errors: services return `apperr` errors; `httpapi.WriteServiceError` maps them to HTTP status + the
  error body (see [Error responses](#error-responses)). Unknown errors → 500 (`internal`), real error
  logged. Wrap errors with context (`%w`).

### Error responses

Every API error has the body `{"errorKey": "<key>", "msg": "<English text>", "params": {...}}` (`params`
omitted when empty). The backend stays language-free; the frontend shows a translated text per key.

- **`errorKey`:** stable string, independent of the HTTP status. Own keys `<domain>.<camelCaseKey>` (e.g.
  `auth.invalidLogin`, `quota.photo`) for errors that a user can cause in the UI. Generic keys for
  technical errors that the UI never sends (`request.invalid`, `request.invalidJson`,
  `request.unsupportedMediaType`, `request.tooLarge`, `request.timeout`, `notFound`, `conflict`, `tooManyRequests`,
  `upstream`, `internal`, `auth.unauthorized`, `auth.forbidden`); the English detail stays in `msg`.
- **`params`:** raw values that the frontend formats in the UI locale (numbers as numbers, e.g. bytes,
  minutes; names as strings). Text of a third-party service (Immich, Synology, Google, network errors) goes
  into the param `detail` and is shown untranslated inside the translated sentence.
- **Backend:** `apperr.Validation` / `Conflict` / `NotFound` / `TooManyRequests` / `Upstream(key, params, format,
  args...)`, `apperr.WithKey(key, params, err)` (key for a client error), `apperr.UpstreamFrom(err)`,
  `apperr.DetailOf(err)`; handlers write errors with `httpapi.WriteError(w, status, errorKey, msg)` /
  `httpapi.WriteErrorParams(..., params)`. Signatures, key rules and the generic keys: package comment of
  `backend/internal/apperr/apperr.go`.
- **Frontend:** `errorMessage(err, fallback?)` (`shared/error-message.ts`) → `localizeError(errorKey,
  params, msg)` (`shared/error-texts.ts`, one `$localize` text per key, ID `@@error.<errorKey>`). Unknown
  key or missing/wrong param → the English `msg`. Status 0 → network text; no error body → fallback.
- The same `errorKey` + `params` (next to the English `error` text) are in the connector test result
  (`connector.TestResult`, `POST /api/connectors/{id}/test`) and in the Google Photos pick status (`error`
  status). The server-rendered OAuth callback failure page stays English.
- A new user-reachable error needs an own key and a text in `frontend/src/app/shared/error-texts.ts` (and
  its German translation, see [development.md](development.md#translations)).

### Shared packages

| Package | Content |
|---|---|
| `app` | Composition root: `Config` (`Mode` (`auth.Mode`) + `config.Config` + `Native` (`desktop.Native`, desktop mode only)), `New` (DB + migration, disk storages, all services and handlers; the wiring depends on the mode: desktop = `auth.EnsureLocalUser` + `auth.RequireLocalUser`, `quota.NewUnlimitedService`, `desktop` module, no passkey, admin, settings and Google Photos modules, no WebAuthn), `Handler` (API + embedded SPA), `Close`, `OpenDB` (also used by the CLI commands), `models()` |
| `httpapi` | Router (`NewRouter`), `Module` interface, `HandlerFunc` (handler that returns an error, written with `WriteServiceError`), `Router(mux, middlewares...)` (route registration), JSON read/write (`ReadJSON`, `WriteJSON`), `ServeImmutable` (images that the browser may cache forever), `Nullable[T]` (request field: missing vs. `null`), `PathID`, middleware (logging, recover, require JSON content type), error body (`WriteError`, `WriteErrorParams`) and error mapping (`WriteServiceError`) |
| `apperr` | `ErrNotFound`, `ErrConflict`, `ErrTooLarge`, `ErrTooManyRequests`, validation error, upstream error; every client error has a `Detail` (error key, English message, params) and the generic key constants (see [Error responses](#error-responses)) |
| `db` | Open SQLite with pragmas, `AutoMigrate`, transactor |
| `jsoncol` | GORM column type for JSON stored as `TEXT` |
| `imaging` | Uploaded images (JPEG, PNG, WebP): format check, header check (≤ 60 MP), decode, EXIF orientation, flatten on white, optional square center crop, downscale, JPEG encode. `ReadLimited` / `ReadUpload` (size limit). `DecodeLimiter` (`Process`): one instance per app (made in `internal/app`, 2 slots), shared by `photo`, `profile` and `collage` |
| `filestore` | `Store`: files in one directory (photos, thumbnails); atomic write (temp file, sync, rename), all access through `os.Root`. `TempStore`: temporary files for large uploads in `<DATA_DIR>/tmp`; `NewTemp` removes the files of an earlier run, so only one instance may use the directory |
| `config` | `COLLAGEOMAT_*` environment variables (see [development.md](development.md#environment-variables)) |
| `secretbox` | AES-256-GCM, key = SHA-256(`COLLAGEOMAT_SECRET`) |
| `web` | Embedded SPA from `internal/web/dist` (filled by `make build` or the Dockerfile). `Cache-Control`: build files with a hash in the name (JS, CSS, `media/`) = `public, max-age=31536000, immutable`; `index.html` and all other files = `no-cache` |

### Security

- Server mode: all `/api` routes need a session, except `GET /api/health`, `POST /api/auth/login`,
  `POST /api/auth/passkey/begin` and `POST /api/auth/passkey/finish`.
- `/api/admin/...` routes also need `users.is_admin` (`RequireAdmin`, else 403). Inactive users
  (`users.is_active = false`) cannot log in (generic 401) and their sessions are rejected.
- Mutating `/api` requests must have `Content-Type: application/json`. Exceptions (see
  `httpapi.RequireJSON`): `POST /api/collages/{id}/uploads`, `PUT /api/profile/avatar` and `PUT /api/collages/{id}/thumbnail` also accept
  `image/jpeg|png|webp`; `POST /api/desktop/save-file` (desktop mode only) also accepts `image/png|jpeg`;
  `PUT /api/collage-imports/{id}/chunks/{number}` also accepts `application/octet-stream` (its handler accepts
  only this type).
  With the `SameSite=Lax` cookie this is the CSRF protection.
- **Content-Security-Policy** (`httpapi.ContentSecurityPolicy`, server mode only; not tested with the webviews of the
  desktop app): `default-src 'none'`, then only `'self'` for scripts, images, fonts and requests. Styles also need
  `'unsafe-inline'` (Angular adds the component styles at runtime). Consequences:
  - No inline scripts: the production build has `inlineCritical: false` (`frontend/angular.json`), because the inlined
    critical CSS adds an inline script to `index.html`.
  - No `data:` or `blob:` images and no resources from other hosts. A feature that needs one must extend the policy.
  - `frame-ancestors 'none'`: other pages cannot show the app in an iframe.
- Password change (`PUT /api/profile/password`) needs the current password. Wrong current passwords count
  in the login rate limit (same `LoginLimiter`, same key username + client IP; blocked → 429). A wrong
  current password gives 400, not 401, because the frontend logs out on 401. Success deletes all other
  sessions of the user; the current session stays.
- Login rate limit: one `LoginLimiter` instance for the password login, the passkey login and the
  password checks in the profile (3 failures in 15 min per key → blocked for 15 min, 429
  `auth.loginBlocked`). Key: `LoginKey(username, ClientIP(r))` (username trimmed, lower case). The passkey
  login uses the typed username, or an empty username for the usernameless login. `LoginLimiter.Attempt` tests and
  counts in one step **before** the slow password or passkey check (a success resets the key), so that parallel
  requests cannot pass the block.
- Password login: a wrong password, an inactive user and a passkey-only user all give the same 401
  `auth.invalidLogin`. bcrypt runs in all cases (same timing), and the failure counts in the limiter.
- Passkey login: step 1 of the login page (username) makes no server call, so nothing about the user
  leaks. Every failure (unknown or expired ceremony, invalid response, unknown passkey, user handle not
  the owner, inactive owner, owner is not the typed username) gives the same 401 `auth.passkeyFailed`
  and counts in the limiter; the real reason is only logged. Success: the same session cookie and user DTO
  as the password login. Details: [Passkeys](#passkeys).
- Passkey-only mode (`users.password_login_disabled`): enable needs ≥ 1 passkey (else 409
  `passkey.noPasskey`) and the current password (wrong password → 400 `auth.wrongCurrentPassword`, counts
  in the limiter); other sessions stay. Disable needs a new password (password change rules); it deletes
  the other sessions. While on: no password login, password change → 409 `auth.passwordLoginDisabled`,
  delete of the last passkey → 409 `passkey.lastPasskey` (check + delete in one transaction).
- Recovery of a passkey-only user (passkey lost): CLI `collageomat user passwd --username <name>` or the
  admin "new password" (`PATCH /api/admin/users/{id}` with `newPassword`). Both set a new password and
  `password_login_disabled = false` (`auth.GormStore.SetPassword`).
- Connector secrets (Immich API key, Synology password, Google OAuth client secret) are stored encrypted
  and are never returned by the API (`apiKeySet: true` / `passwordSet: true` / `clientSecretSet: true`
  only).
- The Google OAuth callback (`GET /api/googlephotos/oauth/callback`) needs the session cookie (the
  `SameSite=Lax` cookie is sent on the top-level redirect from Google) and a valid, unexpired `state` that
  belongs to the session user (single use). Google access tokens stay in server memory only; they are never
  sent to the browser and never part of error messages or logs.
- **Desktop mode** (`auth.ModeDesktop`): no login. At start, `auth.EnsureLocalUser` makes sure that the
  user `local` exists and is active. `auth.RequireLocalUser` replaces `RequireAuth`: it puts this user into
  the context of each request (no cookie, no session row, `auth.SessionID` = 0, no `last_active_at`
  update). Not registered (→ JSON 404): `POST /api/auth/login`, `POST /api/auth/logout`, all passkey routes
  (`/api/auth/passkey/*`, `/api/profile/passkeys*`, `PUT /api/profile/passkey-only`),
  `PUT /api/profile/password`, `/api/admin/users*`, `/api/admin/settings`. No storage limit
  (`quota.NewUnlimitedService`). Google Photos is not available (no `googlephotos` kind, handler and
  `photo.Sources` entry: create → 400 "unknown connector type", its routes → 404). Only in this mode:
  `/api/desktop/save-file`, `/api/desktop/collages/{id}/save-package` and `/api/desktop/open-url`
  (package `desktop`; they write files and open the system browser). **This is safe only because the desktop handler is in-process** (Wails
  asset server, no TCP listener): the middleware trusts every request. Never serve this handler on a
  network port.

### Passkeys

- **Relying party:** RP ID = `COLLAGEOMAT_WEBAUTHN_RP_ID` (the host of `COLLAGEOMAT_PUBLIC_URL` or a parent
  domain of it, checked in `config.validRPID`; default: that host), allowed origin = that URL
  (`scheme://host[:port]`, `config.Config.RelyingParty()`). Not set → dev default: RP ID `localhost`,
  origins `http://localhost:4200` and `http://localhost:8080`, and a warning in the log at start. An
  invalid URL or RP ID stops the start. Passkeys are bound to the RP ID: after a change of the RP ID, the
  stored passkeys are unusable (see [deployment.md](deployment.md#move-to-another-address)).
- **Ceremony:** one begin/finish pair. The begin answer has a random `ceremonyId` (32 bytes, base64url) and
  the `options` (the `publicKey` member in the JSON form of the browser). The server keeps the WebAuthn
  session data in memory (`passkey/ceremonies.go`): TTL 5 min, one-time use (removed on the first finish,
  also on failure), max 10,000 open ceremonies (full → 429). A registration ceremony is bound to the
  session user (finish by another user → 400 `passkey.ceremonyExpired`). No cookie, no DB table; a
  restart or a second instance loses the open ceremonies.
- **Registration:** `residentKey: required`, `userVerification: required`, `attestation: none`,
  `excludeCredentials` = the passkeys of the user. Name: trimmed, 1–64 characters (`passkey.nameInvalid`).
  A credential ID that exists already → 409 `passkey.duplicate`; the library rejects the response → 400
  `passkey.registrationFailed` (details logged).
- **Login:** always discoverable (no `allowCredentials`), `userVerification: required`. The "Use passkey"
  button of step 2 runs the same ceremony and sends the typed username; the server then checks that the
  passkey owner has exactly this username (after trim). The handler finds the passkey by its credential ID
  and checks that the user handle is its owner. Order in finish: username too long → 401 (no limiter
  entry); limiter check (429); take ceremony + validate; owner active; owner = typed username; store the
  credential (sign counter, flags) and `last_used_at`; `StartSession`.
- **Sign counter:** stored. A counter that did not increase (`CloneWarning`, synced passkeys report 0) is
  only logged, not rejected.
- Deleting a user deletes the passkeys (FK `ON DELETE CASCADE`).

### Connectors and import sources

- A connector type is a `connector.Kind` (`Type`, `BuildConfig`, `PublicConfig`, `Test`), registered in
  `newConnectorService` in `internal/app/app.go`. Types: `immich` (`connector/immich`), `synology`
  (`connector/synology`), `googlephotos` (`connector/googlephotos`). `connector.Service` does not know the
  concrete types. Desktop mode: `googlephotos` is not registered (Google blocks its sign-in in embedded
  webviews; planned in `doc/agent-plans/007.5-desktop-google-photos.md`).
- Each type has its own service + handler with type-specific browse routes
  (`/api/connectors/{id}/<type>/...`; Google Photos also has the connector-independent OAuth callback
  `/api/googlephotos/oauth/callback`); the service checks ownership (`connector.Service.LoadConfig`) and the
  connector type (wrong type → validation error).
- Import: `photo.Service` takes one `photo.Sources`. In `internal/app/app.go` this is `photo.SourcesByType`
  (`internal/photo/sources.go`) with a map connector type → `Sources` (`immich.Service`,
  `synology.Service`, `googlephotos.Service`). It loads the connector, picks the `Sources` of its type
  (unknown type → validation error) and delegates. It is in `photo` because `connector` cannot import `photo` (import cycle).

### Storage quota

- Each user may store only a limited sum of bytes: photo files (`photos.size_bytes`) + collage data
  (`collages.content_bytes`) of all collages of the user. Avatars, photo thumbs and collage thumbnails do not count. Limit = `users.max_storage_bytes` if set, else the system setting
  `maxUserStorageBytes`; 0 = unlimited in both places. Sizes are decimal (1 GB = 10⁹ bytes).
- `size_bytes` = bytes of the stored file: uploads and imports set the size of the written data, a photo
  copy and a collage duplicate set the bytes really copied. Rows from before this column have 0 until
  `collageomat photos recalc-size` sets them from the files on disk.
- `content_bytes` = bytes of the stored JSON (settings, props of the texts, shapes and photos) + 256 bytes
  (`collage.RowBytes`) for each collage, text, shape and photo row, so that many empty elements count too. Each
  transaction that changes these data must call `collage.UpdateContentBytes` at its end. Collages from before this
  column are filled at the start (`FillContentBytes`).
- **Full storage:** new things are refused (create, duplicate, package import, photo upload, connector import). The
  layout save of an existing collage always works, also over the limit, so that no work is lost.
- **Guarantee:** `photo.GormStore.Create` (one transaction, used by upload, connector import and photo copy): insert
  the row → used bytes of the user → over the limit: roll back and return
  `quota.PhotoError`. The transaction holds the SQLite write lock when it reads the sum, so parallel
  uploads or import workers cannot both pass the check. Duplicate and package import do the same check once, at the
  end of their transaction.
- **Photo files:** the file is written before the row, with a random name (`newFileName`), and removed if
  the insert fails. The name must not contain the photo id: `AUTOINCREMENT` never reuses the id of a
  deleted row, but a rolled-back insert gives its id free again, so a cleanup by id could delete the file
  of another request. For the same reason a failed duplicate removes only the files it has written.
- **Pre-checks (fast fail only):** import refuses before any download if the user is at or over the
  limit (`quota.FullError`); duplicate refuses before any copy if used + size of the source collage is
  over the limit (`quota.CopyError`); the [package import](#collage-package) does the same with the size of
  the valid photos and the collage data of the package, and at the start of the upload with the size of the package. A photo that does not fit stops a connector import like any other error;
  photos imported before stay. A duplicate and a package import stay all-or-nothing.
- **Error:** `apperr.Conflict` → 409, e.g. `{"errorKey": "quota.photo", "msg": "storage limit reached:
  1.95 GB of 2 GB used, the photo needs 3.1 MB", "params": {"usedBytes": 1950000000, "limitBytes":
  2000000000, "neededBytes": 3100000}}` (keys `quota.full`, `quota.photo`, `quota.copy`). The frontend
  formats the byte params in the UI locale.
- Lowering a limit below the used bytes keeps the existing collages; only new things are refused.

### Photo thumbs

- **Storage:** file `<name>_thumb.jpg` beside the photo file `<name>.<ext>` in `<DATA_DIR>/photos/<collageId>/`.
  No DB column, so old photos need no migration. Used by the [photo stash](#photo-stash-and-canvas).
- **Create:** at the first `GET .../thumb` (owner check as for `/file`): JPEG, long edge ≤ 320 px, quality 80,
  EXIF orientation applied, through the shared `*imaging.DecodeLimiter`. A failed store is only logged (the
  thumb is still served). A photo file that cannot be processed gives a validation error.
- **Serve:** `httpapi.ServeImmutable`, as the photo file.
- **Delete:** removed with the photo (also a thumb that was created while the photo was deleted) and with the
  directory of the collage. A collage duplicate does not copy thumbs.
- **Quota:** thumbs do not count to the storage limit.

### Collage thumbnails

- **Storage:** file `<DATA_DIR>/thumbs/<collageId>.jpg` (directory made at start, `config.ThumbnailsDir()`)
  and the nullable column `collages.thumbnail_updated_at` = version of the file (null = no thumbnail).
  The frontend renders the image (the backend never renders a collage); the backend only re-encodes it.
- **Upload (`PUT`):** owner check first (foreign or unknown collage → 404), body max. 1 MB (413
  `request.tooLarge`), `Content-Type` `image/jpeg|png|webp` (else 400), re-encode to JPEG (long edge
  ≤ 512 px, quality 80), atomic file replace, then `thumbnail_updated_at = now`. It sets the column with
  `UpdateColumn`, so `updated_at` ("Last change") stays the same.
- **Serve (`GET`):** owner only; foreign collage, unknown collage or no thumbnail (or missing file) → 404.
  `Content-Type: image/jpeg`, `Cache-Control: private, max-age=31536000, immutable`,
  `X-Content-Type-Options: nosniff`, `http.ServeContent`. The frontend adds `?v=<unix ms of
  thumbnailUpdatedAt>` (`thumbnailUrl()`), so a new thumbnail is a new URL.
- **Stale:** `thumbnailUpdatedAt == null || thumbnailUpdatedAt < updatedAt`.
- **Delete:** `Service.Delete` removes the file after the row delete (also for the admin user delete). A
  missing file is not an error; other file errors are logged only.
- **Duplicate:** after the commit the file and the `thumbnail_updated_at` of the source are copied (source
  without thumbnail or without file → copy has none; an error is only logged, the copy then has no
  thumbnail). Not in the transaction, because the file name contains the collage id (see "Photo files" in
  [Storage quota](#storage-quota)). The copy's `updated_at` is newer, so its thumbnail is stale and the editor renews it on the
  first open.
- **Quota:** thumbnails do not count to the storage limit.
- **Frontend render:** `renderThumbnail(content, images)` in `canvas/page-image-renderer.ts` draws the page
  with the export scene (page aspect, long edge 512 px, JPEG quality 0.8). `images` are the images that
  `EditorCanvas.loadedImages()` has loaded (`PreloadedImages`: photo id → `HTMLImageElement`), so photos
  are not loaded and decoded again; missing ones are loaded as in the export.
- **Update job (`ThumbnailUpdater`, `features/editor/thumbnail-updater.ts`, owned by `EditorStore`):** a
  plain class with the flag "changed since the last thumbnail". It renders the committed layout and
  uploads it; one update at a time, errors only logged (`console.warn`), the flag is cleared only after a
  successful upload. Triggers:
  - **Save:** `markChanged()` after each successful layout save (and after a photo delete). An update
    starts when the last one started ≥ 30 s ago (one timer, also while the user keeps editing).
  - **Tab hidden:** `visibilitychange` → hidden → update at once with `fetch(..., { keepalive: true })`
    (`CollageApi.uploadThumbnailKeepalive`; the `HttpClient` cannot do keepalive). Blobs > 60 KB use a
    normal request (keepalive limit 64 KiB).
  - **Editor open:** once, when the canvas has rendered the scene and all images are loaded, if the
    thumbnail is stale (`GET /api/collages/{id}` gives `updatedAt` and `thumbnailUpdatedAt`). This is the
    only way to get a thumbnail for old collages.
  - **Leave:** `editorLeaveGuard` (`canDeactivate` on `collages/:id`) → `EditorPage.prepareLeave()`. If the
    layout is unsaved or the flag is set: loader overlay "Updating preview…", flush the auto-save, render,
    upload; max. 5 s, then navigate anyway (timeout or error: `console.warn`, no message). It never
    blocks the navigation.
- **Collage list:** card grid (`features/collages/`, CSS grid `repeat(auto-fill, minmax(220px, 1fr))`):
  square image box (`object-fit: cover`) with the thumbnail, or a placeholder icon if there is none or the
  image fails to load; name (link to the editor), last change, photo count and stored size (icons, no
  labels), three-dot menu (Rename, Duplicate, Export package, Delete). The list never renders thumbnails.
- **Collage list sort order:** sorted in the frontend (`features/collages/collage-sort.ts`), by title
  (locale collator, numeric) or last change, ascending or descending; ties by id, newest first.
  A `sort` icon button in the page header opens a menu with 4 entries (title A–Z / Z–A, last change
  newest / oldest first); the active entry has a tick. The choice is stored in localStorage
  (`collageomat.collageSort`); default: last change, newest first (= server order).

### Collage package

One complete collage as a file, for the transfer to another instance. Code:
`backend/internal/collage/package.go` (format, limits), `package_export.go`,
`package_import.go`, `package_upload.go`.

- **Format:** ZIP, file name `<collage name>.collageomat` (`PackageFileName`, same rules as
  `exportFileName()` in the frontend: lowercase, `_` for each run of whitespace or invalid characters).

  | Entry | Content |
  |---|---|
  | `manifest.json` | `{format: "collageomat-collage", formatVersion, exportedAt}` |
  | `thumbnail.jpg` | [Collage thumbnail](#collage-thumbnails); optional |
  | `photos/<id>.<ext>` | Stored photo files, unchanged (incl. metadata), not compressed; also the stash photos |
  | `collage.json` | `{name, settings, photos: [{id, file, mimeType, props}], texts: [{id, props}], shapes: [{id, props}]}`; last entry |

  Photo ids are those of the source collage. A photo with a missing file has `file: ""`. No user data,
  connector id or source asset id.
- **Format version** (`packageFormatVersion`): a newer package is imported with a warning. When to increase
  it: see `AGENTS.md`.
- **Export:** the database rows are read in one transaction, then the ZIP is streamed to the response (no
  temp file, no transaction open during the download). An error after the start aborts the connection
  (`http.ErrAbortHandler`), so the client does not take an incomplete file as complete. `HEAD` checks only
  that the collage exists and belongs to the user.
- **Upload** (`PackageUploads`): the browser cuts the file into numbered chunks (`File.slice()`) and sends 6 at the
  same time. The server writes chunk `n` directly to the position `n * chunkSize` of one temporary file per upload
  in `<DATA_DIR>/tmp`, so the order does not matter and no copy is necessary at the end.
  - Chunk size: `COLLAGEOMAT_IMPORT_CHUNK_MB` (default 2 MiB); the client gets it from the server.
  - A chunk counts as received only with exactly the expected length. It can be sent again: a received chunk is not
    changed any more; if an earlier request still sends it, that one gets 429.
  - The import starts only if all chunks are received (else 409 `collagePackage.uploadIncomplete`).
  - An upload larger than the free storage of the user + 5 MiB is refused at the start (409 `quota.copy`).
  - Time limit for one chunk request: 2 minutes + 1 minute per MiB of the chunk size, then 408 `request.timeout`. The
    frontend sends the chunk again.
  - Max. 2 open uploads per user (409 `collagePackage.tooManyUploads`). An upload expires after 15 minutes without
    activity. The state is in memory: a restart ends all uploads, and leftover files are removed at the next start.
- **Import:** reads the complete temporary file (`archive/zip` needs random access) and removes it at the end.
  - Max. 3 imports run at the same time on the server; others wait. A waiting request stops when the client disconnects.
  - All content is checked, and the photo files are written to `<DATA_DIR>/photos/.staging/<random>/`. This can take long
    and holds no database lock.
  - Then one short transaction: collage, photos, texts and shapes with new ids (photo ids remapped as for a duplicate),
    storage limit, move of the photo files into the directory of the collage. Then the thumbnail.
  - After a crash, `photo.RemoveStaged` cleans up at the next start. `moves.json` in the staging directory, written before
    the move, tells it which files belong to which collage.

  Photos are like uploads (`connector_id` NULL, `source_asset_id` = `sha256:<hash>`). After an error, no
  rows and files stay. Storage limit: see [Storage quota](#storage-quota).
- **Limits** (the package is untrusted; read bytes are counted, ZIP header sizes are not trusted, entry
  names are never disk paths):

  | Limit | Value | Over the limit |
  |---|---|---|
  | Upload | 2 GiB | 413 `request.tooLarge` |
  | All unpacked data | 2 GiB | `collagePackage.tooLarge` |
  | ZIP entries; photos, texts, shapes (each list) | 10,000 | `collagePackage.tooLarge` |
  | ZIP directory | 4 MiB | `collagePackage.tooLarge` |
  | `manifest.json`, `collage.json` | 32 MiB each | `collagePackage.tooLarge` |
  | One photo (JPEG or WebP, ≤ 60 MP) | 100 MiB | warning, photo skipped |
  | Thumbnail | 1 MiB | warning, no thumbnail |

- **Errors** (no new collage): not a ZIP, wrong `format`, `manifest.json` or `collage.json` missing or not
  readable, settings not a JSON object → 400 `collagePackage.invalid`; a limit of the table; photos over the
  storage limit → 409 `quota.*`.
- **Warnings** (the collage is made; `warnings: [{key, params}]`, keys `collagePackage.*`): `newerVersion`,
  `photoMissing`, `photoInvalid`, `textInvalid`, `shapeInvalid` (`number` = 1-based position in the list;
  `photoInvalid` also `detail` and optional `reasonKey` / `reasonParams`), `thumbnailInvalid`,
  `nameReplaced` (empty → "Collage", too long → shortened).

### Synology connector

> **Note for future agents:** the Synology connector depends on the **undocumented** `SYNO.Foto.*` Web
> API of Synology Photos. It is reverse-engineered (community docs) and was verified live on 2026-11-16
> against DSM 7 / Synology Photos. DSM or Synology Photos updates can change it without notice. If
> Synology calls fail after an update, re-investigate the API: probe with `SYNO.API.Info` (`query=all`, no
> login) and read-only calls only. Known pitfalls:
>
> - The album filter of `SYNO.Foto.Browse.Item` `list` is `album_id`. With `id` the filter is silently
>   ignored and the whole library is returned.
> - Do not send the `session` param at login: a custom session name gives error 402.
> - `limit=0` returns an empty list: always page with a limit.
> - Errors come as HTTP 200 with JSON `{"success":false,"error":{"code":N}}`, also from thumbnail and
>   download URLs.
> - The preview import requests the `xl` thumbnail with the derived `cache_key` `<id>_0`. This works only
>   because the NAS does not validate `cache_key`.
>
> The verified calls, params and responses are in
> [agent-plans/done/synology-connector.md](agent-plans/done/synology-connector.md) ("Live probe").

Scope: Synology Photos on DSM 7 or newer, **Personal Space** of the account (own albums and the folder
tree), the albums that other NAS users shared with the account ("Shared with me") and the folder tree of
the **Shared Space** (`SYNO.FotoTeam.*`, only if the account has access). No Photo Station (DSM 6), no
Shared Space albums, no public share links, no 2FA. Videos are hidden (`photo` and `live` items are
shown).

Package `backend/internal/connector/synology/`:

| File | Content |
|---|---|
| `kind.go` | `Kind` (`Type = "synology"`): config `{url, account, password, skipTlsVerify}` (URL stored as `scheme://host[:port]`, a path like `/photo/` is removed; an empty password on update keeps the stored one); public config `{url, account, passwordSet, skipTlsVerify}`. Two shared `*http.Client`s: normal and one with `InsecureSkipVerify`, chosen by `skipTlsVerify`. `Test` logs in with its own session, reads one album and logs out. `Client(connectorID, stored)` returns a client with the cached session of the connector |
| `client.go` | Web API client: POST/GET to `<url>/webapi/entry.cgi`, `_sid` param, JSON envelope `success`/`data`/`error.code` (a JSON answer to a thumbnail/download is an error), login (`SYNO.API.Auth` v6, `format=sid`, POST), album/item/folder listing, thumbnail, original download (folder/item/thumbnail/download calls take a `space`). Same-host redirects only (never from https to http), 30 s timeout. `APIError` messages are user-safe (never contain password or sid) |
| `session.go` | `session` (sid, one login at a time, login failure cooldown), `passphraseCache` (shared album id → share token), `sessionCache` (one session + passphrase cache per connector id; replaced when the stored config changes) |
| `service.go` | `Service`: albums and shared albums (all pages, sorted by name), album/shared album/folder items (pages of 250), folder with subfolders (Personal Space and Shared Space), Shared Space availability (`SharedSpaceAvailable`), thumbnail proxy, `Source` (implements `photo.Sources`), `parseAssetRef` (all three asset id forms) |
| `handler.go` | Routes `/api/connectors/{id}/synology/...` (see [API](#api)) |
| `types.go` | API names/versions (`SYNO.Foto.*`, `SYNO.FotoTeam.*`), `space` (`personalSpace`, `sharedSpace`), error codes, NAS response types |

Session handling:

- The session id (sid) is cached in memory per connector (`Kind`). Concurrent callers wait for one login.
- NAS error 106, 107 or 119 (session timeout / interrupted / invalid) → log in again **once** and repeat
  the request.
- Login errors are never retried. After a failed login, the session returns the same error for **1
  minute** (`loginCooldown`) without a NAS request. *Why:* DSM auto-block blocks the server IP after
  repeated failed logins. A config change gives a new session (ends the cooldown). The connector test is
  not affected (own session).

Image sizes: grid thumbnail = `m` (short side 320 px); preview import = `xl` (short side 1280 px, already
rotated); original import = `SYNO.Foto.Download` with one `unit_id`. If the original is not JPEG, PNG or
WebP (e.g. HEIC, Live Photo ZIP), the `xl` thumbnail is used instead (`SourceImage.Fallback`).

Asset ids (`photos.source_asset_id`, canonical decimals): Personal Space photo = `<itemId>`; photo of a
shared album = `s:<albumId>:<itemId>`; Shared Space photo = `t:<itemId>`. `parseAssetRef` parses all three,
for the thumbnail route and the import (the `t:` form selects the Shared Space APIs).

Shared albums ("Shared with me"):

- Listed with `SYNO.Foto.Sharing.Misc` v2 `list_shared_with_me_album`. Each album has a **passphrase**
  (share token generated by Synology). Albums without id or passphrase are dropped.
- The passphrase stays on the server: routes, browser and DB use only the album id. It is cached in memory
  (album id → passphrase) in the connector's `sessionCache` entry (a config change clears it). A cache miss
  loads the shared-album list once more; a still unknown album → 404.
- API forms (`_sid` always sent): items = `SYNO.Foto.Browse.Item` `list` with `passphrase=<token>`
  **instead of** `album_id` (both → error 120); thumbnail = `SYNO.Foto.Thumbnail` v2 with `id=<item id>`,
  `type="item"` and `passphrase="<token>"` (quoted); original = `SYNO.Foto.Download` v2 with
  `unit_id=[<id>]` and `passphrase="<token>"` (quoted).
- If the NAS refuses the original (Synology API error that is not a login or session error, e.g. "viewer"
  role), the import uses the `xl` thumbnail (`SourceImage.Fallback`).
- These API forms are based on
  [esp32-photoframe-server PR #63](https://github.com/aitjcize/esp32-photoframe-server/pull/63) (DSM 7.4.1)
  and were verified on 2026-11-17 by listing and importing from a shared album on the test NAS. Not
  separately verified: the "viewer"-role fallback and whether `_sid` is needed with the passphrase.
  Details and open questions: [agent-plans/done/synology-shared-albums.md](agent-plans/done/synology-shared-albums.md).

Shared Space (Team Space):

- A folder tree that the NAS admin shares with several users (folder-based, no passphrase: access is a
  permission of the account). API family `SYNO.FotoTeam.*`, which mirrors the Personal Space APIs.
- **Space:** the client calls `getFolder`, `listFolders`, `listItems`, `thumbnail` and `original` take a
  `space` (struct of API refs name + version for `browseFolder`, `browseItem`, `thumbnail`, `download`):
  `personalSpace` (`SYNO.Foto.*`, built from the existing constants) or `sharedSpace` (`SYNO.FotoTeam.*`).
  Methods and params are the same for both spaces. The `photo` package and the import API are unchanged.
- **Availability:** `SharedSpaceAvailable` reads the Shared Space root folder. NAS error **801** (not a
  login error) → `available: false` (seen on the test NAS for an account without Shared Space access;
  meaning not documented). Other errors → 502. On the folder routes, 801 gives the generic error message.
- Folder navigation and the original fallback work as in the Personal Space (root = `get`/`list` without
  `id`; non-JPEG/PNG/WebP original → `xl` thumbnail with `Fallback=true`).
- **API forms** (from unofficial community docs; verified on 2026-11-17 by the developer's test on the test
  NAS: tab, folder navigation, thumbnails and import work):
  `SYNO.FotoTeam.Browse.Folder` v1 `get`/`list` (root without `id`), `SYNO.FotoTeam.Browse.Item` v1 `list`
  with `folder_id`, `SYNO.FotoTeam.Thumbnail` v1 `get` with the item id and `type="unit"`,
  `SYNO.FotoTeam.Download` v1 `download` with `unit_id=[<id>]`. Alternatives if a call fails after a DSM update: thumbnail
  `type="item"`; root folders with `list_parents`; versions from `SYNO.API.Info`; thumbnail path
  `/synofoto/api/v2/t/Thumbnail/get` (reported for newer DSM). Sources and open questions:
  [agent-plans/done/synology-shared-space.md](agent-plans/done/synology-shared-space.md).

### Google Photos connector

> **Note for future agents:** verified live (2026-11-17, with a fake OAuth client): the token endpoint
> answers an unknown client with HTTP 401 `invalid_client`; `sessions.get` uses the host
> `photospicker.googleapis.com` (`photoslibrary.googleapis.com` gives 404, although the sessions guide
> shows it in an example). **Not verified live yet** (needs the developer's real OAuth client): the
> `invalid_grant` and `redirect_uri_mismatch` answers of the connection test, the full flow (sign-in →
> picker → items → import), whether `=d` returns HEIC originals as HEIC. **Never use `popup.closed`** in the
> import dialog: `photos.google.com` sends `Cross-Origin-Opener-Policy: same-origin-allow-popups`, the
> browser severs the popup reference and `popup.closed` reads `true` while the picker is open (a cancel
> then deletes the Google session and "Done" fails in Google). Details and open questions:
> [agent-plans/done/google-photos-connector.md](agent-plans/done/google-photos-connector.md).

Why the Picker API: since 2025-03-31 the Google Photos Library API gives third-party apps read access only
to media that the app created. To read existing photos, the user selects them in Google's own picker page
(Google Photos **Picker API**, scope `photospicker.mediaitems.readonly`). There is no album or library
browsing in Collage-o-mat. Videos (all items with `type != PHOTO`) are dropped and counted
(`skippedVideos`).

OAuth client per connector: each connector has the OAuth client ("Web application") of the user's own
Google Cloud project. Setup for users: README section "Connect Google Photos".

- Config `{clientId, clientSecret, redirectUri}`; public config `{clientId, clientSecretSet, redirectUri}`.
- Client ID required. Client secret required on create; an empty secret on update keeps the stored one.
- Redirect URI: the config form shows `window.location.origin + "/api/googlephotos/oauth/callback"`
  read-only (copy button) and sends it; the backend stores it (no env var, no trust in `Host` /
  `X-Forwarded-*`). Rules: absolute URL, path exactly `/api/googlephotos/oauth/callback`, no user info,
  query or fragment, scheme `https` (`http` only for host `localhost` / `127.0.0.1`).
- OAuth endpoint: `golang.org/x/oauth2/endpoints.Google` with `AuthStyleInParams` (not
  `golang.org/x/oauth2/google`: it pulls in an extra module). No `prompt` and no `login_hint`.

In-memory state (one `state` per `Service`, one mutex, lazy `sweep()` at each service call). **All of it
is lost on a server restart** (the user signs in and picks again):

- **Token cache:** connector id → access token + SHA-256 of the stored config. Valid until
  min(sign-in + 30 min, token expiry − 1 min). Used only for the same config (a config change needs a new
  sign-in). No refresh token, nothing in the DB. A 401 from Google on `sessions.create` drops the token
  (new sign-in).
- **OAuth states:** random `state` → {user, connector, pick}, 10 min, single use. An expired state sets
  its pick to `error` ("not finished in time").
- **Picks:** random `pickId` → {user, connector, Google session id, status, items, `skippedVideos`}. TTL
  1 h after creation, 55 min after the items are listed (`baseUrl` is valid 60 min). Max 20 open picks
  per user (→ 429). Status: `signin` (waits for the callback), `picking` (Google session exists),
  `done` (items listed), `error` (user-safe message). Expired picks with a still cached token get a
  best-effort Google `sessions.delete`.

Flow of one import:

1. The dialog opens an empty popup synchronously on the click (popup blockers), then
   `POST .../googlephotos/picks` → `{pickId, openUrl}` and sets the popup location.
2. Cached token → the server creates the picker session at once, `openUrl` = `<pickerUri>/autoclose`. No
   token → `openUrl` = Google sign-in URL with a new `state`; Google redirects the popup to
   `GET /api/googlephotos/oauth/callback?code&state` → the server exchanges the code, caches the token,
   creates the picker session and answers 302 to `<pickerUri>/autoclose`. A failure gives an HTML page
   (HTTP 400) "Sign-in failed: <reason>. Close this window." and the pick status `error`.
3. The user picks photos in Google's page and clicks "Done"; the popup closes itself (`/autoclose`).
4. The dialog polls `GET .../picks/{pickId}` with `pollIntervalMs` (Google's interval, clamped 1–10 s,
   default 3 s). The server calls `sessions.get` (one poll per pick at a time) until `mediaItemsSet`, then
   `mediaItems.list` (all pages, page size 100, max 50 pages) and keeps the photos with `baseUrl` in
   memory. Poll errors: 401 → `error` (sign-in expired), 404 → `error` (session expired), network / 5xx →
   stays `picking`.
5. The grid shows the photos (thumbnails through the proxy). Import with the normal
   `POST /api/collages/{id}/import`: the `googlephotos` Source finds the media item in the `done`, unexpired
   picks of user + connector (latest listed wins) and downloads it with the cached token. Not found → "The
   Google Photos selection expired. Pick the photos again."; no token → "The Google sign-in expired. Pick
   the photos again."
6. Closing the dialog → `DELETE .../picks/{pickId}` for each pick (memory + Google `sessions.delete` if a
   token is cached).

Package `backend/internal/connector/googlephotos/`:

| File | Content |
|---|---|
| `kind.go` | `Kind` (`Type = "googlephotos"`): config validation (see above), public config, `Test`; exports `CallbackPath`, `Scope`, `OAuthConfig(cfg)` |
| `client.go` | Picker API client (`https://photospicker.googleapis.com/v1`): `sessions.create/get/delete`, `mediaItems.list`, `baseUrl` download with `Authorization: Bearer`. 30 s timeout, max 5 redirects (only to https), JSON limit 8 MiB, `pickerUri`/`baseUrl` must be https. `APIError` messages are user-safe (never contain the token or a `baseUrl`) |
| `state.go` | In-memory state: token cache, OAuth states, picks, TTLs, `sweep` |
| `service.go` | `Service`: `CreatePick`, `Callback` (code exchange, picker session), `Pick` (poll, list items, drop videos), `DeletePick`, `Thumbnail`, `Source` (implements `photo.Sources`) |
| `handler.go` | Routes `/api/connectors/{id}/googlephotos/...` and the OAuth callback (see [API](#api)); HTML failure page (`html/template`) |
| `types.go` | Picker API response types (`PickingSession`, `PickedMediaItem`, error body) |

Image sizes (`baseUrl` suffix): grid thumbnail = `=w400-h400`; preview import = `=w2048-h2048` (fits in
2048×2048 px); original import = `=d`. If the item `mimeType` or the response Content-Type of `=d` is not
JPEG, PNG or WebP (e.g. HEIC), the preview is used instead (`SourceImage.Fallback`). A response that is not
`image/*` is rejected.

Asset ids (`photos.source_asset_id`): the Google media item id (persistent: the same photo always has the
same id).

Connection test: a real test needs a sign-in, so `Test` exchanges the dummy code
`collageomat-connection-test` at Google's token endpoint (15 s timeout). Google checks the client and the
redirect URI before the code: `invalid_grant` → OK; `invalid_client` / `unauthorized_client` → "Client ID
or client secret is wrong"; `redirect_uri_mismatch` → "Redirect URI is not registered in Google Cloud";
other code → "Google answered: <code>"; no code → "Google answered with HTTP status N"; network error →
"Google cannot be reached: …". Each result has its `errorKey` (`googlePhotos.test*`, `googlePhotos.oauth*`).

## Frontend (`frontend/`)

Angular 22 standalone components, signals, `inject()`, new control flow, OnPush, Angular Material. No state
library.

### UI language (runtime i18n)

UI languages: English (`en`, source locale) and German (`de`, Swiss spelling `ss`). All texts are marked for
Angular i18n (`i18n="@@<feature>.<key>"`, `$localize`). One bundle; the translations are loaded at runtime
(`loadTranslations()` of `@angular/localize`), not with `ng build --localize`.

- **Resolution** (`main.ts`, before `bootstrapApplication`): `fetchInitialUser()` (`core/initial-user.ts`,
  plain `fetch('/api/auth/me')`, 401/error = not signed in) → language = `users.language` of the user, else
  the first entry of `navigator.languages` with primary subtag `en` or `de` (e.g. `['fr-CH', 'de-CH', 'en']`
  → `de`), else `en`. The login page always uses the browser preference.
- **Loading** (`loadLanguage`): for `de` the lazy chunks `src/locale/messages.de.json` (hashed, no stale
  cache) and the Angular locale data `de-CH`. Sets `$localize.locale` and `<html lang>`. Format locale
  (`LOCALE_ID`, `DatePipe`, `Intl.NumberFormat`): `en` → `en-US`, `de` → `de-CH`. A missing translation
  shows the English source text (console warning).
- **Bootstrap:** the app code (`app.config`, `app`) is imported dynamically after the translations are
  loaded, so module-level `$localize` constants are translated. Static imports in `main.ts` must stay free
  of `$localize`. The `/me` user is handed to `AuthService` with the token `INITIAL_USER` (no second `/me`).
- **Full page reload** (`location.assign` / `location.reload`) after login, after logout, on a session 401
  (`auth.interceptor.ts` → `/login?returnUrl=...`) and after a language change in the profile. The new page
  load resolves the language again.
- **Files:** `src/app/core/i18n/languages.ts` (supported languages, must match
  `backend/internal/auth/language.go`; browser detection, `resolveLanguage`, format locales, language
  names), `src/app/core/i18n/load-language.ts`, `src/app/core/initial-user.ts`, `src/locale/messages.json`
  (extraction output, not used at runtime), `src/locale/messages.de.json` (German),
  `src/app/shared/error-texts.ts` (texts of the API error keys). Workflow: [development.md](development.md#translations).

| Path | Content |
|---|---|
| `src/app/app.routes.ts` | Routes: `login` (own layout); `AppShell` with `authGuard` and the children `collages`, `collages/:id` (editor), `settings/connectors`, `profile`, `about`, `admin` (`adminGuard`; tab children `users`, `settings`) |
| `src/app/layout/app-shell.*` | `AppShell`: base layout of all signed-in pages (main toolbar + page outlet). Toolbar: optional page content left and right of the app title (`toolbar-slots.ts`: `<ng-template appToolbarContent="start">` and `"title"` in the page; the editor shows the back button, and the collage name with the page info, there); navigation links on the right, left of the icon buttons; round profile button (`UserAvatar`) opens a `mat-menu` (username, Admin badge, Profile, Log out; no Log out in the desktop mode); for admins an icon button `manage_accounts` (Administration) left of About |
| `src/app/core/api/` | One API service per resource (`CollageApi` (incl. `checkPackage`, `importPackage` with upload progress events), `PhotoApi`, `ConnectorApi`, `ImmichApi`, `SynologyApi`, `GooglePhotosApi`, `AuthApi` (incl. `beginPasskeyLogin`, `finishPasskeyLogin`), `ProfileApi`, `PasskeyApi` (`passkey.api.ts`: own passkeys list/register/delete, passkey-only on/off), `AdminApi`, `DesktopApi` (`desktop.api.ts`, desktop mode only: `saveFile(blob, fileName)` → `false` on cancel, Content-Type from the `.png` / `.jpg` extension; `savePackage(collageId, fileName)`; `openUrl(url)`)) |
| `src/app/core/desktop-links.ts` | `openExternalLinksInBrowser`: desktop mode only, registered once by the root `App` component. One document click listener: a click on an `<a>` (`closest('a')`) with an absolute `http` / `https` URL to another origin, or with `target="_blank"`, → `preventDefault()` + `DesktopApi.openUrl` (system browser; errors only `console.warn`). Router links (same origin) stay in the app. *Why:* the webview opens no new windows |
| `src/app/core/webauthn.ts` | Small wrapper of the WebAuthn browser API with the browser JSON helpers (`PublicKeyCredential.parseCreationOptionsFromJSON` / `parseRequestOptionsFromJSON`, `credential.toJSON()`), no library: `isWebAuthnSupported()`, `createPasskeyCredential(options)`, `getPasskeyAssertion(options)` (both resolve `null` on cancel: `NotAllowedError`, `AbortError`), `isCancelError`, `isAlreadyRegisteredError` (`InvalidStateError`). `AuthService.loginWithPasskey(username?)` uses it |
| `src/app/core/i18n/` | UI language: supported languages, resolution, loading of translations and locale data (see [UI language](#ui-language-runtime-i18n)) |
| `src/app/core/models/` | Typed DTOs (incl. `api-error.ts`: error body) and JSON props models (`collage.ts`, `photo.ts`, `text.ts`, `shape.ts`, `shadow.ts`); connector DTOs (`connector.ts`, `immich.ts`, `synology.ts`, `google-photos.ts`), passkey DTOs (`passkey.ts`) and the neutral import types `SourceAlbum`, `SourceAsset`, `SourceAssetPage` (`source.ts`) |
| `src/app/features/editor/` | Editor page and store (`editor.store.ts`), undo history, auto save, thumbnail job (`thumbnail-updater.ts`), keyboard shortcuts (`shortcuts.ts`), field limits (`limits.ts`), result and error texts (`messages.ts`) and leave guard (`editor-leave.guard.ts`) |
| `features/editor/canvas/` | Konva rendering, transformers, crop mode, viewport, touch gestures (see [Touch devices](#touch-devices)), export renderer, adjusted/blurred image copies, `backdrop-blur.ts` (frosted glass, see [Backdrop blur](#data-model)) |
| `features/editor/arrange/` | Pure arrangement functions (grid, center with its layouts blocks / masonry / grid, random heap, masonry, blocks, lanes, justified lines) |
| `features/editor/toolbar/` | `SelectionToolbar`: floating toolbar below the selected photo, text or shape (anchor from `CollageRenderer`, hidden during gestures, crop mode and a drag from the photo stash, only the Swap button in swap mode); actions and movable CDK overlay popovers; the popover buttons of each element kind come from one list (`POPOVER_BUTTONS`); the text and shape popovers start the photo pick mode (see [Photo selection](#photo-selection-pick-and-swap-mode)) |
| `features/editor/photo-panel/`, `text-panel/`, `shape-panel/` | Popover sections of the selection toolbar (photo: border, shadow, adjustments, frame ratio; text: edit, outline; shape: edit, border; the shadow of texts and shapes is `ElementShadowSection` in `fields/`) |
| `features/editor/settings-panel/` | Collage settings in the left panel, grouped in an accordion (tab "Settings" of the side panel) |
| `features/editor/sidebar/` | Resize handle, width and layout (beside or over the canvas) of the side panel (see [Photo stash and canvas](#photo-stash-and-canvas), [Touch devices](#touch-devices)) |
| `features/editor/photo-stash/` | `PhotoStash` (tab "Photos" of the side panel), see [Photo stash and canvas](#photo-stash-and-canvas) |
| `features/editor/fields/` | Shared form fields (colour, opacity, `FillSelect`, `GradientFields`, backdrop blur (`BackdropBlurField`), `SliderField` (label + slider), number, `BorderFields` + `borderFormGroup`, `ShadowFields`) and the parts that the text and shape sections share: `bindElementForm` (`element-form.ts`: preview, commit and reset of a section form), `ElementFillFields`, `ElementShadowSection`; limits of the numeric fields: `limits.ts` |
| `features/editor/geometry/` | Pure math: crop, units (mm/pt/px), gradients, snapping (grid, helper lines, object edges), frame ratio |
| `features/editor/import/`, `upload/` | Connector import dialogs, local file upload. The editor toolbar "Import" button opens a `mat-menu` that lists the user's connectors (name + type; loaded with `ConnectorApi.list()` each time the menu opens; "Add a connector" links to the connector settings if there is none). An entry opens the dialog of the connector's type with that connector (`ImportDialogData.connector`): Immich (`import-dialog.*`: albums) or Synology (`synology-import-dialog.*`: tabs "Albums" / "Folders" / "Shared with me" / "Shared Space"; "Shared Space" is shown only if `SynologyApi.sharedSpace` returns `available: true` (checked when the dialog opens; on an error the tab is shown); folder navigation with breadcrumb, one trail per space (Personal Space, Shared Space)) or Google Photos (`google-photos-import-dialog.*`:
phases `start` ("Open Google Photos"), `waiting` (spinner, Cancel; popup opened synchronously on the
click, polls the pick with `pollIntervalMs` until `done`/`error`/Cancel; the popup is not touched after its
location is set (COOP, see Google Photos connector)), `grid`
(picked photos, all pre-selected, hint for skipped videos, "Pick more photos" appends without
duplicates), `error` (message, "Try again", "Show picked photos" if photos are picked); closing the dialog
deletes all its picks). All dialogs share the generic presentational components `AssetGrid<T extends SourceAsset>` (`asset-grid.ts`, thumbnail URL as function input) and (Immich, Synology) `AlbumList<T extends SourceAlbum>` (`album-list.ts`), `import-size.ts` (preview/original choice in localStorage, assets that can be imported in original size) |
| `src/app/features/connectors/` | Connector settings page ("Add connector" menu per type), connector dialog, one config form per type (`immich-config-form.ts`, `synology-config-form.ts`, `google-photos-config-form.ts`: client ID, client secret, read-only redirect URI of the current origin with copy button), `core/models/connector.ts` (`connectorTypeAvailable(type, desktop)`, `availableConnectorTypes(desktop)`: no Google Photos in the desktop mode, neither in "Add connector" nor in the editor import menu); the connector card shows the URL (Immich, Synology) or the client ID (Google Photos) |
| `features/editor/export/` | Export dialog: PNG, JPG or Package. Package (no options, hint about the photo metadata): the editor first saves open changes and the thumbnail (`EditorStore.saveChanges`; not saved → error, no export), then `CollagePackageExport`. The editor page saves the image: server mode `downloadBlob` (`<a download>`); desktop mode `DesktopApi.saveFile` (native save dialog; cancel → the dialog closes without a message; error → error text in the export dialog) |
| `src/app/features/collages/` | Collage list as a card grid (thumbnail or placeholder, name, last change, photo count, size, menu Rename / Duplicate / Export package / Delete; sort by title or last change), see [Collage thumbnails](#collage-thumbnails). "Export package" uses `CollagePackageExport` (`shared/`). "Import" button (only here): file input `.collageomat`, size check (2 GiB), `importCollagePackage` (`collage-package-import.ts`: start, 6 parallel chunks, max. 3 attempts per chunk, finish; an error or leaving the page cancels the upload), progress = finished bytes, then "Processing…"; without warnings a message, else `collage-import-report-dialog.ts` (texts per warning key; "Close" or "Open collage") |
| `src/app/features/admin/` | Admin page (tab nav): Users tab (table with avatar, flags, last activity date (`DatePipe 'mediumDate'`, `—` if none), counts, storage "used / max" (red when full, "(default)" without own limit), language (Browser default / English / Deutsch); create, edit and type-username delete dialogs; create and edit set an own storage limit or the server default and the language (`user-fields.ts`)), Settings tab (server default storage limit in GB, 1 GB = 10⁹ bytes) |
| `src/app/features/login/` | Login page, 2 steps: step 1 username + "Next" (no server call) or "Sign in with passkey" (usernameless); step 2 shows the username with "Change", password + "Sign in", "Use passkey" (passkey of the typed user). The passkey buttons are hidden if `isWebAuthnSupported()` is false. A cancel in the browser dialog shows no error. After success: full reload to the return URL. `/api/auth/passkey/finish` is in the ignore list of `auth.interceptor.ts` (a 401 there is a failed login, not a lost session) |
| `src/app/features/profile/` | Profile page: info (username, Admin badge, member since, storage usage), avatar card (upload, remove), language card (`mat-select` Browser default / English / Deutsch; a change saves at once and reloads the page), Passkeys card (list with name, added, last used; "Add passkey" with a name dialog `passkey-name-dialog.ts` (default `Passkey <date>`); delete with confirm dialog, disabled with a tooltip for the last passkey in the passkey-only mode; toggle "Sign in only with a passkey" with `passkey-only-dialog.ts` (on: current password; off: new password + repeat), disabled at 0 passkeys; a hint instead of the actions if the browser has no passkey support), change password card (hidden in the passkey-only mode). Desktop mode (`AuthService.isDesktop()`, from `appMode` of the user): no Passkeys card (no `/api/profile/passkeys` request) and no change password card |
| `src/app/shared/` | `ConfirmDialog`, `NotificationService`, `errorMessage(err)` + `error-texts.ts` (`localizeError`, see [Error responses](#error-responses)), `UserAvatar` (round avatar image or first letter of the username), `storage-size.ts` (GB conversion and formatting, 1 GB = 10⁹ bytes), `validators.ts` (shared form validators), `local-storage.ts` (read and write without storage errors), `helpers.ts` (`newUuid`, `nextPaint`, `sameData`), `dialog-save.ts` (`DialogSave`: saving and error state of a dialog that saves), `collage-package-export.service.ts` (`CollagePackageExport`, used by the collage list and the editor: browser = `HEAD` check, then direct download of the package URL (not held in memory); desktop mode = `DesktopApi.savePackage`), `download.ts` (browser download and export file name), `app-version.ts` (written by `make release`) |

Rules: only `core/api` services use `HttpClient`. Page components load data and hold state; dialogs and
presentational components use `input()`/`output()` and do no API calls. `HttpClient` uses the
default fetch backend, which cannot report upload progress (`reportUploadProgress` throws an error); large uploads
use chunks (see [Collage package](#collage-package)).

### Frontend tests

Logic tests with Vitest and jsdom in Node.js (target `test` in `angular.json`, builder `@angular/build:unit-test`): no
browser, no backend, no UI behaviour. When and how to write one: [development.md](development.md#frontend-tests).

- `<file>.spec.ts` is next to the tested file. `src/testing/` has the setup file, test data and shared checks. Both are
  excluded in `tsconfig.app.json`, so they are not in the app build; the types are in `tsconfig.spec.json`.
- The HTTP layer is replaced with `HttpTestingController` (services, store) or a fake `CollageApi` (package import).
- jsdom cannot draw. `src/testing/setup.ts` defines an empty `CanvasRenderingContext2D`, because `EditorStore` imports
  the canvas code. In the store tests, the thumbnail job is replaced.
- Logic that needs a test is in pure functions or in classes without Angular (`features/editor/geometry/`, `arrange/`,
  `AutoSaver`, `ThumbnailUpdater`, `login/return-url.ts`), not in the components.

### Photo stash and canvas

A photo of a collage is **placed** (on the canvas: on the page or beside it) or it is only in the **photo
stash**. `isPlaced(photo.props)` (`core/models/photo.ts`) decides; a photo that is not placed has `props = {}`.
No DB column. A photo is on the canvas at most once. The export draws placed photos only, and only the part on
the page.

- **Side panel:** tabs "Settings" (accordion) and "Photos" (stash). "Settings" is active when the editor opens.
  Both contents stay in the DOM, each with its own scroll position. A handle at the right edge changes the
  width (drag or arrow keys; 320 to 640 px; double-click resets to 400 px). The width is stored in
  localStorage (`collageomat.sidebarWidth`, `sidebar/sidebar-layout.ts`). The first button of the editor toolbar
  hides and shows the panel; this state is not stored. A hidden panel stays in the DOM (`inert`, same size), so
  the forms and scroll positions stay. A [photo selection](#photo-selection-pick-and-swap-mode) opens the panel.
- **Stash** (`PhotoStash`, presentational): thumbs of all photos of the collage in import order. A placed photo
  is dimmed and marked; a click selects it on the canvas. Other photos can be dragged. Each photo has one menu
  button with "Add to canvas" (only if the photo is not placed), "Copy photo" and "Delete photo". This changes
  during a [photo selection](#photo-selection-pick-and-swap-mode).
- **Import and upload:** new photos go to the stash only (`EditorStore.addToStash`), and the "Photos" tab opens. The
  canvas does not change, and there is no undo step. The user places the photos (drag, "Add to canvas", or
  re-arrange with "All photos from stash"). A connector import of the same photo again is skipped as already in
  the collage; an upload of the same file again adds a new photo. Undo / redo: a photo that is not in the snapshot (added later) is taken off the canvas.
- **Remove from canvas** (selection toolbar): `props = {}`, so the look (border, shadow, adjustment, crop,
  rotation, mirror) is lost; placed again, the photo has the collage defaults. No confirm, one undo step (undo
  restores the look). It is no manual layout change (no additional re-arrange question). The page background,
  text fills and the centre photo setting keep the photo.
- **Copy photo** (stash menu): a new, independent photo with its own row and file; `connector_id` is NULL,
  `props = {}`, so the look of the original is not copied. It goes to the end of the stash (the stash scrolls to
  it), with no undo step, and counts for the storage limit. So the same image can be on the canvas more than
  once ([Duplicate](#duplicate) does this with one action). If the original of a connector import is deleted and
  the copy stays, the import dialog does not mark the asset as "Imported".
- <a id="duplicate"></a>**Duplicate** (selection toolbar and Ctrl/Cmd+D, `shortcuts.ts`): a copy of the
  selected photo, text or shape in the same collage, with the same props, moved 20 screen px right and down
  (converted to mm with the current zoom, `EditorCanvas.screenToPageLength`), in front of all elements, and
  selected. One undo step.
  - Text and shape: a new element with a new UUID; a fill photo is shared (no file copy).
  - Photo: a photo is on the canvas at most once, so the store first uses the same endpoint as "Copy photo", then
    places the new photo with the props of the original at the time of the command. It is a manual layout change.
    Undo leaves the new photo in the stash (redo places it again). It does not take over the role of background
    or centre photo. While a copy runs, the button is disabled and no further photo copy starts; an error (e.g.
    storage limit) is shown and the canvas does not change.
  - The shortcut does nothing for a held key, in overlays and the side panel, in swap, pick and crop mode, and
    during a drag, rotation or resize. It always blocks the browser default (add bookmark), except in form fields
    and dialogs.
- **Delete** (stash only): permanent (row, file, thumb), not undoable, with confirm dialog; the text says so if
  the photo is placed.
- **Add to canvas** (stash menu): beside the page (x = page width + 10 mm, width ¼ of the page width), and the
  photo is selected. It continues the cascade 10 mm below the lowest photo that is still at a beside-page
  position (`nextBesidePageIndex`). The overflow of an arrangement starts at the page top.
- **Drag from the stash** (CDK drag and drop): a drop on the canvas (`EditorCanvas.clientToPage`) places the
  photo centred at the pointer, ¼ of the page width, image ratio kept, in front, and selects it
  (`arrange/beside-page.ts`). A drop on another photo does not replace it; a drop outside the canvas and `Escape`
  change nothing. It is a manual layout change. Touch: a long press (300 ms) starts the drag.
- **Re-arrange** uses the placed photos; with an empty canvas all photos. The arrangement dialog has the
  checkbox "All photos from stash": for this one time, off at each opening, not saved; with an empty canvas
  checked and locked, locked too if all photos are placed. "Re-arrange again" never uses it. Photos that do not
  fit in the layout go beside the page.
- **Centre photo** (`center` mode, set as centre, swap): only placed photos count. The setting stays when the
  photo is removed; until it is placed again, the first placed photo (smallest id) is the centre.

### Photo selection (pick and swap mode)

Four functions need a second click on a photo: the photo of the page background, the image fill of a text or of a
shape (pick mode) and "Swap" (swap mode). The click target is a photo on the canvas or in the stash.
The mode state is in `editor.page.ts`; the start of one mode ends the other one.

- **Side panel:** the start opens the panel and the tab "Photos". The tab stays at the end. If the start has opened
  a panel that lies over the canvas (see [Touch devices](#touch-devices)), the end closes it again. The user can
  close the panel or change the tab; the mode continues.
- **Stash in the mode:** a bar at the top names the function and has "Cancel". Each photo is one button, also a
  placed one; drag and photo menus are off. In swap mode the source photo is no target.
- **Canvas in the mode:** no edits; only a click on a photo counts. In pick mode, texts and shapes do not block the
  click.
- **Cancel:** Esc, "Cancel" or a second click on the active button. The mode also ends if the selection changes
  (e.g. "Add text").
- **Page background:** "Select photo" (without a background photo) or "Change photo" (beside "Remove image") in the
  background settings. The start clears the canvas selection. The mode also ends if the background type is no longer
  "Image" (e.g. undo). "Use as background" in the photo toolbar sets the same photo without a mode.
- **Image fill:** "Select photo" or "Change photo" in the edit popover of the text or shape; after the selection or
  cancel, the popover opens again.
- **Swap:** needs a selected placed photo and a second photo in the collage. With a placed target, the two photos
  exchange their frames and the source stays selected. With a target from the stash, it takes over the frame, own
  border and own shadow of the source, with a centred cover crop, and is selected; adjustments, rotation in the
  frame and mirror are not copied. The source goes to the stash (`props = {}`). If the source is the centre photo,
  the target becomes the centre photo. One undo step (`EditorStore.swapPhotos`, `swap-frames.ts`).
- **Availability:** background and image fill need a photo in the collage, placed or not.

### Pan and zoom

A full draw is slow with many shadows and blurred elements. So a continuous movement (wheel, trackpad, drag, 2
fingers) does not draw in each step (`canvas/view-motion.ts`, `ViewMotion`, used by `StageNavigator`):

- Each step moves the drawn bitmap with a CSS transform of the layer canvas. A zoom is thus not sharp during the
  movement. `ViewLayer` ignores the draws that Konva requests in the step.
- 150 ms after the last step, the layer is drawn completely, with the hit canvas (click detection). Nothing is drawn
  during the movement, so new areas at the edge stay empty until then (a draw can take 1 to 2 s on a tablet).
- This draw (and that of a press) uses the kept blurs, see [Backdrop blur](#data-model).
- A press during the movement draws first, so that the hit canvas fits the visible view.
- Draws with another cause (element drag, loaded image, new scene), the zoom buttons, "zoom to fit" and a resize are
  not held back. Each draw removes the CSS transform.

### Elements on the canvas

Photos, texts and shapes use the same code for all that does not depend on the kind:

- `canvas/element-view.ts`: `ElementView` is the base of `PhotoView`, `TextView` and `ShapeView` (group, drag events, box,
  gesture flag). `FilledElementView` adds the image of the photo fill (texts, shapes).
- `canvas/element-set.ts`: `CollageRenderer` has one `ElementSet` per kind: scene elements, views, handles and the rules of a
  gesture (`applyBox`: new props from a box, `onChange`: report to the owner). Select, move, rotate, resize, commit and
  stacking are written once for all kinds.
- `canvas/selection-transformer.ts`: base of the handles, with one set of callbacks (`TransformCallbacks`) for all kinds.

### Drag, rotate and resize of an element

`canvas/element-motion.ts` (`ElementMotion`, a `StepPainter` of the layer) draws the steps of a gesture of one photo, text
or shape (mouse, handles, 2 fingers):

- One bitmap holds all below the element, one all above it. Each step draws only: bitmap, element, bitmap, overlays (helper
  lines, handles), without the hit canvas. A changed view or other element makes new bitmaps. The end does one complete
  draw and frees the memory.
- **Blurred elements above the moved one:** with `ctx.filter` (Chrome, Firefox) each step looks as a complete draw; while
  the element touches such a backdrop, all above it is drawn live. Without it (Safari), these blurs do not change until the
  end of the gesture.
- **Known changes (`canvas/view-layer.ts`, `ViewLayer`):** the layer knows which areas have changed since the last draw
  (`markChanged`, `markAllChanged`; areas from `visualBounds()` of the views). A draw request without a report counts as
  "everything has changed". **New code that changes nodes on the page** must thus either request a draw as usual (all blurs are
  new), or report the areas and use `withoutContentChange`. During a gesture (`stepPainter` set), requests do not count, so
  other changes must be reported.
- `CollageRenderer.render` compares the new scene with the last one: a selection makes no new blurs, a changed element only those
  that it touches.

### Touch devices

Target: tablets. There is no global "is mobile" switch (an iPad identifies itself as a Mac by default); each part has its
own check, so the desktop does not change:

- **Side panel** (`sidebar/sidebar-layout.ts`): with `pointer: coarse` below 1024 px width, it lies over the canvas and is
  closed at the start; else it is beside the canvas and open. A change of the layout (device turned) sets the start state
  again. Over the canvas, it is invisible during a drag from the photo stash. A
  [photo selection](#photo-selection-pick-and-swap-mode) opens it for the time of the mode; to tap a photo on the
  canvas, the user may have to close it.
- **Selection toolbar:** with `pointer: coarse`, a short text below each icon (`@@editor.toolbar.short.*`), at most 7 buttons
  in a row. The `aria-label` keeps the full text.
- **Gestures with 2 fingers** (`canvas/touch-gestures.ts`, `TouchGestures`; only touch pointers):
  - The second finger cancels what the first one does (drag, handle, helper line, pan) without a commit. If there is nothing
    to restore, it draws nothing: a full draw would delay the start of the gesture. It sends a
    synthetic `touchcancel` to Konva, because Konva starts one drag for each finger; while `cancelling` is true, the commit
    functions of `CollageRenderer` restore the element.
  - After `DECISION_THRESHOLD_PX`, the largest movement decides (`decide`: move, pinch or twist) until the fingers are
    lifted. *Why not the position:* photos cover most of the page, so it cannot tell view and photo apart.
  - One finger never moves the view (`StageNavigator`); it is only for elements. Helper lines have a wider hit strip with
    `pointer: coarse`.
  - Move and pinch change the view, from any place. A twist rotates the selected photo, text or shape if the finger centre
    was on it at the start (same snap angles as the handle, one undo step); else it has no effect. No twist in crop, swap
    and pick mode.
  - Crop mode, finger centre on the frame: a pinch zooms the image in the frame, a move only moves the view.

## Data model

All tables have `created_at`, `updated_at` (except `passkeys`: `created_at` only). JSON columns are `TEXT`.

| Table | Columns |
|---|---|
| `users` | `id`, `username` unique, `password_hash` (bcrypt), `is_admin`, `is_active` (DB default `true`), `last_active_at` (nullable; set on login and max. once per hour on authenticated requests by `RequireAuth`, without a change of `updated_at`), `max_storage_bytes` (nullable; own storage limit, 0 = unlimited, NULL = server default), `language` (nullable; `en` \| `de`, NULL = browser default), `password_login_disabled` (not null, default `false`; `true` = passkey-only mode) |
| `system_settings` | `key` PK, `value` JSON |
| `sessions` | `id`, `token_hash` unique, `user_id` FK, `expires_at` |
| `passkeys` | `id`, `user_id` FK (`ON DELETE CASCADE`, index), `credential_id` unique (WebAuthn credential ID, base64url without padding), `credential` JSON (`webauthn.Credential`: public key, sign counter, flags, transports), `name` (max. 64), `created_at`, `last_used_at` (nullable; last login with the passkey). No `updated_at` |
| `user_avatars` | `user_id` PK + FK (`ON DELETE CASCADE`), `data` BLOB (JPEG, square, ≤ 500×500 px), `mime_type`. Own table, because `RequireAuth` loads the `users` row on each request |
| `collages` | `id`, `user_id` FK, `name`, `settings` JSON, `thumbnail_updated_at` (nullable; version of the file `<DATA_DIR>/thumbs/<id>.jpg`, null = no thumbnail; set by the thumbnail upload without a change of `updated_at`), `content_bytes` (size of the collage data for the [storage quota](#storage-quota); 0 = not yet calculated) |
| `collage_texts` | `id` (UUID from frontend), `collage_id` FK, `props` JSON (`TextProps`; `imageFill.photoId` refers to a photo of the collage, no FK) |
| `collage_shapes` | `id` (UUID from frontend), `collage_id` FK, `props` JSON (`ShapeProps`; `imageFill.photoId` as for texts) |
| `connectors` | `id`, `user_id` FK, `type` (`immich`, `synology`, `googlephotos`), `name`, `config` (encrypted JSON) |
| `photos` | `id`, `collage_id` FK, `connector_id` (NULL for uploads and photo copies), `source_asset_id` (Immich id, Synology item id, `s:<albumId>:<itemId>` for a Synology shared album photo, `t:<itemId>` for a Synology Shared Space photo, Google media item id, or `sha256:<hex>`), `file_name`, `size_bytes` (bytes of the stored file, default 0), `mime_type`, `width_px`, `height_px`, `props` JSON |

Units: page and element geometry in mm (frame centre `cxMm/cyMm`, rotation around the centre), font size
in pt, crop as normalized rectangle (0..1) of the source image. `z` is shared between photos, texts and shapes.
A re-arrangement (see [Photo stash and canvas](#photo-stash-and-canvas)) puts all texts in front of the photos (their own order stays) and does not change shapes.
The centre of a crop is the image point at the frame centre. `width * widthPx` and `height * heightPx` are
the visible frame sides in source px along the frame axes. With an image rotation the rectangle is turned
around its centre, so `x` / `y` can be negative and `width` / `height` greater than 1.
The exact JSON shapes are the TypeScript models in `frontend/src/app/core/models/`.

Photo look: the collage settings hold `defaultBorder` and `defaultShadow`; each photo's props can override
them (`border` and `shadow`: missing or `null` = default, else a full own object). A border
(`BorderSettings`) has a `type` (`none`, `color`, `polaroid`, `corners`) and the values of each type
(`color`: `widthMm`, fill; `polaroid`: `format` `p600`/`go`/`spectra`, card fill (fill: see Fills); `corners`:
`color`, `sizeMode` `fixed`/`relative`, `sizeMm`, `sizePercent`), kept when the type changes. A collage `defaultBorder` without a valid `type` (old format
`{ widthMm, color }`) is normalized to the defaults (type `none`); a photo `border` that is no valid
`BorderSettings` counts as no own border (`features/editor/photo-border.ts`: `effectiveBorder`,
`hasBorderOverride`). `PhotoView` draws the effective border with the pure layout of
`features/editor/border-geometry.ts` (`borderLayout`: fill rect + inner image clip + image rect). Polaroid: the card sizes are
`POLAROID_FORMAT_SIZES`; the card is scaled to the frame (`s = min(frameW / cardW, frameH / cardH)`),
the thick border is always at the bottom of the frame, and the image is cover-fitted into the inner
area (the centred part of the stored crop with the inner aspect, `coverPart`; the stored crop, crop
mode, arrange and swap do not know about the border). Photo corners: the image fills the frame (as
`none`); four closed Konva `Line` triangles lie on top of it at the frame corners, leg = `sizeMm` or
`sizePercent` % of the shorter frame side, clamped to half of it (`sizeInFrameMm`). The triangles have a
gap g = 2.5 % of the leg to the photo (`CORNER_GAP_RATIO`): the right-angle corner is the frame corner
moved out by g in both directions, the legs lie g outside the frame edges, so the triangles stick out
of the frame (the page background shows in the gap). They are in the outer, not clipped photo group
(above the clipped content), so neither they nor their shadow are cut by the frame; each has a fixed
soft shadow (black, 35 %, blur 8 % / offset 3 % of the leg, down-right). With corners the photo group
reports the frame as its client rect (`PhotoGroup` in `photo-view.ts`), so the selection handles,
resize snapping and the toolbar anchor use the frame only, as for the other types (helper lines with
`snapToPhoto` use the photo area, which is the full frame here). `BorderFields`
(type select + fields of the type) is used in the Border settings and in the photo border popover. An own
`shadow` with `enabled: false` = no shadow for this photo. Texts, photos and shapes use the same `Shadow` type.
`Shadow.spreadMm` (missing = 0, 0-20 mm, photos and shapes; the text shadow form has no Spread field) enlarges
the photo shadow by this length on each side. The spread rotates with the photo, the offset does not.
Re-arrange sets new frames but keeps each photo's own border, shadow, adjustment, image rotation and
mirror (see Photo rotation and mirror).

Corner radius: `BorderSettings.radius` (`sizeMode` `fixed`/`relative`, `sizeMm` 0-100, `sizePercent` 0-50 % of
the shorter frame side; missing = relative, 0). It is one value for all border types, for the collage default
and for own borders. `borderLayout` calculates two radii:

- **Frame shape (`radiusMm`):** the radius, limited to half the shorter frame side. 50 % = a circle in a
  square frame, a pill shape in other frames. Photo corners (`corners`): always 0, the field is hidden, and
  the stored value is kept.
- **Photo (`innerRadiusMm`):** `radiusMm` minus the smallest border side (at least 0), limited to half the
  shorter side of the inner area. So a colour border has a uniform width, and the photo stays square while
  the radius is not larger than the border.
- **Drawing:** `PhotoView` clips the frame content (border, glass) and the image with rounded clips. Drop
  shadow and crop mode outline follow the shape. Selection box, snapping, arrangements and the crop grid stay
  rectangular. A click on a cut-off corner goes to the element below.
- **Resize gesture:** the corners stretch during the drag and are correct after the release.

Snapping: a move or resize by hand snaps to the snap grid (`settings.snapGrid.enabled`, cell `sizeMm`), to the
helper lines and, with `settings.snapGrid.snapToObjects`, to other objects. Both switches are in the
"Snapping" menu of the toolbar, are independent of each other and are `false` by default (also for collages saved
without them). The toolbar button is highlighted if one of them is on; its icon shows the grid only. The snap
distance is 8 screen px; `Alt` / `Option` = no snap.

- **Object targets:** the edges of all other placed photos, texts and shapes and the 4 page edges; in
  a move also their centres and the page centre. Edges snap to edges only, and the centre of a moved element to
  edges and centres (per axis; it also snaps to helper lines). A resize does not snap to centres. For shapes and
  masks that are not rectangular, the edges and the centre of the frame (selection box) count.
- **Reach:** the real edge only, not an infinite line: two edges snap if their positions are within the snap
  distance and their lengths overlap or are at most the snap distance apart. The same applies to
  two centres, with the extents of the objects on the other axis as lengths. So elements side by side with a gap
  do not align. There is no guide line.
- **Rotated elements** (not a multiple of 90°): their 4 corners snap, as moved element and as target; no resize
  snap. Their centre is the centre of the bounding box, which is also its extent. Grid and
  helper lines use their bounding box.
- **Priority** (per axis): the nearest of helper line, object edge and object centre (a tie: in this order); the
  grid only if there is none of them.

Snapping and the photo border: `settings.helperLines.snapToPhoto` (default `false`, checkbox in the helper
lines menu) makes photos snap to helper lines with the edge of the visible photo inside the border instead of
the outer border edge (move, resize and drag of a line to a photo). `settings.snapGrid.objectsSnapToPhoto`
(default `false`, toggle below "Snap to objects" in the "Snapping" menu) does the same for object snapping, for the
moved or resized photo and for the target photos. The two settings are independent. The snap grid always uses the
outer border.

Frame ratio: the user can give the frame of one photo (popover of the selection toolbar) or of all placed
photos (settings panel, "Apply to all photos") a ratio: Original, a preset (1:1, 2:3, 3:4, 4:5, 16:9,
16:10) or Custom (width : height). `geometry/frame-ratio.ts` has the calculation and the detection of the
current ratio, `fields/frame-ratio-fields.ts` the shared form fields.

- **One-time action:** nothing is stored. The result is a normal frame (`widthMm`, `heightMm`, `crop`), so
  Re-arrange can overwrite it. One action is one undo step; a frame that has the ratio already stays.
- **Outer frame:** the ratio is that of the frame including the border, so the photo inside a border can
  have another ratio.
- **Geometry:** centre, rotation and area of the frame stay. The area grows only if the shorter side would
  be below the minimum of 1 mm. The photo gets a new cover crop around the current crop centre.
- **Orientation (presets except 1:1):** Auto, Landscape or Portrait. Auto and Original follow the photo as
  it looks in the frame (`turnedImageSize`: width and height exchanged at 90° or 270°).

Fills (solid colour or gradient): the colour border, the Polaroid card and the text letters have a
`FillSettings` (`core/models/collage.ts`): `fillType` (`color`/`gradient`), `color` and `gradient`
(`GradientSettings`: `kind` `linear`/`radial`, `from`, `to`, `angleDeg` as in CSS). The values that are not
in use are kept. Missing values = solid colour and the default gradient (linear, white to black, 180°), set
by `normalizeFill` (from `normalizeBorder` and `normalizeText`): no migration, no backend
change. The page background has the same `gradient`, but its own `type` (`color`/`gradient`/`image`; for the
photo of `image` see [Photo selection](#photo-selection-pick-and-swap-mode)).
The gradient of the page background, texts and shapes (not of borders) also has a position
(`PositionedGradientSettings`): `startPercent` and `endPercent` (along the gradient line or the radius, shared
by both kinds, start at most end) and `xPercent` and `yPercent` (radial, the centre in the area), all 0..100. Missing values = 0,
100, 50, 50, set by `normalizePositionedGradient`: no migration.
Text letters and shapes can also show a photo: their props have an `ElementFillSettings` (see Image fill); borders
cannot.

- **Drawing:** `geometry/gradient.ts` gives the gradient line or circle of a rect, `canvas/fill-attrs.ts`
  (`fillAttrs`) the Konva fill attributes; used by `PageBackgroundView`, `PhotoView` and `TextView`.
  `fill.ts` has the comparisons and `isFillTransparent` (looks only at the colours in use).
- **Position:** a gradient keeps the full gradient line of its angle or the full circle; only the colour stops move
  (`start`, From, `end`, To). *Why:* a canvas gradient whose start and end point are equal draws nothing, so
  a shorter line cannot give a hard edge (start = end); two stops at the same offset can. A radial gradient
  has its centre at `x` / `y` of the area and ends at the farthest corner (CSS `farthest-corner`). A gradient
  without a position (borders) is drawn with the default position.
- **Border area:** the full frame. A radial gradient starts (From) at the inner border edge, at the point
  nearest to the frame centre (`BorderFill.radialStartRadiusMm`), and ends (To) at the frame corners.
  *Why:* the photo hides the centre, so From would not be visible. The corner radius does not change this:
  on round borders the frame corners are cut off, so To is not visible.
- **Text area:** the visible lines, not the text box (`visibleTextRect` in `canvas/text-view.ts`):
  horizontally from the line widths of Konva, vertically from the highest to the lowest point of the drawn
  glyphs (`inkExtent`, measured with the canvas), calculated again after a web font has loaded (`relayout`). *Why:* a short text in
  a wide box would show only the middle of the gradient, and the line height has free space around the
  letters.
- **UI:** `FillSelect` (Colour / Linear gradient / Radial gradient, page background also Image) and
  `GradientFields` (From, To, angle for linear, optional opacity sliders) in `fields/`. An invalid angle
  blocks a border or text edit only while a linear gradient is in use. Texts also have Image.
  Page background, texts and shapes also show the position: a range slider with two thumbs (start and end),
  for radial also two sliders for the centre, and the button "Reset position". Borders do not.
- **Not covered:** text outline and photo corners (solid colour only).

Image fill (text letters or a shape as a mask; described here for texts, for shapes see Geometric shapes):
`ElementFillSettings` is a `FillSettings` whose `fillType` can also be
`image`, plus `imageFill` (`ImageFillSettings`: `photoId` (number or `null`), `zoom` 1..5, `xPercent` /
`yPercent` 0..100 of the free image space (50 = centre), `opacityPercent` 0..100,
`blurMm` 0..10). The values of all types are kept. Missing values = no photo, centred, zoom 1, opaque, no blur (`normalizeText`): no migration.

- **Image:** a photo of the collage (placed or only in the stash; using it does not change where it is): the original, without adjustments, rotation and
  mirror, as the page background.
- **Drawing:** `TextView` fills the `Konva.Text` with a pattern (`fillPriority: 'pattern'`). The image
  covers the visible text area (all lines together, as a gradient); `geometry/image-fill.ts` gives the
  visible part from zoom and position. Konva patterns have no opacity, so the image opacity is the node
  opacity of `text`: it changes the fill and its shadow. With an opacity below 100 % and an outline, the
  `ring` draws the outline (see Transparent text with an outline), which keeps its own opacity. The same
  code draws the editor, the export and the thumbnail; without photo blur there is no image copy.
- **Photo blur (`blurMm`):** the pattern is a blurred copy of the visible part (`blurredImage`, as for the
  page background), with a border of 2 px in the edge colours, so the outermost letters do not fade out.
  `TextView` keeps the last copy until the photo, visible part, text area or blur changes. The letter edges
  stay sharp. It is not the blur behind the letters (`backdropBlurMm`, see Backdrop blur); the text popover
  names the sliders "Photo blur" and "Blur behind the letters".
- **No image** (none selected, deleted, still loading): the letters show the solid `color`; `fillType`
  stays `image`.
- **Image cache:** one `ImageCache` (`canvas/image-cache.ts`) for photo views, page background and texts.
- **Photo selection:** on the canvas or in the stash (see [Photo selection](#photo-selection-pick-and-swap-mode)).
  A new photo resets zoom and position (opacity and photo blur stay).
- **Export:** uses the images that the canvas has loaded and loads the missing ones; a fill image that cannot load stops the export (`imageLoad` error).
- **Delete photo:** `imageFill.photoId` of the texts that use it becomes `null` (no undo step), as for the
  page background.

Colour transparency: these colours can be semi-transparent: the solid and the gradient colours of the
colour border, the Polaroid card and the text, and the text outline colour. They are stored as one string: `#rrggbb` (opaque,
also all old values) or `#rrggbbaa` (CSS Color 4 hex, lower case) below 100 % opacity. No separate field,
no migration, no backend change (the backend does not check colours); canvas and Konva accept
`#rrggbbaa`, so `PhotoView`, `TextView` and the export draw it unchanged. All other colours (corners,
page background incl. its gradient, overlay, tint, shadow) stay `#rrggbb` (`parseHexColor` of the tint accepts
only that).

- **UI:** `ColorField` (native `<input type="color">`) shows and edits only the RGB part and keeps the
  existing alpha part of the value. `OpacityField` (`fields/opacity-field.ts`, slider 0–100 %, step 1)
  is bound to the same `FormControl<string>`, is placed below the colour field (`BorderFields` for colour
  border and Polaroid card, `ElementFillFields` for the text and shape colour, `GradientFields` for From and To, `text-outline-section` for the
  outline colour, also in the toolbar popover) and writes RGB + new alpha. Both emit `previewed`
  (input) and `committed` (change). The native `alpha` attribute of the colour input is not used
  (Safari 18.4+ only, CSS `color()` output).
- **`fill.ts`:** pure helpers `colorRgb`, `colorOpacityPercent` (100 without alpha),
  `joinColorAlpha` (100 % → `#rrggbb`).
- **`fields/form-signals.ts`:** `controlValue(control)` gives a signal with the current value of the
  control for the templates of the shared fields (e.g. `ColorField`, `OpacityField`, `ShadowFields`). *Why:* Angular 22 components are OnPush
  by default, and `setValue` / `reset` of the owner form (undo, other photo, reset with `emitEvent:
  false`) do not mark these fields. The helper registers `FormControl.registerOnChange` (called for
  every model-to-view update, also without an event) and follows `valueChanges` (edits by the user through
  `[formControl]`, which `registerOnChange` does not report), independent of change detection of the owner.
- **Transparent text with an outline:** the single `Konva.Text` draws the outline with double width
  under the fill and the fill hides the inner half. With a transparent fill that half would show
  through. So when a colour of the text fill (or the opacity of its image) is below 100 % and the outline is on, `TextView`
  (`canvas/text-view.ts`) draws the outline in the `ring`, a `Konva.Group` with `isolated: true`:
  an outline text (stroke) and an eraser text (`destination-out`, same layout) in an own buffer;
  `text` draws only the fill on top. `isolated` redraws the buffer on every draw at the pixel ratio of
  the target canvas: sharp at every zoom and in the export, no `cache()` to rebuild, no big bitmaps.
  All other texts use the single `Konva.Text` as before.
- **Known limitations:**
  1. The photo shadow is drawn under the photo (see Drop shadow). It shows through a transparent colour
     border or Polaroid card, in its own colour and opacity, so the border looks darker. Avoid shadow +
     transparent border.
  2. The outline of a transparent text casts no shadow (a canvas shadow takes its strength from the
     drawn alpha, and Konva groups have no shadow). The text shadow comes from the fill and shows
     through the transparent letters.

Backdrop blur (frosted glass): a semi-transparent colour border, Polaroid card or text can blur what shows
through it. Field `backdropBlurMm` (number, mm, world unit; 0 = off): `ColorBorderSettings`,
`PolaroidBorderSettings` (per type, also in the collage `defaultBorder`) and `TextProps` (one value for the
letters and the outline). Missing = 0, so old data needs no migration and no backend change: collage
settings are normalized (`normalizeBorder`), per-photo borders by `normalizePhotoBorder` (`photo-border.ts`) and texts by
`normalizeText` (`text-props.ts`), both called in `EditorStore.load`. The blur is not applied when the colour is
opaque (all colours in use of the border/card fill, or of the text fill and the outline, 100 %) or the value is 0 (no cost then).

- **Concept (`canvas/backdrop-blur.ts`):** the editor, the export and the thumbnail draw all photos and
  texts on **one** Konva layer in z-order, so the layer canvas already holds everything below a node when
  it draws. A glass node reads these pixels (`BackdropBlur.capture`, from a custom `Shape` `sceneFunc`),
  blurs them and draws them back (`draw`, or `drawMasked` with a mask), then the transparent colour is
  drawn on top as before. Steps of `blurBackdrop`: copy the area (device px) into a small working canvas,
  scaled down so the radius is about 8 px (`FILTER_TARGET_RADIUS_PX`), blur it with the browser filter
  (`ctx.filter = 'blur()'`, sigma = radius / 2), draw back scaled up. No pixels are read back, so the blur stays
  on the GPU if the browser uses it. **Fallback** without `ctx.filter` (Safari, all WebKit): about 16 px
  (`TARGET_RADIUS_PX`) and the Konva stack blur in JavaScript (`konva/lib/filters/Blur`, radius 1..180, same as
  `blurred-image.ts`); slow with many blurred elements. Both look nearly the same. Device px come from the transform of the
  native context (zoom, pan, pixel ratio, export scale), so the same code works in the editor, the PNG/JPG
  export and the thumbnail. **Page clamp:** only pixels inside the page (rounded inwards) are read; the
  rest of the area repeats the edge pixels, so the blur does not fade at the page edge and the workspace
  does not leak in. **Live:** computed on every draw that can have new content (a photo moved below updates the glass).
  The editor uses the last blur again (`kept`) if no change below the glass touches its backdrop (`ViewLayer`, see
  [Drag, rotate and resize of an element](#drag-rotate-and-resize-of-an-element)). After a pan or zoom, it is moved and
  scaled to the new view, if all of its backdrop was visible when it was made and its resolution is sufficient. The export
  and the thumbnail never use a kept blur.
- **Glass shapes:** custom `Shape`s without size and with `listening: false`: `Container.getClientRect`
  skips them and they are not in the hit graph, so bounds, selection box, transformer, snapping, toolbar
  anchor and in-place edit are unchanged. No opacity/shadow, so Konva uses no buffer canvas; they draw
  directly on the layer canvas. The transformer is on top of the layer and is not part of any backdrop.
- **Border (`canvas/photo-view.ts`):** `backdropCapture` is the first child of the photo group, **before**
  the shadow caster (see Drop shadow), and reads the frame area; `backdropGlass`
  is the first child of `content` (frame clip), below the `border` rect, and draws the blurred backdrop
  into the frame. So the frosted border shows the blurred page, not the photo's own shadow. The glass fills
  the whole frame clip (not only the ring); the image covers the inner area. `BorderLayout.backdropBlurMm`
  (`border-geometry.ts`) is the blur of the border type in use, or 0 when the blur does not apply.
- **Text (`canvas/text-view.ts`):** the shape `glass` is the first child of the text group (before `text`
  and `ring`). It captures the text box + half outline stroke + 0.5 em on every side (`GLYPH_OVERHANG_EM`)
  and draws with `drawMasked`: the mask is a detached `Konva.Text` with the same layout as `text`
  (letters + the full outline stroke), drawn into a Konva `SceneCanvas` (pixel ratio 1, device px of the
  capture area) with the transform of the glass shape; the blurred backdrop is drawn into it with
  `source-in`. So the glass has exactly the shape of the letters and the outline. The text shadow is drawn
  after the glass.
- **UI:** `BackdropBlurField` (`fields/backdrop-blur-field.ts`, slider "Blur: N mm" in the display unit,
  0–10 mm, step 0.5, `BACKDROP_BLUR_LIMITS`) below the opacity slider; visible only while a colour in use
  is not opaque (text: text fill, incl. the image opacity, or an enabled outline colour). The blur does not depend
  on the opacity: it has full strength everywhere, also where a solid colour, a gradient or an image is fully
  transparent (0 %). The stored value stays while hidden. Live
  preview while sliding (`previewed`), commit on release (`committed`). Used by `BorderFields` and
  `text-edit-section`.
- **Limitations:**
  1. The glass fills the whole frame of a photo, not only the ring: a photo with transparent pixels (e.g.
     PNG with alpha) shows the blurred backdrop through them.
  2. The frosted ring hides the photo's own drop shadow inside the frame (the shadow is not in the
     backdrop); the part of the shadow outside the frame stays visible. With blur 0 the limitation of the
     colour transparency stays.
  3. Editor only: beside the page the glass shows the repeated page edge pixels (opaque), not the
     workspace. A frame at the edge of the visible canvas repeats the canvas edge pixels for the part out
     of view, so the blur near the view edge can differ slightly while panning.
  4. Glyph parts more than 0.5 em outside the Konva text box (line height 1, italic or script fonts) get
     no glass.
  5. Crop mode (editor only): the crop ghost image below the photo is part of the backdrop of a frosted
     border.
  6. Cost per frosted item and draw: one read of the area from the canvas (GPU → CPU) at reduced
     resolution and one stack blur; text also needs a mask canvas of the area in device px at full
     resolution (large for big texts in a high-DPI export). Not measured. Many frosted items slow the
     editor down.
  7. Not covered: blur behind photo corners, shapes, the page background overlay.

Geometric shapes: ovals, polygons, stars and hearts (`ShapeProps` in `core/models/shape.ts`), built like texts: UUID from the
frontend, saved as a full list with the layout, completed on load by `normalizeShape` (`shape-props.ts`). The type
(`form.kind`) is fixed; polygons have `corners` (3-24), stars `spikes` (3-50) and `depthPercent` (5-95, inner radius in %
of the outer radius). Border and shadow are own values of each shape; there are no collage defaults.

- **Contour:** `geometry/shape-contour.ts` (`traceContour`) gives one outline for fill, border, shadow, glass and click
  area. The regular form (polygon: flat bottom edge; star: first spike up) is stretched to the box, so 4 corners give
  the exact rectangle. The heart has a fixed form of Bézier curves (regular ratio 1.1). The corner radius (polygons and
  stars only) applies to all corners after the stretch and is limited per corner.
- **Drawing:** `canvas/shape-view.ts`, for editor, export and thumbnail. The border is the inner half of a stroke of
  double width, in an isolated buffer: the fill is cut out below it, so it does not show through a transparent border.
  `canvas/contour-shadow.ts` draws the shadow (same technique as `rect-shadow.ts`; miter limit 10 for the spread).
  `canvas/image-pattern.ts` has the photo fill of texts and shapes. The bounds of the group are the box
  (`canvas/frame-group.ts`, also used by photos).
- **Resize (photos and shapes):** `canvas/frame-transformer.ts` is the base of the photo and shape handles, with the maths
  in `geometry/resize-box.ts`. A corner handle follows the pointer (both sides), an edge handle changes one side. Keys on
  all resize handles: Shift = keep the ratio from before the drag; Cmd (Apple) / Ctrl (others) = regular form (photo:
  square frame; shape: `regularRatio`, not always a square box), wins over Shift; Alt = around the centre, no snapping.
  Cmd / Ctrl is also the pan key: `StageNavigator` does not pan if the press is on a resize handle (`ignoresPanKey`). A
  photo keeps its crop while the ratio is the same; else the crop is computed again as "cover". A change of corners, spikes or depth keeps a regular shape regular (width
  stays); all other boxes stay (`withShapeForm`).
- **Blur:** one `backdropBlurMm` for fill and border; its slider is in the edit and in the border popover.
- **Limitations:** the shadow shows through a transparent shape. A re-arrangement renumbers only the photos, so with
  more photos than before a shape can be behind some of them.

Photo adjustments: each photo's props can have `adjust` (`brightness`, `contrast` -100..100,
`tintColor`, `tintStrength` 0..100 %); missing or `null` = none, there is no collage default. They are
non-destructive: `PhotoView` draws an adjusted copy of the source (`canvas/adjusted-image.ts`, own pixel
pass, same size as the source, so crop and export work unchanged). There is one copy per loaded image
(`adjustedSource`), shared by editor, thumbnail and export. `ctx.filter` and Konva filters are not
used (Safari has `ctx.filter` only behind a flag; Konva filters need `cache()` per zoom and DPI). The page
background image always shows the original photo.

Photo rotation and mirror in the frame: each photo's props can have `imageRotationDeg` (clockwise,
(-180, 180], missing = 0) and `mirrored` (missing = false), read with `imageOrientation`. The frame does
not change. Old data needs no migration and no backend change.

- **Fill rule:** the frame is always inside the turned image (no empty corners). Cover = the largest crop
  that obeys this rule at the current angle. The zoom value (1..5) is relative to this cover crop, so it
  stays the same while the photo turns.
- **Mirror:** `mirrored` mirrors the photo left-right along its own axes, before the rotation. A vertical
  mirror is this flag plus 180°. The mirror buttons work along the frame axes, as the user sees the photo,
  so they also negate the angle (horizontal: `t → -t`, vertical: `t → 180° - t`; `t` = angle).
- **Drawing:** `PhotoView` draws photos without rotation and mirror with the Konva `crop`. For all other
  photos it draws the whole image, turned around the crop centre, and clips it. The bounds of the photo
  group stay the frame.
- **Crop mode:** the panel below the frame has the zoom slider, a rotation slider (±45° from the current
  quarter turn) with a degree field, and buttons for 90° turns, horizontal and vertical mirror and reset
  (angle 0°, no mirror; the zoom stays). A pointer drag of the rotation slider snaps to 0° within ±0.5°;
  `Alt` / `Option` = no snap. A helper grid parallel to the frame edges is always visible in crop mode. It
  is not in the export or the thumbnail.
- **Other actions:** frame resize, swap and re-arrange keep rotation and mirror and calculate the crop with
  the angle. Re-arrange gives a turned photo a centred cover crop, and the arrangement uses its turned
  size (nearest quarter turn 90° or 270°: width and height exchanged, `turnedImageSize`).
- **Page background:** shows the original photo, without rotation and mirror.

## API

The desktop mode does not register the login, logout, passkey, password, admin and Google Photos routes
(list: [Security](#security)). The `/api/desktop/...` routes exist only in the desktop mode.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Health check (public) |
| POST | `/api/auth/login` | Login, sets the session cookie (public) |
| POST | `/api/auth/logout` | Logout |
| GET | `/api/auth/me` | Session user (`id`, `username`, `isAdmin`, `createdAt`, `avatarVersion` = unix ms of the last avatar change or `null`, `language` = `"en"` \| `"de"` \| `null` (browser default), `passwordLoginDisabled` = `true` in the passkey-only mode, `appMode` = `"server"` \| `"desktop"`); the login response has the same shape |
| POST | `/api/auth/passkey/begin` | Start a passkey login (public, body `{}`) → `{ceremonyId, options}` (request options, no `allowCredentials`); too many open ceremonies → 429 |
| POST | `/api/auth/passkey/finish` | Finish a passkey login (public; `ceremonyId`, `username` optional, `credential` = `PublicKeyCredential.toJSON()`) → user DTO + session cookie; failure → 401 `auth.passkeyFailed`, blocked → 429 `auth.loginBlocked` |
| GET | `/api/profile/storage` | Own storage usage `{usedBytes, limitBytes}` (`limitBytes` = effective limit, 0 = unlimited) |
| PUT | `/api/profile/language` | Set the own UI language (`{"language": "en" \| "de" \| null}`, field required; other value → 400) → user DTO |
| PUT | `/api/profile/password` | Change the own password (`currentPassword`, `newPassword`) → 204; passkey-only user → 409 `auth.passwordLoginDisabled` |
| GET | `/api/profile/passkeys` | Own passkeys, oldest first `[{id, name, createdAt, lastUsedAt}]` (`lastUsedAt` `null` if never used) |
| POST | `/api/profile/passkeys/begin` | Start a passkey registration (`{name}`) → `{ceremonyId, options}` (creation options); invalid name → 400 `passkey.nameInvalid` |
| POST | `/api/profile/passkeys/finish` | Finish the registration (`ceremonyId`, `credential` = `PublicKeyCredential.toJSON()`) → 201 passkey DTO; 400 `passkey.ceremonyExpired` / `passkey.registrationFailed`, 409 `passkey.duplicate` |
| DELETE | `/api/profile/passkeys/{id}` | Delete an own passkey → 204; unknown or foreign → 404; last passkey in the passkey-only mode → 409 `passkey.lastPasskey` |
| PUT | `/api/profile/passkey-only` | Passkey-only mode on (`{enabled: true, currentPassword}`; 0 passkeys → 409 `passkey.noPasskey`, wrong password → 400 `auth.wrongCurrentPassword`) or off (`{enabled: false, newPassword}`; already off → 409 `auth.passwordLoginEnabled`) → user DTO; missing `enabled` → 400 |
| PUT, DELETE | `/api/profile/avatar` | Set the avatar (raw image body, max 10 MiB, max 60 MP), remove it → user DTO |
| GET | `/api/profile/avatar?v=<avatarVersion>` | Own avatar JPEG (immutable cache), 404 if not set |
| GET, POST | `/api/admin/users` | Admin: list users (`isActive`, `collageCount`, `photoCount`, `usedStorageBytes`, `maxStorageBytes` (own limit or `null`), `effectiveMaxStorageBytes` added to the user DTO, which has `language`), create (`username`, `password`, `isAdmin`, optional `maxStorageBytes`: missing or `null` = server default, optional `language`: missing or `null` = browser default) → 201 |
| PATCH, DELETE | `/api/admin/users/{id}` | Admin: update (`isAdmin`, `isActive`, `maxStorageBytes` required (number ≥ 0 or `null` = server default), `language` required (`"en"`, `"de"` or `null` = browser default), `newPassword` optional; also ends the passkey-only mode), delete with all data → 204; rule violations → 409 |
| GET | `/api/admin/users/{id}/avatar?v=<avatarVersion>` | Admin: avatar JPEG of any user |
| GET, PUT | `/api/admin/settings` | Admin: system settings (`maxUserStorageBytes`) |
| GET, POST | `/api/collages` | List, create; a list entry (also the create, rename and duplicate result) has `id`, `name`, `photoCount`, `sizeBytes` (photo files + collage data, see [Storage quota](#storage-quota)), no `settings`; create with a full storage → 409; `updatedAt`, `thumbnailUpdatedAt` (ISO time or `null`) |
| GET, PATCH, DELETE | `/api/collages/{id}` | Load full collage (also `updatedAt` and `thumbnailUpdatedAt`, for the stale check of the thumbnail), rename, delete (rows + photo dir + thumbnail file) |
| PUT | `/api/collages/{id}/thumbnail` | Set the thumbnail (raw image body `image/jpeg\|png\|webp`, max. 1 MB; re-encoded to JPEG ≤ 512 px) → 204; sets `thumbnailUpdatedAt`, not `updatedAt`; foreign or unknown collage → 404; > 1 MB → 413 |
| GET | `/api/collages/{id}/thumbnail?v=<unix ms of thumbnailUpdatedAt>` | Thumbnail JPEG (`Cache-Control: private, max-age=31536000, immutable`); foreign collage or no thumbnail → 404 |
| POST | `/api/collages/{id}/duplicate` | Copy the collage (settings, text and shape props with remapped photo ids, photo rows + files, texts and shapes with new ids) in one transaction, then the thumbnail file + `thumbnailUpdatedAt`; skips photos with a missing file (`skippedPhotos`); over the storage limit → 409 |
| GET | `/api/collages/{id}/package` | [Collage package](#collage-package) as attachment (`application/octet-stream`, `Cache-Control: no-store`); `HEAD` = check only; foreign or unknown collage → 404 |
| POST | `/api/collage-imports` | Start the upload of a [collage package](#collage-package): `{size}` → 201 `{id, chunkSize, chunkCount}`; size < 1 → 400, > 2 GiB → 413, larger than the free storage + 5 MiB or 2 open uploads → 409 |
| PUT | `/api/collage-imports/{id}/chunks/{number}` | One chunk (raw body, `application/octet-stream`, `number` from 0, any order, repeatable) → 204; wrong number or length → 400, too slow → 408, unknown, foreign or expired upload → 404 |
| POST | `/api/collage-imports/{id}/finish` | New collage from the uploaded package → 201 list entry + `warnings` (never `null`); waits while 3 other imports run; chunks missing → 409 (upload stays open); else the upload ends: invalid or too large package → 400, over the storage limit → 409 |
| DELETE | `/api/collage-imports/{id}` | Cancel the upload → 204, also if it does not exist |
| PUT | `/api/collages/{id}/layout` | Save settings + photo props + texts + shapes in one transaction; missing `shapes` = the stored shapes stay (old client) |
| POST | `/api/collages/{id}/import` | Import connector assets (Immich, Synology or Google Photos; `connectorId`, `assetIds`, `size` = `"preview"` (default) or `"original"`) → `photos`, `skipped`, `previewFallbacks` (original requests that were answered with the preview); over the storage limit → 409 (photos imported before stay) |
| POST | `/api/collages/{id}/uploads` | Upload one local image (raw body); duplicates are allowed (`skipped` is always 0); over the storage limit → 409 |
| GET | `/api/collages/{id}/photos/{photoId}/file` | Image bytes (immutable cache) |
| GET | `/api/collages/{id}/photos/{photoId}/thumb` | Small JPEG of the photo, long edge ≤ 320 px, created at the first request (immutable cache); unknown or foreign photo → 404 |
| POST | `/api/collages/{id}/photos/{photoId}/copy` | Copy the photo in its collage (body `{}`, JSON): new row (`connector_id` NULL, `props` `{}`) and file → 201 with the photo; unknown or foreign collage/photo → 404; over the storage limit → 409 |
| DELETE | `/api/collages/{id}/photos/{photoId}` | Delete photo row, file and thumb |
| GET, POST | `/api/connectors` | List, create |
| PUT, DELETE | `/api/connectors/{id}` | Update, delete |
| POST | `/api/connectors/{id}/test` | Test the connection → `{ok, serverVersion?, error?, errorKey?, params?}` (`error` English, `errorKey`/`params` as in the error body) |
| GET | `/api/connectors/{id}/immich/albums` | Immich albums |
| GET | `/api/connectors/{id}/immich/albums/{albumId}/assets?page=N` | Album assets (images, paged); items `{id, fileName, width, height, mimeType}` (`mimeType` = Immich original MIME type) |
| GET | `/api/connectors/{id}/immich/assets/{assetId}/thumbnail` | Proxied thumbnail |
| GET | `/api/connectors/{id}/synology/albums` | Synology albums (Personal Space, all, sorted by name) `[{id, name, assetCount, thumbnailAssetId: null}]` |
| GET | `/api/connectors/{id}/synology/albums/{albumId}/assets?page=N` | Album photos (paged); items `{id, fileName, width, height, mimeType, thumbnailKey}` (`mimeType` from the file extension, can be `""`), `nextPage` |
| GET | `/api/connectors/{id}/synology/shared-albums` | Albums shared with the account (all, sorted by name; same shape as `albums`, no passphrase) |
| GET | `/api/connectors/{id}/synology/shared-albums/{albumId}/assets?page=N` | Shared album photos (paged, same shape as album photos; `id` = `s:<albumId>:<itemId>`); unknown album → 404 |
| GET | `/api/connectors/{id}/synology/folders/{folderId}` | Folder (`folderId` = `root` or an id) with direct subfolders `{id, name, path, parentId, folders: [{id, name, path}]}` |
| GET | `/api/connectors/{id}/synology/folders/{folderId}/assets?page=N` | Direct photos of the folder (paged, same shape as album photos) |
| GET | `/api/connectors/{id}/synology/shared-space` | Shared Space access of the account `{available}` (NAS error 801 → `false`) |
| GET | `/api/connectors/{id}/synology/shared-space/folders/{folderId}` | Shared Space folder (same shape as `folders/{folderId}`) |
| GET | `/api/connectors/{id}/synology/shared-space/folders/{folderId}/assets?page=N` | Direct photos of the Shared Space folder (paged, same shape as album photos; `id` = `t:<itemId>`) |
| GET | `/api/connectors/{id}/synology/assets/{assetId}/thumbnail?key=<thumbnailKey>` | Proxied thumbnail (`m`); `assetId` = `<itemId>`, `s:<albumId>:<itemId>` or `t:<itemId>` (URL-encoded) |
| POST | `/api/connectors/{id}/googlephotos/picks` | Start a pick → 201 `{pickId, openUrl}` (`openUrl` = Google sign-in URL, or `<pickerUri>/autoclose` with a cached token); more than 20 open picks → 429 |
| GET | `/api/connectors/{id}/googlephotos/picks/{pickId}` | Pick state; polls Google while `picking` → `{status: "signin"\|"picking"\|"done"\|"error", pollIntervalMs, error?, errorKey?, params?, items: [{id, fileName, width, height, mimeType}], skippedVideos}` (`items` empty unless `done`; `mimeType` = original MIME type); unknown, expired or foreign pick → 404 |
| DELETE | `/api/connectors/{id}/googlephotos/picks/{pickId}` | Remove the pick and its Google picker session → 204 |
| GET | `/api/connectors/{id}/googlephotos/picks/{pickId}/items/{itemId}/thumbnail` | Proxied thumbnail (`=w400-h400`) |
| GET | `/api/googlephotos/oauth/callback?code&state[&error]` | OAuth redirect target (popup, needs the session): 302 to `<pickerUri>/autoclose`, or HTML failure page (400) |
| POST | `/api/desktop/save-file?name=<file.png\|file.jpg>` | Desktop mode only. Raw image body (`image/png` / `image/jpeg`, must match the extension, max. 512 MiB); native save dialog, then atomic write → `{saved: true}`, cancel → `{saved: false}`; bad name → 400, other image type → 415, too large → 413 |
| POST | `/api/desktop/collages/{id}/save-package` | Desktop mode only. `{name}` (`*.collageomat`); native save dialog, then atomic write of the [package](#collage-package) → `{saved}`; bad name → 400, foreign or unknown collage → 404 |
| POST | `/api/desktop/open-url` | Desktop mode only. `{url}` (absolute `http` / `https`) → opens the system browser, 204; other URL → 400 |

Unknown `/api/...` paths always return a JSON 404 (`notFound`), never the SPA. All errors use the body
`{errorKey, msg, params}` (see [Error responses](#error-responses)).

## Domain terms

- **Collage / Page:** one page (size in mm, DPI for export) with photos, texts and shapes, owned by one user.
- **Frame:** the rectangle of a photo on the page. **Crop:** the visible part of the source image, along
  the frame axes (turned against the image if the photo is rotated in the frame).
- **Cover:** crop with the frame aspect, as large as possible at the current image rotation (frame filled,
  image cut).
- **Placed / canvas:** a placed photo has a frame on the canvas, the editor workspace with the page and the
  area beside it (not in the export).
- **Photo stash:** the side panel view of all photos of a collage, placed or not.
- **Arrangement / mode:** algorithm that sets the frames of the arranged photos at once (`grid`, `center`, `heap` = random heap,
  `masonry` = justified rows or columns, `blocks` = slicing tree on the full page, optionally with only the first
  n photos; free placement).
- **Center layout:** how the `center` mode fills the areas around the centre photo (`center.layout`):
  `blocks` = slicing tree per area (nested horizontal and vertical cuts that follow the image aspects),
  `masonry` = justified lines with an automatic line count, `grid` = fixed line count per area. `blocks` and
  `masonry` can swap photos between the areas. Collages saved without `center.layout` use `grid`.
- **Connector:** a configured external photo source of a user (`immich`, `synology` or `googlephotos`).
- **Personal Space (Synology):** the own photos (folder tree) and own albums of the account in Synology
  Photos.
- **Shared Space / Team Space (Synology):** a folder tree of Synology Photos that the NAS admin shares
  with several users (`SYNO.FotoTeam.*`). Read access is a permission of the account (no passphrase).
- **Shared with me album (Synology):** an album of another NAS user that is shared with the connector
  account. Read with its **passphrase** (share token), which never leaves the server.
- **Picker session (Google):** a Google `PickingSession` (`id`, `pickerUri`): one selection round in
  Google's picker page.
- **Pick (Google):** the in-memory record of one picker session (`pickId`, user, connector, Google session
  id, status, picked photos). One import dialog can have several picks ("Pick more photos").
- **Media item / baseUrl (Google):** a picked Google photo (`PickedMediaItem`); its `id` is the asset id
  (`photos.source_asset_id`). `baseUrl` is its short-lived (60 min) download URL; it needs the access token
  and a size suffix (`=w…-h…`, `=d`).
- **Passkey:** a WebAuthn credential (discoverable) of a user, kept by the authenticator (device,
  password manager or phone). Sign-in with fingerprint, face or device PIN instead of the password.
- **RP (relying party) / RP ID:** the RP is this server; the RP ID is the domain (host name) that the
  passkeys are bound to (from `COLLAGEOMAT_PUBLIC_URL` or `COLLAGEOMAT_WEBAUTHN_RP_ID`).
- **Ceremony (WebAuthn):** one begin/finish pair (registration or login), identified by a `ceremonyId`.
- **User handle:** `WebAuthnID()` of the user, stored in the passkey: the user ID as 8-byte big-endian.
- **Passkey-only:** `users.password_login_disabled = true`: the user can sign in only with a passkey.
- **Layout:** collage settings + all photo props + all texts + all shapes, saved together.
- **Shape:** an oval, polygon, star or heart on the canvas. **Regular:** all its sides are equal (circle, square, ...);
  a heart has its normal ratio.
- **Drop shadow (photo):** drawn by `shadowCaster` under the clipped photo content (`canvas/photo-view.ts`).
  It is a custom Konva `Shape` without size that draws the frame shape (with its corner radius), enlarged by
  `spreadMm` on each side, fully outside the canvas, so only its shadow is visible (never the shape itself).
  The spread also enlarges the corner radius (uniform outer border); with radius 0 the corners stay sharp. Offset is not rotated
  with the photo (same light direction for all); the spread rotates with the photo.

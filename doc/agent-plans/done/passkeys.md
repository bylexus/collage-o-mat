# Passkey (WebAuthn) login

**Ticket/Source:** none (idea of the developer, 2026-11-29)
**Branch:** none (work on `main`, decision of the developer)
**Status:** done

## Goal

A user can log in with a passkey (WebAuthn) instead of the password. The user adds and deletes passkeys
in the profile. The login page becomes a 2-step login: 1. username, 2. password or passkey. Additionally,
a "Sign in with passkey" button on step 1 logs in without a username (discoverable credential). A user
with at least one passkey can switch the account to "passkey only" (password login disabled).

Developer's original wording: "support for (webauthn) passkeys instead of a password - set up passkey in
profile, ask for passkey instead of password on login (2-step login: 1. username, 2. password / passkey)"

## Scope

**In scope:**
- WebAuthn registration of passkeys in the profile (list, add with name, delete).
- Passkey login: 2-step login page (username → password or passkey) and a usernameless passkey button.
- Opt-in "passkey only" mode per user, with recovery by CLI `user passwd` and admin "new password".
- New env var `COLLAGEOMAT_PUBLIC_URL` (RP ID + origin), with a dev default.
- en + de UI texts, docs update.

**Out of scope:**
- Conditional UI / passkey autofill in the username field (`mediation: 'conditional'`).
- Rename of passkeys.
- Admin UI for passkeys (no count column, no "delete all passkeys" button).
- New CLI command for passkeys.
- Attestation checks / AAGUID allowlist / FIDO metadata service.
- Challenge store shared between several server instances (one instance only, like `LoginLimiter`).
- Automated tests.

## Rough Architecture / Concept

- Library `github.com/go-webauthn/webauthn` (v0.18.x, pure Go, no CGO; approved by the developer) does all
  WebAuthn parsing and verification. We never implement CBOR/COSE/signature checks ourselves.
- New domain package `backend/internal/passkey` with store / service / handler (the newer pattern, like
  `quota` or `admin`). It depends on `auth` (one direction only): `RequireAuth` (via the router
  middleware), the shared `*auth.LoginLimiter`, `auth.User`, and a new exported session start function
  on `*auth.Handler`.
- The session start part of `auth.Handler.login` (housekeeping, create session, touch activity, limiter
  reset, user DTO response) is moved into one exported method, used by the password login and the
  passkey login (DRY).
- WebAuthn ceremony state (`webauthn.SessionData`) lives in an in-memory store: one-time use, TTL
  5 minutes, keyed by a random ceremony ID that the server returns with the options and the client sends
  back in the finish request. No cookie, no DB table.
- RP ID / origins come from `COLLAGEOMAT_PUBLIC_URL`; without it, a dev default for `localhost` applies.
- Frontend: the login page gets a 2-step form; the profile page gets a "Passkeys" card. The browser API
  calls (`navigator.credentials.create/get`) use the JSON helpers of the browser
  (`PublicKeyCredential.parseCreationOptionsFromJSON`, `parseRequestOptionsFromJSON`,
  `credential.toJSON()`), so no frontend library is needed.

**Why:** a vetted library for the security-critical crypto; the in-memory store matches the existing
single-instance design (`LoginLimiter`, Google Photos token cache); a separate package keeps the older
`auth` package small, while reusing its session and limiter code.

## Context for a new agent

- **Sources read:**
  - `AGENTS.md`: Go 1.27 stdlib `net/http`, GORM + pure-Go SQLite (no CGO), Angular 22 standalone +
    signals + Angular Material. No automated tests; verify with `go build ./... && go vet ./...` (in
    `backend/`) and `npx ng build` (in `frontend/`), then give manual test steps. UI texts English, marked
    for i18n (`i18n="@@<feature>.<key>"`, `$localize`), German translation in
    `frontend/src/locale/messages.de.json`. Do not commit unless asked.
  - `doc/architecture.md`: package table (section "Domain packages"), security section, data model,
    API table, frontend file table. Must be updated in step 5.
  - go-webauthn docs (https://pkg.go.dev/github.com/go-webauthn/webauthn/webauthn, v0.18.2,
    2026-09-19): `webauthn.New(&webauthn.Config{RPID, RPDisplayName, RPOrigins})`.
    `BeginRegistration(user, opts...) (*protocol.CredentialCreation, *SessionData, error)`,
    `CreateCredential(user, session, parsed)` after `protocol.ParseCredentialCreationResponseBytes(b)`.
    `BeginDiscoverableLogin(opts...)`, `ValidatePasskeyLogin(handler, session, parsed)` /
    `ValidateDiscoverableLogin` after `protocol.ParseCredentialRequestResponseBytes(b)`. The `User`
    interface: `WebAuthnID() []byte`, `WebAuthnName()`, `WebAuthnDisplayName()`,
    `WebAuthnCredentials() []webauthn.Credential`. SessionData must be stored server side, not
    modifiable by the client, and passed back unchanged. Check the exact signatures in the installed
    version (`go doc github.com/go-webauthn/webauthn/webauthn`) before use.
- **Key files and directories:**
  - `backend/internal/auth/handler.go` — `login` (password login), `NewUserResponse` (user DTO),
    `keyInvalidLogin` / `msgInvalidLogin`, `blockedLoginError` (429).
  - `backend/internal/auth/session.go` — `createSession`, cookie handling.
  - `backend/internal/auth/loginlimit.go` — `LoginLimiter` (3 failures / 15 min per key → 15 min block),
    `LoginKey(username, ip)`, `ClientIP(r)`.
  - `backend/internal/auth/models.go` — `User`, `Session`.
  - `backend/internal/auth/password.go`, `passwordchange.go` — bcrypt helpers, `PasswordChanger`.
  - `backend/internal/auth/users.go` — user helpers for the CLI (`NormalizeUsername`, set password).
  - `backend/internal/config/config.go` — `Config`, `FromEnv`.
  - `backend/cmd/collageomat/main.go` — composition root, `models()` list for AutoMigrate (line ~173),
    module registration.
  - `backend/cmd/collageomat/user.go` — CLI `user add`, `user passwd`.
  - `backend/internal/admin/handler.go`, `service.go`, `store.go` — admin user update with
    `newPassword`.
  - `backend/internal/profile/handler.go` — profile routes (`/api/profile/...`).
  - `frontend/src/app/features/login/login.page.{ts,html,scss}` — one-step login form today.
  - `frontend/src/app/features/profile/profile.page.{ts,html,scss}` — profile cards (info, avatar,
    language, change password).
  - `frontend/src/app/core/auth.service.ts`, `core/api/auth.api.ts`, `core/models/user.ts` — login and
    user DTO.
  - `frontend/src/app/shared/` — confirm dialog, notifications, `errorMessage` helper.
  - `frontend/src/locale/messages.de.json` — German texts.
- **Existing patterns to follow:** store/service/handler split in `backend/internal/quota` and
  `backend/internal/admin`; errors with `apperr` keys and `httpapi.WriteServiceError`; module
  registration via `RegisterRoutes(mux, requireAuth)`; frontend API services only in `core/api/`.
- **Commands:**
  - Host: `make dev-up && make dev-shell`
  - Container: `make install`, `make backend-run` (Go on :8080), `make frontend-serve` (ng serve on
    :4200, proxies `/api` to :8080)
  - Verify: `cd backend && go build ./... && go vet ./...`; `cd frontend && npx ng build`
  - Add dependency: `cd backend && go get github.com/go-webauthn/webauthn@latest && go mod tidy`
- **Environment / prerequisites:** dev: open `http://localhost:4200` (WebAuthn is allowed on
  `localhost` without HTTPS). A browser with a passkey provider (Chrome, Safari, Firefox; or Chrome
  DevTools → WebAuthn virtual authenticator). A test user (`collageomat user add --username x`).
- **Domain terms:** RP (relying party) = this server; RP ID = domain the passkeys are bound to;
  ceremony = one begin/finish pair (registration or login); discoverable credential (resident key) =
  passkey that the authenticator can offer without a username; user handle = `WebAuthnID()` of the
  user, stored in the passkey; "passkey only" = `users.password_login_disabled = true`.
- **External references:**
  - https://github.com/go-webauthn/webauthn (README: supports Go 1.25–1.27)
  - https://pkg.go.dev/github.com/go-webauthn/webauthn/webauthn (v0.18.2)
  - https://pkg.go.dev/github.com/go-webauthn/webauthn/protocol (byte parsers)

## Decision log

- **Library:** `github.com/go-webauthn/webauthn` — *Rationale:* developer approved / recommended a new
  Go library; own CBOR/COSE/signature code is much work and a security risk. Rejected: own minimal
  implementation.
- **RP ID / origin:** env var `COLLAGEOMAT_PUBLIC_URL` (e.g. `https://collage.example.com`); RP ID =
  hostname, origin = scheme + host (+ port). Unset → dev default: RP ID `localhost`, origins
  `http://localhost:4200` and `http://localhost:8080`, and a startup warning in the log. Invalid URL →
  startup error. RP display name: `Collage-o-mat`. — *Rationale:* explicit and safe behind a reverse
  proxy; the dev default makes passkeys work in dev without config. Rejected: derive from the request
  `Host` (trusts proxy headers, host change breaks all passkeys); no default (more dev setup).
- **Login flows:** 2-step login with username + a usernameless "Sign in with passkey" button on
  step 1. Registration creates discoverable credentials. — *Rationale:* one-click login, and no
  server-side lookup by username is needed. Rejected: 2-step only; conditional UI (extra complexity,
  out of scope).
- **Enumeration safety:** step 1 (username) has no server call; it only switches the form. Step 2 always
  shows the password field and a "Use passkey" button. "Use passkey" runs the same discoverable ceremony
  as the usernameless button (no `allowCredentials`) and sends the typed username in the finish request;
  the server answers 401 if the passkey owner is not that user. — *Rationale:* nothing leaks, no fake
  data, one backend flow. Accepted minus: the browser lists all passkeys of the site. Rejected: server
  step 1 with fake credential IDs (more code, timing issues); server step 1 with real methods (leaks).
- **Passkey only:** supported, opt-in per user (`users.password_login_disabled`, bool, not null,
  default false). Rules:
  - Enable: needs ≥ 1 passkey and the current password (re-authentication; wrong password counts in the
    `LoginLimiter` like the password change).
  - Disable: the user sets a new password (new password + repeat in a dialog).
  - While on: the "change password" card in the profile is hidden; deleting the last passkey → 409.
  - Password login of a passkey-only user → the same 401 `auth.invalidLogin` as a wrong password, bcrypt
    still runs (same timing), counts in the limiter.
  - Recovery: CLI `collageomat user passwd --username x` and the admin "new password" (PATCH
    `/api/admin/users/{id}` with `newPassword`) also set `password_login_disabled = false`.
  - *Rationale:* developer wants passkey-only. Onboarding of a new device works with synced passkeys or
    the browser's cross-device flow (QR code + phone, hybrid transport), then "add passkey" on the new
    device. Rejected: password always stays; enable without password re-check.
- **Passkey management:** profile only: list (name, created at, last used at), add (name dialog first,
  default `Passkey <date>`, max 64 chars, trimmed, not empty), delete (confirm dialog). No re-auth for add
  / delete (the session is enough). No rename, no admin UI, no new CLI command. User delete removes the
  passkeys (FK cascade). — *Rationale:* developer chose the simpler variant.
- **WebAuthn parameters:** registration: `residentKey: required`, `userVerification: required`,
  `attestation: none`, `excludeCredentials` = the user's passkeys. Login: `userVerification: required`.
  Sign counter is stored; a decrease is only logged (synced passkeys report 0), not rejected. —
  *Rationale:* developer agreed to the proposal.
- **Challenge storage:** in memory, one-time (removed on the first finish, also on failure), TTL 5 min,
  keyed by a random ceremony ID (32 bytes, base64url). Registration ceremonies are also bound to the user
  ID of the session (finish by another user → 400). — *Rationale:* single instance, like
  `LoginLimiter`; no cookie, no table.
- **Rate limit:** the same `LoginLimiter` instance as the password login. Key: `LoginKey(username,
  ClientIP(r))` when a username was typed, `LoginKey("", ClientIP(r))` for usernameless. Blocked → 429
  `auth.loginBlocked` as today (checked in finish before validation). Failures: invalid/unknown
  credential, wrong owner, inactive user, expired/unknown ceremony. — *Rationale:* developer agreed.
- **Login errors:** all failures → 401 `auth.passkeyFailed` ("passkey sign-in failed") — one message for
  unknown passkey, inactive user, wrong owner, invalid signature. Success: same session cookie and user
  DTO as the password login.
- **User handle:** `WebAuthnID()` = user ID as 8-byte big-endian. The discoverable handler loads the
  credential by its credential ID and checks that the user handle matches the owner. — *Rationale:*
  simple, no new column; a reused SQLite ID cannot match a deleted user's passkey because the lookup is
  by credential ID.
- **User DTO:** `UserResponse` gets `passwordLoginDisabled` (bool). The passkey count comes from
  `GET /api/profile/passkeys`. — *Rationale:* the profile needs the flag to hide the password card.
- **Package:** new `backend/internal/passkey`; `auth` gets an exported session start method used by both
  logins. — *Rationale:* separation of concerns, `auth` is older code without a store/service split.
- **Dev server host (follow-up 2026-11-29):** `make frontend-serve` runs `ng serve --host ::` (was
  `--host 0.0.0.0`), so `http://localhost:4200` also works when `localhost` resolves to `::1` on the Mac.
  Verified: binding `::` in the dev container accepts IPv4 too. Rejected: `127.0.0.1` as an allowed origin —
  WebAuthn does not accept an IP address as RP ID; the browser throws `SecurityError` before any server
  call (https://bugzilla.mozilla.org/show_bug.cgi?id=1616675,
  https://lists.w3.org/Archives/Public/public-webauthn/2020Jan/0033.html).
- **Branch:** work on `main`, no feature branch (developer).
- **Workflow:** developer allowed implementing all steps in sub-agents without review stops; plan stays
  `in progress` until the developer has tested and approved.

## Testing strategy

No automated tests (project rule in `AGENTS.md`). Each step: `cd backend && go build ./... && go vet
./...` and `cd frontend && npx ng build`. The developer tests manually in the browser at the end (steps
below have the acceptance criteria).

## Steps

### Step 1 — Backend foundation
- **Status:** done (reviewed 2026-11-29)
- **What:**
  - `go get github.com/go-webauthn/webauthn` (latest v0.18.x), `go mod tidy`.
  - `internal/config`: `PublicURL` from `COLLAGEOMAT_PUBLIC_URL`; validated (absolute http/https URL, no
    path other than `/`, no query/user info); helper that returns RP ID and origins (dev default when
    empty).
  - `internal/passkey`: model `Passkey` (table `passkeys`: `id`, `user_id` not null index FK → users
    `OnDelete:CASCADE`, `credential_id` (base64url string, unique), `credential` (JSON of
    `webauthn.Credential`, via `jsoncol` or text), `name` size 64, `created_at`, `last_used_at`
    nullable); added to `models()` in `main.go`.
  - `auth.User`: `PasswordLoginDisabled bool gorm:"not null;default:false"`.
  - In-memory ceremony store (`passkey/ceremonies.go`): put / take (one-time) with TTL 5 min, pruning,
    injectable clock, mutex.
  - `auth.Handler`: extract the session start of `login` into an exported method (e.g.
    `StartSession(w, r, user *User)` that writes the response) and use it in `login`.
  - `main.go`: build the `*webauthn.WebAuthn` from config (startup warning on dev default).
- **Acceptance criteria:** build + vet pass; server starts and logs the dev-default warning; the DB has
  table `passkeys` and column `users.password_login_disabled`; password login still works.
- **Status detail:** implemented and live-tested by the developer 2026-11-29 (several accounts).
- **Notes:**
  - Library: `github.com/go-webauthn/webauthn v0.18.2` (tidy also bumped `google/uuid` 1.3.0 → 1.6.0 and
    added indirect deps: `go-webauthn/x`, cbor, go-tpm, msgp, jwt, ...).
  - Config: `Config.PublicURL` (normalized `scheme://host[:port]`, lower case; invalid → `FromEnv`
    error, also for CLI commands). `type RelyingParty struct{ID string; Origins []string; DevDefault
    bool}`, `func (c Config) RelyingParty() RelyingParty`.
  - `auth.User.PasswordLoginDisabled bool` (`not null;default:false`).
  - `func (h *auth.Handler) StartSession(w, r, user *User, limiterKey string)`: housekeeping, new
    session + cookie, activity, `limiter.Reset(limiterKey)`, writes 200 + user DTO. Caller checks
    `IsActive` first. `login` uses it.
  - `passkey.Passkey` (`backend/internal/passkey/model.go`): `ID, UserID, User auth.User (cascade),
    CredentialID string (unique, base64url), Credential jsoncol.JSON, Name (64), CreatedAt, LastUsedAt
    *time.Time`; in `models()` after `auth.Session`.
  - Ceremony store (`passkey/ceremonies.go`, unexported): `ceremonyKind` (`kindRegistration`,
    `kindLogin`), `ceremony{kind, userID, name, session webauthn.SessionData, expires}`,
    `newCeremonyStore(now)`, `put(c) (id, err)`, `take(id, kind) (ceremony, bool)` (always removes).
    Deviation: max 10,000 open ceremonies (`maxCeremonies`, the login begin is public); full →
    error matching `apperr.ErrTooManyRequests` (429). The ceremony also carries the passkey `name`.
  - `passkey/service.go`: `NewWebAuthn(rpID, origins)` (display name `Collage-o-mat`, attestation none,
    resident key + UV required, timeouts 5 min), `type Service struct{webAuthn; ceremonies}`,
    `NewService(webAuthn, now)`. `main.go`: `newWebAuthn(cfg)` logs the dev-default warning; currently
    `_ = passkey.NewService(webAuthn, time.Now)` — step 2 replaces this with the real wiring.
  - For later steps: set per-ceremony options explicitly (e.g. `excludeCredentials`); the user handle
    (8-byte big-endian user ID) has no helper yet.

### Step 2 — Passkey registration and management (profile)
- **Status:** done (reviewed 2026-11-29)
- **What:**
  - Backend routes (require auth): `GET /api/profile/passkeys` → `[{id, name, createdAt, lastUsedAt}]`;
    `POST /api/profile/passkeys/begin` `{name}` → `{ceremonyId, options}` (options = `publicKey` part of
    `protocol.CredentialCreation`); `POST /api/profile/passkeys/finish` `{ceremonyId, credential}` →
    created passkey DTO (201); `DELETE /api/profile/passkeys/{id}` → 204 (only own passkeys, else 404).
    Name validation 400 `passkey.nameInvalid`. Duplicate credential → 409.
  - Frontend: `core/api/passkey.api.ts`, DTO models, a small WebAuthn helper (browser JSON parse
    helpers, cancel/`NotAllowedError` → no error message), profile card "Passkeys" (list, add with name
    dialog, delete with confirm dialog). Hide the card with a hint if `window.PublicKeyCredential` is
    missing. en + de texts.
- **Acceptance criteria:** on `http://localhost:4200`, add a passkey (Chrome/Safari or DevTools virtual
  authenticator), it is listed with name and dates; adding on the same authenticator again is refused by
  the browser; delete works; another user cannot delete it (404).
- **Status detail:** implemented and live-tested by the developer 2026-11-29 (several accounts).
- **Notes:**
  - Backend files: `passkey/user.go` (`UserHandle(userID) []byte`, `UserIDFromHandle([]byte) (uint,
    bool)`, `webAuthnUser` / `newWebAuthnUser(userID, username, passkeys)`, `Passkey.decodeCredential()`),
    `passkey/store.go` (`GormStore`: `ListByUser`, `CredentialIDExists`, `Create` (unique violation →
    `apperr.ErrConflict`, detected by the error string `UNIQUE constraint failed`), `DeleteForUser`),
    `passkey/service.go` (`Store` interface, `MaxNameLength = 64`, `List`, `BeginRegistration(ctx,
    *auth.User, name)`, `FinishRegistration(ctx, *auth.User, ceremonyID, credential []byte)`,
    `Delete(ctx, userID, id)`), `passkey/handler.go` (`httpapi.Module`). `main.go` registers the handler after
    `authHandler`. Current constructor signatures (after step 4): `passkey.NewService(store, passwords,
    tx, webAuthn, now)` and `passkey.NewHandler(svc, limiter, sessions, avatars)`.
  - Endpoints: `GET /api/profile/passkeys` → `[{id, name, createdAt, lastUsedAt}]` (oldest first);
    `POST /api/profile/passkeys/begin {name}` → `{ceremonyId, options}`; `POST
    /api/profile/passkeys/finish {ceremonyId, credential}` → 201 passkey DTO; `DELETE
    /api/profile/passkeys/{id}` → 204 / 404.
  - Error keys: `passkey.nameInvalid` (400, param `max`), `passkey.ceremonyExpired` (400; also finish by
    another user), `passkey.registrationFailed` (400, new: library rejects; details logged),
    `passkey.duplicate` (409). Texts in `frontend/src/app/shared/error-texts.ts`.
  - Frontend: `core/models/passkey.ts`, `core/api/passkey.api.ts` (`PasskeyApi`: `list`,
    `beginRegistration`, `finishRegistration`, `delete`), `core/webauthn.ts` (`isWebAuthnSupported()`
    (also needs the JSON parse helpers), `createPasskeyCredential(options)` → JSON or `null` on cancel,
    `isCancelError`, `isAlreadyRegisteredError`), `features/profile/passkey-name-dialog.ts`, Passkeys
    card before "Change password". `messages.json` is generated with `ng extract-i18n`; German added
    by hand in `messages.de.json`.

### Step 3 — Passkey login (2-step login page)
- **Status:** done (reviewed 2026-11-29)
- **What:**
  - Backend routes (public): `POST /api/auth/passkey/begin` → `{ceremonyId, options}` (discoverable,
    UV required); `POST /api/auth/passkey/finish` `{ceremonyId, username?, credential}` → limiter check,
    validate (library), check user active and (if username given) owner = username, update sign count +
    `last_used_at`, session start → user DTO. Errors per the decision log (401 `auth.passkeyFailed`,
    429 `auth.loginBlocked`).
  - Frontend login page: step 1 username + "Next" + "Sign in with passkey"; step 2 shows the username
    with "Change", password field + "Sign in", "Use passkey". After success: same full reload to the
    return URL as today. en + de texts.
- **Acceptance criteria:** usernameless login works; 2-step with password works; 2-step with passkey
  works; passkey of user A with typed username B → error; inactive user → error; 3 failures → 429.
- **Status detail:** implemented and live-tested by the developer 2026-11-29 (several accounts).
- **Notes:**
  - Endpoints (public, global `RequireJSON` applies → 415 without JSON content type):
    `POST /api/auth/passkey/begin` → `{ceremonyId, options}` (no `allowCredentials`, UV required);
    `POST /api/auth/passkey/finish {ceremonyId, username?, credential}` → 200 user DTO via
    `StartSession`, 401 `auth.passkeyFailed`, 429 `auth.loginBlocked`. Order: username too long → 401
    (no limiter entry); limiter check; take ceremony + validate; owner active; typed username equals the
    owner's username exactly after trim (case-sensitive like the password login); save credential +
    `last_used_at`; `StartSession`.
  - Exported/renamed: `auth.BlockedLoginError`, `auth.LoginUsernameTooLong`, `passkey.ErrLoginFailed`,
    `passkey.SessionStarter` interface, `passkey.NewHandler(svc, limiter *auth.LoginLimiter, sessions
    SessionStarter)`, `Service.BeginLogin`, `Service.FinishLogin(ctx, ceremonyID, username,
    credential)`, store `FindByCredentialID` (owner preloaded), `UpdateAfterLogin`.
  - `CloneWarning` (sign count not increased) is logged and the flag cleared before save; not rejected.
  - Frontend: `getPasskeyAssertion` in `core/webauthn.ts`, `AuthApi.beginPasskeyLogin` /
    `finishPasskeyLogin`, `AuthService.loginWithPasskey(username?)` (null on cancel),
    `PasskeyLoginStart` model; `/api/auth/passkey/finish` ignored by the 401 interceptor. Login page:
    step 1 username + "Next" + "or" + "Sign in with passkey" (Material Symbols `passkey` icon); step 2
    hidden read-only `autocomplete="username"` input for password managers, password + "Sign in",
    "Use passkey", "Change". New i18n IDs: `login.next`, `login.or`, `login.passkeySignIn`,
    `login.usePasskey`, `login.changeUsername`, `login.errorPasskey`, `error.auth.passkeyFailed`.
  - The username input has `autocomplete="username webauthn"` (a conditional-UI hint). Without
    `mediation: 'conditional'` it has no effect; kept as preparation, conditional UI stays out of scope.

### Step 4 — Passkey-only mode
- **Status:** done (reviewed 2026-11-29)
- **What:**
  - `UserResponse.passwordLoginDisabled`.
  - `PUT /api/profile/passkey-only` `{enabled: true, currentPassword}` (needs ≥ 1 passkey, else 409;
    wrong password → like the password change, counts in limiter) or `{enabled: false, newPassword}`
    (password rules like the password change) → user DTO.
  - Password login: passkey-only user → 401 `auth.invalidLogin` after bcrypt, counts in limiter.
  - Delete of the last passkey while passkey-only → 409 `passkey.lastPasskey`.
  - Recovery: CLI `user passwd` and admin `newPassword` set `password_login_disabled = false`.
  - Frontend profile: switch in the Passkeys card with the two dialogs; password change card hidden
    when on. en + de texts.
- **Acceptance criteria:** enable (needs password + passkey); password login fails with the normal
  error; passkey login works; last passkey cannot be deleted; disable with new password → password login
  works again; CLI `user passwd` and admin new password re-enable the password login.
- **Status detail:** implemented and live-tested by the developer 2026-11-29 (several accounts).
- **Notes:**
  - `PUT /api/profile/passkey-only` lives in the `passkey` package; it reaches `auth` through the small
    `passkey.Passwords` interface (implemented by `*auth.PasswordChanger`) and `passkey.Transactor`.
    Enable: password check = the password change code (`auth.wrongCurrentPassword` 400, limiter), count
    + flag in one transaction, other sessions stay. Disable: password rules of the password change, sets
    hash + flag false, deletes the other sessions (like the password change). Missing `enabled` → 400
    `request.invalid`. `passkey.NewHandler` also takes the avatar source (user DTO).
  - `auth`: `PasswordColumns(hash)` (sets the hash AND `password_login_disabled = false`), used by the
    CLI `user passwd` (`users.go` `SetPassword`), admin `newPassword` (`admin/store.go`), the password
    change and the disable path; `VerifyPassword`, `EnablePasswordLogin` in `passwordchange.go`; the
    login runs bcrypt, then 401 `auth.invalidLogin` + limiter for passkey-only users.
  - Store: `CountByUser`, `PasswordLoginDisabled`, `DisablePasswordLogin`; `Delete` runs check + delete
    in one transaction (rollback → 409).
  - Error keys: `passkey.noPasskey` (409), `passkey.lastPasskey` (409), `auth.passwordLoginDisabled`
    (409, password change by a passkey-only user), `auth.passwordLoginEnabled` (409, new: disable while
    already off — else a new password could be set without the current one).
  - Frontend: `features/profile/passkey-only-dialog.ts` (current password / new password + repeat),
    `mat-slide-toggle` in the Passkeys card (disabled with hint at 0 passkeys; moves only after save),
    change-password card hidden, delete of the last passkey disabled with tooltip. 28 new i18n IDs.
  - Password validators (follow-up 2026-11-29, developer request): moved from
    `features/admin/users/password-validators.ts` to `frontend/src/app/shared/password-validators.ts`;
    used by the admin dialogs, the passkey-only dialog and the profile page (its own copy removed; the
    repeat check now uses `matchesPassword('newPassword')`).

### Step 5 — Documentation
- **Status:** done (reviewed 2026-11-29)
- **What:** `doc/architecture.md` (package table, security section, data model `passkeys` +
  `users.password_login_disabled`, API table, frontend table), `doc/development.md`
  (`COLLAGEOMAT_PUBLIC_URL`, dev default origins), `doc/deployment.md` (set `COLLAGEOMAT_PUBLIC_URL` in
  prod; passkeys are bound to the domain).
- **Acceptance criteria:** docs describe the current state.
- **Status detail:** implemented and live-tested by the developer 2026-11-29 (several accounts).
- **Notes:**
  - `architecture.md`: module list, `auth` + new `passkey` package rows, security section (public
    passkey routes, limiter keys, enumeration safety, passkey-only, recovery), new subsection
    "Passkeys" (RP, ceremonies, parameters, finish order, sign counter), frontend table, data model
    (`passkeys` has no `updated_at`), API table, domain terms.
  - `development.md`: `COLLAGEOMAT_PUBLIC_URL` row; "Passkeys" note (localhost without HTTPS,
    `127.0.0.1` does not work with the dev default, DevTools virtual authenticator, restart loses open
    ceremonies, recovery with `make user-passwd`).
  - `deployment.md`: `-e COLLAGEOMAT_PUBLIC_URL=https://<your domain>` in the run example; HTTPS needed;
    passkeys bound to the domain; recovery of passkey-only users.

## Open questions

- None.

## Current state / Next action

Done. All 5 steps implemented and live-tested by the developer on 2026-11-29 with several accounts
(including the follow-ups: password validators moved to `shared/`, `ng serve --host ::`). Nothing
committed yet. No temporary changes to revert. No next action.

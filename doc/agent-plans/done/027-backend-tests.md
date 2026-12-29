# Backend unit and integration tests

**Ticket/Source:** none (developer request, 2026-12-29)
**Branch:** none (work on `main`, no commits without request)
**Status:** done

## Goal

Automated tests for the critical backend paths: authentication, file handling, security-related functions, data
ownership and storage limits. `make test` runs all of them. It is the preparation for a later GitHub action that runs
the tests on each push.

## Scope

**In scope:** the tasks T01 to T18 below, `make test`, the test database helper, the update of the docs.

**Out of scope:**
- Frontend tests (later), the GitHub action itself (later).
- Fixes in production code (see decision "Found bugs"), except those that the developer orders (F1, F5, F8).
- Not tested on purpose:
  - Simple handlers, DTO mapping, list and sort order, trivial getters. Handlers get only the HTTP tests of T17/T18.
  - Successful WebAuthn ceremonies (signature check is the job of `go-webauthn`; a software authenticator was
    offered and not selected).
  - The full API mapping of Immich, Synology and Google Photos (albums, search, paging).
  - Desktop mode (`internal/desktop`, `cmd/collageomat-desktop`): not selected.
  - CLI commands in `cmd/collageomat`: thin wrappers of tested services.
  - `internal/web` (static files), logging, exact English message texts, GORM and the standard library.

## Rough Architecture / Concept

- Standard `testing` package only. No new library (project rule).
- Test files are next to the tested file (`password.go` -> `password_test.go`) in the same package. Only if an import
  cycle makes this impossible (e.g. collage tests that need the real `photo` package, which imports `collage`), the
  file uses the external package `<pkg>_test` in the same directory.
- **Test database:** new helper package `backend/internal/testdb`: `testdb.Open(t, models...)` calls the production
  `db.Open` with a new SQLite file in `t.TempDir()` and closes it with `t.Cleanup`. Each test has its own empty
  database, so no cleanup between tests is necessary and tests can run in parallel. The helper imports only
  `internal/db`: with imports of domain packages, their in-package tests would have an import cycle. The caller
  gives the models, in the order of their foreign keys.
- **Files:** real `filestore.Store` in `t.TempDir()`.
- **HTTP tests:** `app.New` with a data directory in `t.TempDir()`, requests with `httptest`.
- **External services:** a local `httptest.Server`. No test uses the internet.

*Why:* the real pragmas, foreign keys, migrations and transactions are part of the behaviour. An in-memory database
has no WAL mode and `db.Open` rejects it.

## Decision log

- **Found bugs:** production code stays unchanged. The test states the correct behaviour and starts with
  `t.Skip("BUG: <short text>")`. The finding goes to "Findings" below. The developer decides on each fix.
  *Rejected:* direct fix; red test.
- **Test level:** services with real DB and files, plus few HTTP tests against the complete app. *Rejected:* services
  only (route protection untested); HTTP tests for each route.
- **Extra scope:** connector security and passkey rules. *Rejected:* full passkey login, desktop mode.
- **Procedure:** all tasks run without a stop; the developer reviews at the end. Two agents: one writes the tests, one
  reviews and executes them; they send messages to each other directly.
- **Race detector:** `make test` uses `-race`, because uploads, imports and limiters are concurrent. It needs CGO and
  gcc; the dev container and the usual CI runners have both.

## Test rules (for writer and reviewer)

1. Test what the function **should** do: first read the doc comment, `doc/architecture.md` and the related plan, and ask
   what the caller needs. Do not copy the present behaviour into the test. If code and intention differ: finding.
2. One standard case and the relevant edge cases (empty, limit, limit + 1, unknown id, repeated call).
3. Security-related functions also get destructive values: path traversal, NUL bytes, SQL fragments, oversized input,
   broken UTF-8, changed ciphertext, forged tokens, ZIP bombs, wrong content types, ids of another user.
4. Check the effect, not only the return value: DB rows, files on disk, other sessions, no left-over files after an
   error, no change of the data of another user.
5. Compare errors by kind and key (`apperr`), not by the message text.
6. Table tests with `t.Run` and speaking names where cases are similar. `t.Helper()` in helpers. `t.Parallel()` where
   possible. No `time.Sleep` for synchronization: use the injected clock, channels or `testing/synctest`.
7. Never use `./data`, `./data-prod` or `COLLAGEOMAT_*` values of the environment (the dev container sets some of
   them): use `t.TempDir()` and `t.Setenv`.
8. Large limits (2 GiB, 10 000 entries) only with cheap data (sparse, generated, highly compressed). A package must not
   need more than about 30 s with `-race`.
9. `gofmt`, `go vet` clean; short doc comment only where the intention is not clear from the name.

## Procedure of the agents

- Writer: implements the tasks in order, runs the tests of the package, sends a "ready for review" message for each
  task to the reviewer and continues with the next task. Review feedback has priority over a new task.
- Reviewer: reads the production code **before** the test, checks the rules above, runs the tests
  (`go test -race -count=3 ./internal/<pkg>/`) and sends concrete feedback or the approval. To check that a test can
  fail, the reviewer changes production code only in a private copy of `backend/` in a temporary directory, never
  in the repository.
- Only the writer changes test files. Only the reviewer changes the status in the task list and the findings.

## Task list

Status: open | written | approved

| Task | Package | What must be proven | Status |
|---|---|---|---|
| T01 | `testdb`, `db`, `Makefile` | Helper and `make test`. Foreign keys active on each pooled connection; `InTx`: commit, rollback on error and panic, nested savepoint; stores join the transaction | approved |
| T02 | `auth` password, users | Length rules (runes for minimum, bytes for maximum), hash is salted and verifiable, username rules, duplicate user, SQL fragments as username, storage limit and language validation | approved |
| T03 | `auth` login limiter | Block after 3 failures, window, end of the block, reset, keys separate per user and IP, prune, concurrent use, `ClientIP` with forged and multiple `X-Forwarded-For` | approved |
| T04 | `auth` sessions, handler, middleware | Login success and all failure types with the same answer; only the token hash in the DB; cookie flags; expired, forged, inactive user; sliding extension; logout; old session replaced at login; `RequireAdmin` | approved |
| T05 | `auth` password change | Current password check, counter shared with login, other sessions deleted and own session kept, sessions of other users untouched, passkey-only rules | approved |
| T06 | `secretbox` | Round trip, random nonce, wrong secret, each changed part of the data, short and invalid data, empty secret | approved |
| T07 | `filestore` | Save, atomic replace, no left-over after a failed reader, traversal with `..`, absolute paths and symlinks for **all** operations, missing files, `TempStore` cleanup removes only its own files | approved |
| T08 | `httpapi` | `RequireJSON` (CSRF): cross-site form types, upload exceptions only on their exact paths; `ReadJSON` size, unknown fields, trailing data; error mapping does not leak internal errors; `PathID`; `Recover` | approved |
| T09 | `config` | Defaults, secure cookie default, invalid cookie name, public URL and RP ID rules (foreign domain, top level domain, IP, suffix without dot), chunk size, required secret | approved |
| T10 | `imaging` | Formats, type mismatch, pixel limit from the header before the decode, scaling, square, EXIF orientation 1 to 8, metadata removed, transparency, broken data, size limit at the exact border, `DecodeLimiter` with cancelled context | approved |
| T11 | `quota`, `settings` | Own limit, default, 0 = unlimited, exact border of `Exceeds` and `Full`, usage per user from real rows, settings validation and persistence | approved |
| T12 | `photo` | Upload (row, file, size), quota conflict leaves no row and no file, foreign collage and photo, delete, copy, import (skip, duplicates, partial failure), asset id limits, `RemoveStaged` after a crash, `RecalcSizes` | approved |
| T13 | `collage` service | Ownership for each method, name rules, `SaveLayout` all or nothing, element ids of other collages, photo of another collage, content size, thumbnail, duplicate with remapped photo ids and quota | approved |
| T14 | `collage` package upload | Chunks in any order and repeated, wrong number and length, foreign user, incomplete finish, limit of open uploads, expiry, cancel, `Close`, concurrent chunks, temporary file always removed | approved |
| T15 | `collage` package export and import | Round trip with real photos; hostile ZIPs (traversal names, bomb, wrong header sizes, too many entries, duplicate names, no ZIP, truncated); bad parts give warnings; error leaves no rows and files; quota; `PackageFileName` | approved |
| T16 | `admin`, `profile` | Self-protection, last active admin, deactivation and new password end the sessions, delete removes all data of only this user, avatar rules | approved |
| T17 | `connector`, `immich`, `synology`, `googlephotos`, `passkey` | Connectors: config encrypted in the DB, no secret in the client view, empty secret keeps the stored one, ownership, `SameHostRedirects`, no credentials to another host, non-image answer rejected, OAuth state (forged, foreign user, used twice). Passkeys: ceremony expiry, single use, kind and user; last passkey; passkey-only; invalid responses; ownership | approved |
| T18 | `app` | HTTP against the complete app: each `/api` route except the known public ones answers 401 without session; admin routes 403 for a normal user; login to logout; form POST 415; data of user A not reachable for user B; unknown API path gives JSON 404 | approved |

## Findings

| No. | Place | Problem | Test |
|---|---|---|---|
| F1 (fixed 2026-12-29) | `backend/internal/auth/handler.go:192` (also `auth/passwordchange.go:118`, `passkey/handler.go:209`) | The login limiter is checked before the slow password check and the failure is counted after it. Parallel requests all pass: 20 parallel wrong logins gave 20x 401 and no 429 (block after 3 is expected) | `TestLoginBlockWithParallelRequests` (active) |
| F2 (accepted 2026-12-29) | `backend/internal/httpapi/json.go:64` | A body over the limit after a complete JSON document gives 400 `request.invalidJson`, not 413. Low effect | none (developer decision: acceptable, no test) |
| F3 (accepted 2026-12-29) | `backend/internal/auth/loginlimit.go:123` (`ClientIP`) | `X-Forwarded-For` is trusted also without a reverse proxy. If the port is directly reachable, a client sends a new header value per request and gets no login block | none (developer decision: acceptable, no test) |
| F5 (fixed 2026-12-29) | `backend/internal/imaging/imaging.go:224` (`goexif` in `tiff.Decode`) | Denial of service: a JPEG with EXIF directories that point to each other (A to B to A, 26 bytes of EXIF) gives an endless loop with memory growth (1 GiB after 2 s) until the process stops. `recover` does not help. Also: an EXIF tag with count 0x80000001 allocates 16 GiB at once. Each logged-in user can do it with one upload; also possible with an original from a photo source | `TestProcessLimitsMemoryForExif` (active), `orientation_test.go` |
| F6 (accepted 2026-12-29) | `backend/internal/photo/store.go:41` | Two parallel imports of the same asset: the second one gets 500 (unique index), not "skipped". The data stays correct | none (developer decision: rare case, acceptable, no test) |
| F4 (accepted 2026-12-29) | `backend/internal/collage/store.go:263` and `:285` | One SQL variable per text or shape id: a layout save with more than 32766 texts (820 kB, a permitted request size) gives 500 "too many SQL variables" and the layout is not saved. Not probable in normal use | none (developer decision: acceptable, no test) |
| F7 (accepted 2026-12-29) | `backend/internal/admin/service.go:185` (`UpdateUser`; same pattern in `DeleteUser`), cause `backend/internal/db/db.go` (no `_txlock=immediate`) | The transaction reads first and writes later. If another request writes between the two, SQLite gives `SQLITE_BUSY` at once (the busy timeout does not apply) and the client gets 500. Two parallel updates in a loop: 199 of 400 calls failed. The data stays correct. (For `collage.Duplicate` this is documented as accepted) | none (developer decision: acceptable, no test) |
| F8 (fixed 2026-12-29) | `backend/internal/connector/source.go:93` (`SameHostRedirects`) | Only the host is compared: a redirect from https to http of the same host is followed, so the Immich API key or the Synology session id (with 307/308 also the password) is sent without encryption | `TestSameHostRedirectsKeepsEncryption` (active) |
| N1 | `backend/internal/connector/*/kind.go` (`BuildConfig`) | Note, documented behaviour: an update with a new URL and an empty secret keeps the stored secret and sends it to the new server. A person with a stolen session can read the secret in this way | `TestUpdateKeepsOrReplacesSecret` (pins it) |
| N2 | `backend/internal/connector/source.go` (`IsImage`) | Note: `image/svg+xml` is accepted for the thumbnail proxy. An external server can deliver SVG with script from the origin of the app. The CSP limits it in server mode | none |

## Landing page

No change: tests are not visible for users.

## Commands

```sh
make test                                              # all tests
cd backend && go test -race -run TestName ./internal/auth/
cd backend && gofmt -l . && go build ./... && go vet ./...
```

## Current state / Next action

All tasks are written and approved by the review agent. `AGENTS.md` and `doc/development.md` are updated.

Fixed (developer decisions):
- F5: `backend/internal/imaging/orientation.go` reads only the orientation and replaces the library `goexif`, which is
  removed from `go.mod`.
- F1: `LoginLimiter.Attempt` replaces `Blocked` and `Fail`: it tests and counts before the password or passkey check.
- F8: `SameHostRedirects` rejects a redirect from https to http. The Google Photos client follows redirects only to
  https.

Accepted without a fix and without a test (developer decisions): F2, F3, F4, F6, F7. No test is skipped any more. N1 and
N2 are notes only.

Done: the developer approved the tests on 2026-12-29. Not part of this plan: the GitHub action that runs `make test`, and
the frontend tests.

Remaining gaps: no tests for `jsoncol` and `apperr`; size limits and timeouts of answers from external servers; the read
deadline of package chunks. The route list of the `app` tests comes from a search in the source code: it does not find a
route whose pattern is not a string literal.

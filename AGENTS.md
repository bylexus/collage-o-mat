# AGENTS.md

Collage-o-mat: a self-hosted web app to make photo collages. Photos come from an Immich server, a Synology NAS
(Synology Photos) or from a local upload. The user arranges them on a page (grid, center, free placement)
and exports PNG/JPG.

One Go binary serves the JSON API (`/api/...`) and the embedded Angular SPA. Data is one SQLite file and
photo files in a data directory. The prod artifact is one Docker image.

The public landing page is a separate app on the orphan branch `site`. App changes can make it out of date: see
[Landing page](#landing-page-branch-site).

## Stack

- Backend: Go 1.27, stdlib `net/http`, GORM + pure-Go SQLite (`glebarez/sqlite`, no CGO) — `backend/`
- Frontend: Angular 22 (standalone, signals), Angular Material, Konva — `frontend/`
- Dev tools: Docker dev container (Go + Node 26 + make), `Makefile` at the repo root
- Prod: multi-arch image `ghcr.io/bylexus/collage-o-mat` (public) = `registry.alexi.ch/collageomat/app` (`docker/Dockerfile`)
- Desktop app: Wails v3 (`github.com/wailsapp/wails/v3`, OS webview, CGO, build tag `desktop`) — `backend/cmd/collageomat-desktop`

## Repository layout

| Path | Content |
|---|---|
| `backend/cmd/collageomat/` | Server: `main.go` (`serve`), `user.go` (`user add/passwd` CLI), `photos.go` (`photos recalc-size` CLI) |
| `backend/cmd/collageomat-desktop/` | Desktop app (Wails v3, build tag `desktop`): data dir + secret file, `/wails` middleware, dev proxy |
| `backend/internal/app/` | Composition root shared by both entry points (`app.New` → root `http.Handler`) |
| `backend/internal/<domain>/` | One package per domain: `auth`, `collage`, `photo`, `quota`, `connector`, `connector/immich` |
| `backend/internal/{httpapi,apperr,db,jsoncol,config,secretbox,web}` | Shared building blocks |
| `frontend/src/app/core/` | API services (only place with `HttpClient`), DTO models, auth |
| `frontend/src/app/features/` | Pages: `login`, `collages`, `connectors`, `editor` (canvas, arrange, export, ...) |
| `frontend/src/app/shared/` | Confirm dialog, notifications, error message helper |
| `docker/` | `Dockerfile` (prod), `Dockerfile.dev` (dev container) |
| `doc/agent-plans/` | Feature plans; finished plans in `doc/agent-plans/done/` |
| `data/`, `data-prod/`, `bin/` | Local runtime data and build output — never commit |

## Most used commands

```sh
make dev-up && make dev-shell          # host: start + enter the dev container
make install                           # container: npm ci + go mod download
make backend-run                       # container: Go server on :8080
make frontend-serve                    # container: ng serve on :4200 (proxies /api to :8080)
make test                              # container or host: all tests (= test-backend + test-frontend)
make test-backend | make test-frontend # only the Go tests (race detector) | only the Vitest logic tests
make build                             # container: SPA + Go binary -> bin/collageomat
make image | make publish-image        # host: build prod image | build amd64+arm64 and push
make desktop-dist                      # host: desktop dists (macOS DMG, Windows/Linux zip/tar.gz) -> dist/<version>/
make release VERSION=x.y.z             # host: set UI version, commit, tag (no push)
make publish                           # host: tag at HEAD -> publish-image, desktop-dist, push + GitHub draft release
make desktop-run                       # host: run the desktop app (Go + Xcode CLT; needs `make build` first)
```

## Landing page (branch `site`)

`https://collageomat.alexi.ch` (landing page, English + German, contact form) is a small Go web app on the orphan
branch `site`. The app of this branch runs at `https://app.collageomat.alexi.ch`. The two branches share no code and
no history: **never merge one into the other**. The site has its own image and deployment, and no version.

- **Worktree:** `../collage-o-mat-site`. If it does not exist: `git worktree add ../collage-o-mat-site site`.
- **Before you change the site,** read `AGENTS.md` and `README.md` there. Its rules apply (e.g. always both languages).
- **Read only:** `git show site:<path>` works without the worktree.

Check in each plan if the change affects the landing page:

| Change in the app | Place on `site` |
|---|---|
| New, changed or removed main feature, photo source, arrangement mode, border, export format | Feature list: `features.*` in `web/texts/{en,de}.json`, list in `internal/page/page.go` |
| Look of collages, new arrangement mode worth an example | Example gallery: `examples.*`, `photos/`, `web/static/img/` |
| Supported platforms, desktop app, ways to install | `meta.description`, `hero.text`, `features.selfHosted.*`, `get.*` |
| App address, route `/login`, repository address | Constants in `internal/page/page.go`, links in `web/templates/` |
| License, photo credits | `LICENSE`, `README.md`, `examples.credit*` |

The other direction: the login page of the app links to the contact form of the site (`/?contact=login#contact` and
`/de/?contact=login#contact`, in `frontend/src/app/features/login/login.page.ts`). Change both sides together.

## Rules for agents

- You are a professional software developer. Act as such.
- Do not commit, push or merge unless the developer asks for it in that moment.
- Verify with `make test` (backend and frontend tests), `go build ./... && go vet ./...` (in `backend/`) and
  `npx ng build` (in `frontend/`), then give the developer manual test steps. Desktop code: also
  `go build -tags desktop ./... && go vet -tags desktop ./...` on the macOS host.
- Follow the layering and conventions in [doc/architecture.md](doc/architecture.md). Do not add libraries
  without the developer's approval.
- All UI texts are English and marked for i18n (`i18n="@@<feature>.<key>"`, `$localize`).
- A new or changed field in the collage settings or in the photo, text or shape props increases
  `packageFormatVersion` in `backend/internal/collage/package.go` (once per release is enough: not again if
  the number was already increased since the last release tag). A new photo id field also needs the remap
  paths in `backend/internal/collage/duplicate.go` (`settingsPhotoIDPaths`, `elementPhotoIDPaths`).
- Never commit secrets. `/.env` holds a local Immich test key and is git-ignored.
- If a command or path is blocked by the sandbox, report the exact command/path to the developer.
- New features: write a plan in `doc/agent-plans/<slug>.md`; move it to `done/` when finished.
- Each plan has a section "Landing page": the necessary changes on `site` (as an own step, with the texts in both
  languages), or "no change" with the reason. Ask the developer if you are not sure that a feature belongs there.
- Backend changes in critical paths (login, permissions, user data, files, untrusted input, secrets, storage limit) need
  tests, and so do critical paths of the frontend logic (sign-in, save and undo, stored data, upload and import,
  arrangement and geometry). No tests of UI behaviour. Each plan with changes of the backend or of frontend logic has a
  section "Testing strategy". When, what and how to test: [backend](doc/development.md#backend-tests),
  [frontend](doc/development.md#frontend-tests).
- Plans are only on `main`, also for changes on `site`. Commit the changes on `site` separately, on that branch.

## Documentation

- [doc/architecture.md](doc/architecture.md) — architecture, backend/frontend structure, data model, API
- [doc/development.md](doc/development.md) — dev container, make targets, env vars, verification, backend and frontend tests (when and how)
- [doc/deployment.md](doc/deployment.md) — release flow, prod image, desktop dists, run, upgrade
- [doc/agent-plans/done/poc-implementation.md](doc/agent-plans/done/poc-implementation.md) — full PoC plan
  and decision log (history; the docs above are the current state)

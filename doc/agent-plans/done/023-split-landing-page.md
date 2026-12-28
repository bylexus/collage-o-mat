# Split the landing page from the app

**Ticket/Source:** none (decision of the developer, 2026-12-28)
**Branch:** `site` (new, orphan) for the landing page; `main` for the changes of the app
**Status:** done (2026-12-28, tested by the developer)
**Replaces:** [done/010-landing-page.md](010-landing-page.md) (landing page in the Angular SPA, implemented, never committed)

## Goal

The landing page becomes its own small web app with static HTML, so that search engines and link previews can read it
without JavaScript. The app does not contain a landing page any more.

| Address | Content | Branch | Image |
|---|---|---|---|
| `https://collageomat.alexi.ch` | Landing page + contact form | `site` | `registry.alexi.ch/collageomat/site:latest`, `:<git sha>` |
| `https://app.collageomat.alexi.ch` | Collage-o-mat app | `main` | `registry.alexi.ch/collageomat/app:latest`, `:<git sha>`, `:<version>` |

## Scope

**In scope:** branch `site` with Go server, templates, CSS, contact form and image build; removal of the landing page
from `main`; four small changes of the app (RP ID variable, login link, `noindex`, image path); move instructions.

**Out of scope:** Kubernetes and DNS changes (done by the developer); redirects from old app addresses; dark mode;
storage of messages; analytics.

## Decisions (2026-12-28)

| # | Topic | Decision |
|---|---|---|
| 1 | Branch | Orphan branch `site`, never merged into `main` |
| 2 | Page build | Go `html/template` + one text file per language, embedded, rendered one time at start |
| 3 | Passkeys | New optional RP ID variable in the app, so that existing passkeys stay valid |
| 4 | Old app addresses on `collageomat.alexi.ch` | Real 404 page with a link to the app, no redirect |
| 5 | Language | `/` English, `/de/` German; first visit to `/` with a German browser goes to `/de/` |
| 6 | Login page of the app | Fixed link to the contact form on `collageomat.alexi.ch`, on all installations |
| 7 | Git | Worktree `../collage-o-mat-site`; the agent commits locally on `site`; `main` stays uncommitted for review; no push |
| 8 | Demo photos | Originals move from `doc/demo-photos/` to the `site` branch |
| 9 | Images | Sub-paths `collageomat/app` and `collageomat/site`; the site has no version |
| 10 | Old image path `registry.alexi.ch/collageomat` | Hard switch: no new images after the next release |
| 11 | Search index of the app | `noindex` in the app |
| 12 | SMTP | Mandatory for the site: no start without it. Without JavaScript, the form shows only a note |
| 13 | Design | New design, "examples first", with the Material look (azure, rounded shapes); light only |

## Part A: branch `site`

### Structure

| Path | Content |
|---|---|
| `main.go` | Start, configuration, graceful shutdown |
| `internal/site/` | Routes, language selection, rendering, security headers, 404 |
| `internal/contact/`, `internal/mailaddr/`, `internal/config/` | Taken from the current work on `main`, without dependencies on the app packages |
| `web/templates/` | Layout, page, 404 |
| `web/texts/en.json`, `de.json` | All texts; the start fails if a key is missing in one language |
| `web/static/` | CSS, form script, ALTCHA widget, icons, AVIF/WebP images |
| `photos/` | Original demo photos (not in the image) |
| `Dockerfile`, `compose.yaml`, `Makefile`, `README.md`, `AGENTS.md` | Build, local run with Mailpit, documentation |

- One Go module, no Node. Only dependency: `github.com/altcha-org/altcha-lib-go/v2` (approved in plan 010).
- The ALTCHA widget is a file in the repository (version and licence in the README), copied from the npm package
  `altcha` that is installed today.
- The code uses `auth.ClientIP`, `httpapi` and `apperr` of the app today. The site gets small replacements for them.

### Routes

| Route | Result |
|---|---|
| `GET /` | English page, or `302` to `/de/` (see below) |
| `GET /de/` | German page |
| `GET /static/...` | Embedded files with long cache time; the URLs contain a content hash |
| `GET /robots.txt`, `/sitemap.xml`, `/favicon.ico` | As usual |
| `GET /healthz` | `200` for Kubernetes probes |
| `GET /api/contact/challenge`, `POST /api/contact` | Same contract as in plan 010 |
| All other paths | `404` page with links to the landing page and the app |

### Language selection on `/`

1. `/?lang=en` or `/?lang=de` (language link in the header): set the cookie `lang`, then redirect to `/` or `/de/`.
2. Cookie `lang` present: it decides.
3. Else `Accept-Language` decides. No header, or neither German nor English → English.

- The redirect keeps the query (`/?contact=login`). The browser keeps the fragment `#contact`.
- `/` sends `Vary: Accept-Language, Cookie`. `/de/` never redirects.

### SEO

- Per language: title, description, `canonical`, `hreflang` (`en`, `de`, `x-default` = `/`), Open Graph tags with the
  hero as a JPG preview image, JSON-LD `SoftwareApplication`.
- The base URL `https://collageomat.alexi.ch` and the app URL are constants.

### Page

Order: header (logo, language, GitHub, "Sign in") → hero → example gallery (first image large) → compact feature list →
"Get it" (repository, releases) → contact form → footer with copyright.

- "Sign in" opens `https://app.collageomat.alexi.ch/login`.
- Large view of the examples: native `<dialog>`. Without JavaScript, the link opens the image file.
- Form: plain HTML, one small script without a framework. Same fields, limits, error texts, preselected type and focus
  behaviour as today.
- Responsive from 320 px, keyboard operation, contrast at least 4.5:1.

### Configuration

| Variable | Default | Meaning |
|---|---|---|
| `SITE_LISTEN` | `:8080` | Listen address |
| `SITE_SMTP_HOST`, `_FROM`, `_TO` | — | Mandatory; start error if missing |
| `SITE_SMTP_PORT`, `_TLS`, `_USER`, `_PASSWORD` | as in plan 010 | Same rules as in plan 010 |

## Part B: branch `main`

1. **Remove the landing page:** set all changed files of plan 010 back to the last commit and delete its new files.
   `small-fixes.md` and this plan stay.
2. **RP ID:** new variable `COLLAGEOMAT_WEBAUTHN_RP_ID` (optional; default = host of `COLLAGEOMAT_PUBLIC_URL`, as today).
   It must be that host or a parent domain of it, and it needs `COLLAGEOMAT_PUBLIC_URL`; else start error.
3. **Login page:** replace the email text with the link "Request a login" to
   `https://collageomat.alexi.ch/?contact=login#contact` (German UI: `/de/?contact=login#contact`).
4. **`noindex`:** `<meta name="robots" content="noindex">` in `frontend/src/index.html`.
5. **Image path:** `IMAGE ?= collageomat/app` in the `Makefile`; new path in `README.md`, `AGENTS.md`, `doc/`.
6. **Documentation:** RP ID variable, move to another domain, reference to the branch `site`. Plan 010 gets the status
   "replaced by 023" and moves to `done/`.

## Steps

| # | Step | Depends on | Status |
|---|---|---|---|
| 1 | Worktree + orphan branch; copy backend parts, images, photos; server, configuration, contact API; commit | — | done |
| 2 | Templates, texts, CSS, gallery, language selection, SEO; commit | 1 | done |
| 3 | Contact form script + ALTCHA; commit | 2 | done |
| 4 | Dockerfile, compose with Mailpit, Makefile, README, AGENTS; commit | 1 | done |
| 5 | Remove the landing page from `main` (only after steps 1-3 are committed) | 3 | done |
| 6 | Changes 2-6 of part B | 5 | done |
| 7 | Test by the developer | 4, 6 | done |

The Angular components are not saved in git. After step 5 they are gone; texts, images and backend live on in `site`.

## Verification

- `site`: `go build ./... && go vet ./...`; image build; run with Mailpit; check both languages with and without
  JavaScript at 320-1440 px; language rules with `curl`; login request and feedback mail; captcha reuse; limits;
  SMTP down; 404; start errors.
- `main`: `go build ./... && go vet ./...`, the same with `-tags desktop`, `npx ng build`; German texts complete;
  `git status` shows only the changes of part B; passkey login with a parent domain as RP ID.

## Move to the new addresses (developer)

Today the app answers on `collageomat.alexi.ch`. `app.collageomat.alexi.ch` already points to the same server in DNS,
but the HTTPS connection fails (checked 2026-12-28).

1. Release the app from `main` and push the site image. The first push also shows if the registry accepts the
   sub-paths. It is a standard Docker registry, which supports them, but this is not tested.
2. Ingress and certificate for `app.collageomat.alexi.ch`.
3. Deploy the app with the new image path, `COLLAGEOMAT_PUBLIC_URL=https://app.collageomat.alexi.ch` and
   `COLLAGEOMAT_WEBAUTHN_RP_ID=collageomat.alexi.ch`. Data directory and `COLLAGEOMAT_SECRET` stay the same.
4. Point `collageomat.alexi.ch` to the site with the `SITE_SMTP_*` variables.
5. Check: password login, existing passkey, contact mail.

Effects for the users:

- They must sign in again, because the session cookie belongs to the old host.
- Old bookmarks show the 404 page.
- **Google Photos:** the redirect URI is stored in each connector. Each user must change it in the Google Cloud
  console and in the connector to `https://app.collageomat.alexi.ch/api/googlephotos/oauth/callback`.

## Risks

- The RP ID must stay `collageomat.alexi.ch` as long as the old passkeys are used.
- The proxy must append the client address to `X-Forwarded-For`; else all visitors share one message limit.
- Limits and used captchas are in memory: run the site with one replica.

## Next action

None for the implementation. The developer commits on `main`, pushes both branches and does the move (see "Move to the
new addresses").

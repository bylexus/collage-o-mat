# Landing page

**Ticket/Source:** none (idea of the developer, 2026-12-24; planned 2026-12-27)
**Branch:** none (work on `main`, decision of the developer)
**Status:** replaced by [023-split-landing-page.md](023-split-landing-page.md) (2026-12-28). It was implemented in the
Angular SPA and removed before a commit; backend, texts and images live on in the branch `site`.

## Goal

Today, a visitor who is not signed in sees the login page directly. With this feature, an operator can enable a
public landing page at `/`. It describes the project (hero image, features, example collages, GitHub links) and has a
contact form for feedback and login requests. The form is protected by ALTCHA (proof-of-work captcha) and the server
sends the message by SMTP.

## Scope

**In scope:** environment variables, public config route, landing page (English and German), contact route with
captcha, limits and SMTP, contact form, new contact link on the login page, documentation.

**Out of scope:** storage of messages in the DB; admin page for requests; creation of users from a request;
confirmation mail to the visitor; language switch on the landing page (browser language applies); SEO / server-side
rendering; changes of the desktop app.

## Rough Architecture / Concept

- `COLLAGEOMAT_LANDING_PAGE` (default `false`) enables the page. The `COLLAGEOMAT_SMTP_*` variables enable the form.
- `GET /api/public-config` tells the SPA what is active. The SPA calls it only if no user is signed in.
- Angular route `/`: a `canMatch` guard shows the landing page if it is enabled and no user is signed in. Else the
  existing `AppShell` route with `authGuard` applies.
- The new backend package `backend/internal/contact` holds challenge, verification, limits and mail. It is wired in
  `backend/internal/app/app.go` only in server mode and only if the form is active.
- *Why:* no DB and no admin UI are necessary, private installations do not change after an upgrade, and the desktop
  app (always signed in as user `local`) never sees the page.

## Contract between backend and frontend

### Environment variables (`backend/internal/config/config.go`)

| Variable | Default | Meaning |
|---|---|---|
| `COLLAGEOMAT_LANDING_PAGE` | `false` | Boolean. Shows the landing page to visitors who are not signed in |
| `COLLAGEOMAT_SMTP_HOST` | — | Mail server host. Empty = no contact form |
| `COLLAGEOMAT_SMTP_PORT` | `587` (`starttls`), `465` (`tls`), `25` (`none`) | 1–65535 |
| `COLLAGEOMAT_SMTP_TLS` | `starttls` | `starttls` (fails if the server does not offer it), `tls` (implicit TLS) or `none` |
| `COLLAGEOMAT_SMTP_USER` / `COLLAGEOMAT_SMTP_PASSWORD` | — | Optional, only both together |
| `COLLAGEOMAT_SMTP_FROM` | — | Sender address. Required if the host is set |
| `COLLAGEOMAT_SMTP_TO` | — | Recipient address (one). Required if the host is set |

- Any `COLLAGEOMAT_SMTP_*` variable set without a host, or an incomplete or invalid SMTP configuration → error at start.
- User and password with TLS mode `none` are accepted only for localhost (rule of `smtp.PlainAuth`) → else error at start.
- The form is active only if the landing page is enabled AND SMTP is configured. Landing page without SMTP, or SMTP
  without landing page → warning in the log at start (`serve` only).

### `GET /api/public-config` (public, server mode only)

`200 {"landingPage": bool, "contactForm": bool}`. `contactForm` is true only if `landingPage` is true. In desktop mode
the route does not exist (404); the SPA handles each error as both `false`.

### `GET /api/contact/challenge` (public, only if the form is active)

`200` with the ALTCHA challenge JSON as `altcha-lib-go/v2` makes it, header `Cache-Control: no-store`.

### `POST /api/contact` (public, only if the form is active)

Request: `{"type": "feedback"|"login", "name": string, "email": string, "message": string, "altcha": string}`.
`altcha` is the Base64 payload of the widget. Success: `204` without a body.

| Field | Rules (values are trimmed) |
|---|---|
| `type` | `feedback` or `login`, else 400 `request.invalid` |
| `name` | optional, max. 100 characters |
| `email` | mandatory for `login`, optional for `feedback`; max. 254 characters; a plain address |
| `message` | mandatory for `feedback`, optional for `login`; max. 5000 characters |

| Status | Error key | Params |
|---|---|---|
| 400 | `contact.nameInvalid` (too long or control characters) | `max` |
| 400 | `contact.emailRequired` / `contact.emailInvalid` | — |
| 400 | `contact.messageRequired` | — |
| 400 | `contact.messageTooLong` | `max` |
| 400 | `contact.captchaInvalid` (missing, wrong, expired or already used) | — |
| 429 | `contact.tooManyMessages` | — |
| 502 | `contact.sendFailed` (no SMTP details for the client) | — |

Order: validate fields → verify the captcha → mark it as used → limits → send. Never 401 (the frontend logs out on 401).

### Frontend interfaces

- `frontend/src/app/core/public-config.service.ts`: `PublicConfigService` with `load(): Promise<PublicConfig>` (one
  request, cached; error → both `false`). `PublicConfig { landingPage: boolean; contactForm: boolean }` in
  `core/models/public-config.ts`; API service `core/api/public-config.api.ts`.
- `frontend/src/app/features/landing/contact-form/contact-form.ts`: component `ContactForm`, selector
  `app-contact-form`, input `initialType: 'feedback' | 'login'` (default `'feedback'`; the user can change the type).
- `/?contact=login#contact` opens the landing page at the form with the type "Request a login". The section on the
  landing page has the id `contact`.
- Images: `/landing/<name>.avif` and `.webp`; names: `hero` (1920×1200), `blocks`, `center-photo`, `grid`, `masonry`,
  `photo-heap`, `text` (1600×1131), `borders`, `colour-tone` (1600×1600).

## Context for a new agent

- **Key files:** `backend/internal/config/config.go` (variables), `backend/internal/app/app.go` (wiring),
  `backend/internal/httpapi/` (`Module`, `Router`, `ReadJSON`, `WriteJSON`), `backend/internal/apperr/` (error keys),
  `backend/internal/auth/loginlimit.go` (`ClientIP`, pattern for an in-memory limiter),
  `frontend/src/app/app.routes.ts`, `frontend/src/app/core/auth.guard.ts`, `frontend/src/app/features/login/`,
  `frontend/src/app/shared/error-texts.ts`, `frontend/src/locale/messages.de.json`.
- **Images:** originals in `doc/demo-photos/*.jpg`; converted with ImageMagick, `cwebp -q 80`, `avifenc -q 60` to
  `frontend/public/landing/` (2.9 MB).
- **Libraries (approved 2026-12-27):** npm `altcha` 3.9.2 (MIT, dependency `hash-wasm`), Go
  `github.com/altcha-org/altcha-lib-go/v2` v2.5.0 (MIT, dependency `golang.org/x/crypto`; v2.0.0–v2.3.0 are retracted
  because they can accept unverified solutions).
- **ALTCHA facts:** `VerifySolution` checks expiry, signature and solution, but keeps no state: reuse protection is our
  task. It returns `Verified` in the result, and `error == nil` does not mean "verified". Challenge parameters are
  signed (HMAC over canonical JSON). `expiresAt` is in Unix seconds. The widget needs a secure context (HTTPS or
  `localhost`), and uses the attribute `challenge` for the URL.
- **SMTP facts:** Go `net/smtp` is frozen but sufficient. Implicit TLS needs `tls.Dial` + `smtp.NewClient`.
- **Commands:** `cd backend && gofmt -l . && go build ./... && go vet ./...`; `cd frontend && npx ng build`;
  `cd frontend && npx ng extract-i18n --format json --output-path src/locale`; desktop:
  `cd backend && go build -tags desktop ./... && go vet -tags desktop ./...` (macOS host).
- **Test mail server:** `docker run --rm -p 1025:1025 -p 8025:8025 axllent/mailpit`, web UI http://localhost:8025.
- **External references:** https://github.com/altcha-org/altcha-lib-go, https://altcha.org/docs/integration/widget.md,
  https://altcha.org/docs/integration/security-recommendations/, https://pkg.go.dev/net/smtp

## Decision log

- **Visibility:** off by default, environment variable enables it. *Rationale:* private installations must not
  advertise the project. Rejected: on by default, admin setting (configuration in two places), always on.
- **No SMTP:** the page is shown without the form. Rejected: stop the start; mailto link (visible to spam bots).
- **URL:** `/`; signed-in users go to `/collages`; deep links without a session go to `/login?returnUrl=...`; logout
  goes to `/login` as before. Rejected: `/welcome`; landing page after logout.
- **Form:** one form with a type. Rejected: all fields mandatory; two forms.
- **Storage:** mail only, during the request. *Rationale:* no personal data in the DB. Rejected: DB table; user
  creation from a request.
- **Captcha:** ALTCHA widget + official Go library. Rejected: own verification code; own proof of work.
- **Captcha key:** random at each start, not from `COLLAGEOMAT_SECRET`. *Rationale:* the list of used captchas is in
  memory, so old solutions must not be valid after a restart. Challenges expire after 20 minutes.
- **SMTP TLS:** explicit mode variable, no fallback to plain text. Rejected: STARTTLS only; derive from the port.
- **Limits:** 5 messages per hour per client IP, 50 per day for the server, in memory, constants in the code. They
  count only requests with a valid captcha. Rejected: per IP only; captcha only.
- **Failed mail:** 502, the typed text stays in the form, a new captcha is necessary. The server logs the error, but
  no message content and no visitor address.
- **Mail headers:** the visitor address goes only into `Reply-To`, `From` is `COLLAGEOMAT_SMTP_FROM` (SPF/DMARC).
- **Images:** all 8 examples and the hero, AVIF + WebP, embedded. Rejected: load from GitHub (privacy).
- **Photo rights:** the example photos come from Lorem Picsum (https://picsum.photos/), which uses Unsplash photos: the
  page shows a credit. The hero is the copyright of the developer (text in the image).
- **Login page:** the fixed text with the developer's email address is removed. If the form is active, the login page
  shows a link "Request a login"; else no contact text.
- **Layout:** full-width hero with a dark overlay. Rejected: text and image side by side.
- **Implementation:** all steps by parallel sub-agents, without review stops; the developer tests at the end.

## Page content (English source, approved)

- **Header:** icon, "Collage-o-mat", link GitHub, button "Sign in".
- **Hero:** "Your photos. Your server. Your collage." / "Collage-o-mat is a self-hosted web app to make photo collages
  and export them as PNG or JPG." / buttons "Sign in", "Request a login" (only with the form).
- **Features (8 cards with icon):** Import: Immich, Synology Photos, Google Photos or upload — Arrange: grid, center,
  blocks, masonry, heap or free — Borders: colour, Polaroid, photo corners — Crop and adjust: zoom, rotate, brightness,
  contrast, tint — Text: 16 fonts, photo-filled letters — Snap grid and helper lines — Export: PNG / JPG in print
  resolution — Self-hosted: one binary or Docker image, passkey login.
- **Examples:** captions Blocks, Borders, Center photo, Grid, Masonry, Photo heap, Text, Colour tone; click = large
  view. Credit: "Photos in the examples: Unsplash, via Lorem Picsum" (links).
- **Get it:** repository https://github.com/bylexus/collage-o-mat; releases
  https://github.com/bylexus/collage-o-mat/releases (desktop apps for macOS, Windows, Linux).
- **Contact:** the form and the privacy note "Your details are sent by email to the operator of this site and are used
  only to answer your message. This app does not store them."
- **Footer:** `app-copyright-notice`.

## Testing strategy

No automated tests (project rule). Build checks per step, manual test by the developer at the end.

## Steps

### Step 1 — Backend configuration and public config route
- **Status:** in progress (implemented 2026-12-27, waits for the test of the developer)
- **What:** variables, validation, warnings, `GET /api/public-config`.
- **Acceptance criteria:** `curl localhost:8080/api/public-config` shows the correct values; an incomplete SMTP
  configuration stops the start.
- **Notes:** `config/smtp.go`, package `publicconfig`, `newPublicModules` in `app.go`. An invalid SMTP configuration also stops
  the CLI commands, because they use the same `config.FromEnv`.

### Step 2 — Landing page without the form
- **Status:** in progress (implemented 2026-12-27, waits for the test of the developer)
- **What:** public config service, guard, route, page, images, German texts.
- **Acceptance criteria:** page in both languages, desktop and mobile; switch off = login page as before; deep links
  and logout go to `/login`.
- **Notes:** `core/public-config.service.ts`, `landingGuard`, `features/landing/`. The hero always shows "© Alexander Schenkel",
  because cropping can hide the text in the image. Unknown paths go to the landing page if it is enabled.

### Step 3 — Contact backend
- **Status:** in progress (implemented 2026-12-27, waits for the test of the developer)
- **What:** package `contact` (challenge, verification, single use, limits, SMTP).
- **Acceptance criteria:** the mail arrives in Mailpit; a captcha cannot be used twice; limits give 429.
- **Notes:** Package `contact`, address check in `mailaddr`. PBKDF2 cost 5000, secret counter 5000–10000 (about 1–2 s on a fast
  laptop). A failed send counts in the limits. Addresses must be ASCII. SMTP login: AUTH PLAIN only.

### Step 4 — Contact form and login page link
- **Status:** in progress (implemented 2026-12-27, waits for the test of the developer)
- **What:** `ContactForm` with the ALTCHA widget, error texts, link on the login page.
- **Acceptance criteria:** full test in the browser with Mailpit, both types, both languages.
- **Notes:** `ContactForm` with public method `selectType()`: the landing page calls it when the visitor clicks "Request a login",
  so the type is also correct after a manual change. The login page has the link "Request a login".

### Step 5 — Documentation
- **Status:** in progress (implemented 2026-12-27, waits for the test of the developer)
- **What:** `README.md`, `doc/architecture.md`, `doc/development.md`, `doc/deployment.md`.
- **Acceptance criteria:** the documentation agrees with the code.
- **Notes:** All four files, compared with the code. Tested by the agents: real backend, ALTCHA widget and Mailpit in headless Chrome
  (login request 204, SMTP failure 502 with kept text, page off).

## Open questions

None.

## Current state / Next action

All steps are implemented, nothing is committed. Next: test by the developer (steps: `doc/development.md`, section
"Landing page and contact form"). The dev container needs `make install` first (new npm package `altcha`). After the
approval: set the status to done and move this file to `doc/agent-plans/done/`.

# Landing page

**Ticket/Source:** none (rough idea of the developer, 2026-12-24)
**Branch:** none
**Status:** idea (not planned yet)

## Goal

Today, a user who is not signed in sees the login page directly. In the future, this user sees a landing
page first that describes the project. The landing page contains:

- Project description with a nice header image.
- Feature list.
- GitHub links: [repository](https://github.com/bylexus/collage-o-mat) and
  [releases](https://github.com/bylexus/collage-o-mat/releases).
- Examples: some images that the developer makes with Collage-o-mat.
- Form for feedback / to request a login: ALTCHA as captcha, and a small backend route that sends the
  message to an SMTP recipient.

Developer's original wording: "today, the unuauth landing page is the login page directly. I want to start
with a landing page that describes the project: project description with nice header image; feature list;
github link (repo + releases); examples (some images I produce with collageomat); form for feedback /
request a login (using altcha as captcha, small backend route to send to smtp recipient)"

## Facts from the code (2026-12-24)

- `frontend/src/app/app.routes.ts`: `/login` has its own layout; `/` is the `AppShell` behind `authGuard`
  and redirects to `/collages`. Unknown paths redirect to `/`.
- The configuration comes from `COLLAGEOMAT_*` environment variables (`backend/internal/config/config.go`).
  There are no SMTP settings, and the app does not send mail today.
- `backend/internal/auth/loginlimit.go` limits login attempts (possible model for a rate limit of the form).

## Open questions (for the grilling)

1. Collage-o-mat is self-hosted: is the landing page shown on every installation, or can the operator turn
   it off (environment variable or admin setting)? What is the default?
2. Is the form hidden if SMTP is not configured?
3. Form fields: one form with a type (feedback / login request), or two forms? Which fields are mandatory?
4. Is a login request only a mail, or also stored in the DB (for example for the admin section)?
5. ALTCHA: which libraries are approved (frontend widget, Go library), or is the server part written with
   the stdlib? The project rule needs an approval for new libraries.
6. SMTP: which settings (host, port, TLS mode, user, password, sender, recipient), and is the Go stdlib
   `net/smtp` sufficient?
7. Where do the signed-in users go from `/`: directly to `/collages`, as today? Which URL does the landing
   page get?
8. Example images: part of the repository and the binary (size), or loaded from a different location?
9. Languages: English and German, as the rest of the UI?

## To check in the research

- Desktop app (local auth mode): it must not show the landing page.
- Abuse protection of the public route: captcha replay, rate limit, size limits, mail header injection.
- Privacy: the form sends personal data (name, email address) by mail; a privacy note is possibly necessary.

## Related

- [007.2-local-auth-mode.md](done/007.2-local-auth-mode.md): auth mode of the desktop app.
- [admin-section.md](done/admin-section.md): user administration and admin settings.
- [i18n-german.md](done/i18n-german.md): translations.

## Input from the developer

- Header image and example collages.
- Project description and feature list (text, or approval of a proposal).

## Next step

Research the current routing, auth and config code and the ALTCHA documentation, grill the developer
(feature-workflow), then write the detailed plan.

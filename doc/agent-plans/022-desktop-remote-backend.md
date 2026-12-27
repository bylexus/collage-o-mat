# Desktop app: connect to a remote backend

**Ticket/Source:** none (rough idea of the developer, 2026-12-27)
**Branch:** none
**Status:** idea (not planned yet)
**Builds on:** [007-local-desktop-app.md](007-local-desktop-app.md),
[done/007.2-local-auth-mode.md](done/007.2-local-auth-mode.md),
[done/007.3-desktop-webview-integration.md](done/007.3-desktop-webview-integration.md)

## Goal

Today, the desktop app always uses its own local backend and data directory. In the future, the user can connect it to
a remote Collage-o-mat server (e.g. `collageomat.alexi.ch`) through the API. The collages and photos are then on that
server.

Developer's original wording: "connect to remote backend for desktop app: instead of using a local server, connect to a
remote api (e.g. connect to collageomat.alexi.ch via api)"

## Facts from the code (2026-12-27)

- `backend/cmd/collageomat-desktop/main.go` always starts the local app (`app.New` with `auth.ModeDesktop`). The Wails
  asset server passes all requests in-process to its handler; there is no network listener.
- `withDevFrontend` in `backend/cmd/collageomat-desktop/handler.go` already sends requests to another server with
  `httputil.ReverseProxy` (only the frontend, for development). A proxy for `/api` is a possible model.
- The desktop mode has no login (`auth.RequireLocalUser`). A remote server needs a login: session cookie, password or
  passkey.
- Passkeys are bound to the host name of the server (RP ID), but the page in the webview has another origin.
- The frontend gets the mode from `appMode` of `GET /api/auth/me`. A remote server answers `"server"`, but the native
  functions (`/api/desktop/save-file`, `/api/desktop/open-url`) must stay local.
- 007 rejected a pure web wrapper of the remote server: no value compared to a bookmark or PWA.

## Open questions (for the grilling)

1. What is the advantage compared to the browser? (See the rejected web wrapper in 007.)
2. Local or remote: a setting, a selection at the start, or more than one server profile?
3. Technique: embedded frontend with a Go proxy for `/api`, or load the frontend from the remote server?
4. Login: password only, passkey through the system browser, or a new API token? Where is the session stored?
5. Versions: what occurs if the desktop app and the server have different versions?
6. Is a copy of collages between local and remote in scope? Offline use?
7. Google Photos: is it available with a remote server? (See [007.5-desktop-google-photos.md](007.5-desktop-google-photos.md).)
8. Security: HTTPS only? Self-signed certificates?

## Next step

Research the current code, grill the developer (feature-workflow), then write the detailed plan.

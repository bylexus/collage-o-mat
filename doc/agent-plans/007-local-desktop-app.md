# Local desktop app (Wails v3)

**Ticket/Source:** none (idea of the developer, 2026-12-13)
**Branch:** none
**Status:** research done, decision made, detail planning in the sub-plans 007.1–007.4

## Goal

Collage-o-mat runs as a local app on the developer's machine. It must not need a remote server. The
existing web app (Go server + Angular SPA) stays the base; the server deployment (Docker image) stays
available.

## Decision

**Option B1: Wails v3** wraps the existing Go backend and the embedded Angular SPA in one native app with
the OS webview. Decided by the developer on 2026-12-13.

Detail planning (grilling, steps) is done in the sub-plans below. This file documents the research, the
decision and the overall requirements.

## Requirements of the developer (2026-12-13)

- Two variants: **web app** (as today, no changes in behaviour, Docker image) and **desktop app** (Wails v3,
  local data, local server inside the app).
- The desktop app stores its data in the OS app data directory of the current user (OS-agnostic lookup).
- The desktop app has no login: a local user is signed in automatically. The app entry point defines the
  mode (e.g. through an app config struct).
- Desktop builds for Windows, macOS and Linux, each for amd64 and arm64, in addition to the Docker image.
- One `make` command publishes a release: image build + push to the registry, desktop dists, GitHub release.
- Use the current Wails v3 documentation: https://v3.wails.io/

## Sub-plans

Worked on one by one, in this order:

| # | Plan | Content | Status |
|---|---|---|---|
| 007.1 | [007.1-app-entry-points.md](007.1-app-entry-points.md) | Shared wiring package with app config (mode), server entry point unchanged, new Wails desktop entry point, desktop data dir and secret | done |
| 007.2 | [007.2-local-auth-mode.md](007.2-local-auth-mode.md) | Desktop mode: local user, auto-login, no login/logout/password/passkeys, no storage limit; frontend adapts | done |
| 007.3 | [007.3-desktop-webview-integration.md](007.3-desktop-webview-integration.md) | Webview problems: export download, external links / `window.open`, Google Photos off in desktop mode | in progress |
| 007.4 | [007.4-build-and-release.md](007.4-build-and-release.md) | Desktop cross-builds (win/mac/linux × amd64/arm64), packaging, one `make` target for the full release incl. GitHub release | planning |
| 007.5 | [007.5-desktop-google-photos.md](007.5-desktop-google-photos.md) | Google Photos in the desktop app (system browser + loopback OAuth callback); disabled in desktop mode until then. The very last sub-plan | planning |

## Research: options (2026-12-13)

| # | Option | Local, no server | Effort | Result |
|---|---|---|---|---|
| 0 | Run `collageomat serve` locally, open `http://localhost:8080` in the browser (optional: install as PWA) | Yes | Almost none | No real app: no Dock icon (except PWA), server must be started by hand |
| A | Web wrapper (Electron, Tauri, Pake) that loads the remote server | No | Low | Only a browser window with an icon; no value compared to a bookmark or PWA |
| **B1** | **Wails v3**: Go app with native webview, the existing `http.Handler` serves SPA + API inside the app | Yes | Medium | One native binary / `.app` (approx. 10–20 MB), all Go |
| B2 | Tauri 2 + Go binary as "sidecar" process on `localhost` | Yes | Medium | Works, but adds a Rust toolchain and 2 processes |
| B3 | Electron + Go binary as child process | Yes | Medium | Bundles Chromium (150 MB+), best web compatibility (passkeys, downloads, popups) |
| B4 | `webview/webview_go` (small C library), one window on `localhost` | Yes | Low–medium | Very small, few features (no menus, tray, dialogs, updater) |
| C | Rewrite the UI in a Go UI framework (Fyne, Gio) | Yes | Very high | Go has no equivalent of Konva / Angular Material: canvas editor, crop, transforms, export and all dialogs must be written again |

Why B1:

- Wails v3.0.0 is stable (released 2026-10-26); v3.1.0 on 2026-11-01; minor releases now every 2 weeks
  (Wails monthly update, December 2026). Mobile (iOS/Android) is still experimental (not needed).
- `application.Options{Assets: application.AssetOptions{Handler: <http.Handler>}}` takes any
  `http.Handler` (Wails docs "Asset Server", "Using Gin for Routing"). The current router (API + embedded
  SPA) can be used with almost no change.
- Native menus, dialogs, system tray, in-app updater, code signing and installer guides for macOS, Windows
  and Linux (Linux default: GTK4 / WebKitGTK 6.0).
- Frontend and backend stay the same; only a new entry point is needed (e.g. `cmd/collageomat-desktop/`).
- Fallback if webview problems block B1: B3 (Electron + Go child process).

## Known problems to solve (input for the detail planning)

| Item | Problem | Possible fix (not decided) |
|---|---|---|
| Login / sessions | A local single-user app needs no login. Passkeys do not work reliably in embedded webviews (Tauri issue #7926; WKWebView needs app entitlements / associated domains) | "Local mode" with automatic login as one local user |
| Google Photos connector | Google blocks OAuth in embedded webviews (`disallowed_useragent`, RFC 8252). The popup flow and the `popup.closed` handling do not work there | Sign-in in the system browser with a loopback redirect (`http://127.0.0.1:<port>/...`, Google "OAuth 2.0 for Desktop Apps"). The backend must then listen on a real localhost port |
| Session cookie / CSRF | Wails serves from a custom origin (`wails://` / `http://wails.localhost`). `SameSite=Lax` cookie and the JSON content-type CSRF rule must be tested on each OS | Test, or local mode without cookies |
| PNG/JPG export | `<a download>` with a blob URL does not always work in WKWebView / WebView2 | Native "Save as" dialog through a Wails service binding |
| Popups / `window.open` | Webview new-window handling differs per OS (Wails issue #6528: navigation / new-window policies) | Open external URLs with the Wails browser integration (system browser) |
| `CGO_ENABLED=0` rule | Wails needs CGO on macOS and Linux | Separate build target for the desktop binary; server binary and Docker image stay pure Go |
| Data directory | Now `COLLAGEOMAT_DATA_DIR` | OS app data dir, e.g. `~/Library/Application Support/Collage-o-mat` |
| Secret (`COLLAGEOMAT_SECRET`) | Needed for the connector secret encryption | Generate once and store it in the app data dir (or OS keychain) |
| Passkey RP ID / `COLLAGEOMAT_PUBLIC_URL` | Bound to the origin; the webview origin is not a normal host | Disable passkeys in local mode |
| Immich / Synology connectors | No problem: the Go backend calls them directly, as now | – |
| Admin, users, storage quota | Not useful for one local user | Hide in local mode (to decide) |

## Open questions (for the detail planning)

- Target platforms: macOS only, or also Windows / Linux?
- Local mode: single user without login, or keep the login?
- Keep the Google Photos connector in the desktop app?
- Code signing / notarization (Apple developer account) and distribution (DMG, Homebrew, updater)?
- Data exchange between the desktop app and a server instance (export/import of collages)?
- Build in the dev container (Linux) or on the host (macOS needs CGO + Xcode tools)?

## Sources

- Wails v3.0.0 release: https://wails.io/blog/wails-v3-released
- Wails asset server (`AssetOptions.Handler`): https://v3.wails.io/contributing/asset-server
- Wails browser integration: https://wails.io/features/browser/integration
- Wails new-window / navigation policies: https://github.com/wailsapp/wails/issues/6528
- Tauri sidecar: https://v2.tauri.app/develop/sidecar
- Tauri passkeys in webview: https://github.com/tauri-apps/tauri/issues/7926
- Apple passkeys in WKWebView: https://developer.apple.com/documentation/authenticationservices/supporting-passkeys
- Google OAuth for desktop apps: https://developers.google.com/identity/protocols/oauth2/native-app
- Google embedded webview block: https://developers.googleblog.com/upcoming-security-changes-to-googles-oauth-20-authorization-endpoint-in-embedded-webviews
- webview_go: https://github.com/webview/webview_go

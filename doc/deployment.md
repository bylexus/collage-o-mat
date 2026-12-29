# Deployment

Artifacts of a release:

- The prod Docker image, pushed to two registries: `ghcr.io/bylexus/collage-o-mat` (public) and
  `registry.alexi.ch/collageomat/app`. It contains only the Go binary with the embedded SPA, on Alpine. The
  old path `registry.alexi.ch/collageomat` gets no new images: change the image of existing installations.
- The desktop app for macOS, Windows and Linux, as a draft release on GitHub
  (`github.com/bylexus/collage-o-mat`).

Build and publish run on the **macOS host** (not in the dev container).

## Image build (`docker/Dockerfile`)

Multi-stage build from the repo root. Build stages run on `$BUILDPLATFORM` (native, no QEMU); Go
cross-compiles for `$TARGETOS/$TARGETARCH`.

| Stage | Base | Work |
|---|---|---|
| `frontend` | `node:26.13.1-alpine3.24` | `npm ci`, `ng build`, checks exactly one `dist/*/browser` |
| `backend` | `golang:1.27.4-alpine3.24` | Copies the SPA to `internal/web/dist/`, `CGO_ENABLED=0 go build -trimpath -ldflags='-s -w'` |
| runtime | `alpine:3.24.4` | `ca-certificates`, `tzdata`, user/group `collageomat` 10001:10001, binary at `/app/collageomat` |

Runtime defaults: `COLLAGEOMAT_DATA_DIR=/data`, `COLLAGEOMAT_LISTEN=:8080`, `VOLUME /data`, `EXPOSE 8080`,
`ENTRYPOINT ["/app/collageomat"]`, `CMD ["serve"]`.

The build context is filtered by `.dockerignore` (no `.env`, `.git`, `data*`, `bin`, `doc`,
`node_modules`, build output). When you add a top-level file the build needs, check `.dockerignore`.

When you change the Go or Node version, update both `docker/Dockerfile` (pinned tags) and
`docker/Dockerfile.dev`, plus `backend/go.mod` / `.nvmrc` as needed.

## Release flow

```sh
make release VERSION=1.2.0   # set the UI version (app-version.ts), commit only that file, tag "1.2.0"
make publish                 # image, desktop dists, git push + tag, GitHub draft release
```

`make release` does not push and does not build. `make publish` first checks (else it stops before a build
or a push):

- A release tag is exactly at `HEAD` (`git describe --exact-match --tags HEAD`). The version is this tag.
- The working tree is clean (`git status --porcelain` is empty; git-ignored files do not count).
- `gh auth status` and `docker buildx version` are OK.
- Docker is logged in to both registries (`publish-image` checks this too).

Then it runs these targets in this order. A failed step stops the steps after it:

1. `publish-image`: build and push the image to both registries with the tags `latest`, `<git sha>` and
   `<version>`.
2. `desktop-dist`: build the desktop dists into `dist/<version>/`.
3. `publish-github`: `git push origin HEAD`, `git push origin <tag>`, then
   `gh release create <tag> --draft --title <tag> --generate-notes --verify-tag` with the 5 artifacts and
   `SHA256SUMS`.

After `make publish`:

- The GitHub release is a **draft**. Check it and publish it by hand on GitHub
  (`gh release view <tag> --web`).
- If a desktop build fails after step 1, the image with the version tag is already in the registry. Repair
  the cause, then run `make desktop-dist` and `make publish-github` (or `make publish` again: it pushes the
  image again with the same tags).

### Prerequisites on the host

1. macOS with Xcode (or the Xcode Command Line Tools): CGO build for macOS, `lipo`, `codesign`, `hdiutil`.
2. Go 1.27 and Node 26 (e.g. with nvm, `.nvmrc`).
3. `gh auth login` (GitHub CLI, write access to `bylexus/collage-o-mat`).
4. `docker login registry.alexi.ch`.
5. `docker login ghcr.io -u bylexus`, with a GitHub personal access token (classic) with the scope
   `write:packages` as password. See [GitHub container registry](#github-container-registry).
6. A buildx builder that can build multi-platform images (docker-container driver or containerd image
   store). The Makefile uses the current default builder and does not select one. The default OrbStack
   builder (docker driver) cannot build multi-platform.

### Single targets

Makefile variables: `REGISTRY` (default `registry.alexi.ch`), `IMAGE` (`collageomat/app`),
`GHCR_REF` (`ghcr.io/bylexus/collage-o-mat`), `PLATFORMS` (`linux/amd64,linux/arm64`).

| Target | Effect |
|---|---|
| `make image` | Image for the local platform only, loaded into the local Docker (`--load`). Tags `latest`, `<git sha>` |
| `make publish-image` | Image for `linux/amd64` + `linux/arm64`, pushed to both registries (`--push`). Tags `latest`, `<git sha>`, plus `<version>` if a release tag is at `HEAD` |
| `make desktop-spa` | `npm ci` + `ng build` on the host, copy the SPA to `backend/internal/web/dist/` |
| `make desktop-dist-darwin` | macOS universal `Collage-o-mat.app` in a DMG |
| `make desktop-dist-windows` | Windows amd64 + arm64 zips |
| `make desktop-dist-linux` | Linux amd64 + arm64 tar.gz files |
| `make desktop-dist` | All 3 above + `SHA256SUMS` |
| `make publish-github` | Needs a release tag at `HEAD` and all files in `dist/<version>/`. Push the branch and the tag, create the GitHub draft release |

The `desktop-dist*` targets do not need a tag (local test builds). `publish-image` without a tag at `HEAD`
pushes only `latest` and `<git sha>`. The SHA tag is the `HEAD` commit, so uncommitted changes are in the
image but not visible in the tag. Commit first.

Check the pushed image:

```sh
docker buildx imagetools inspect registry.alexi.ch/collageomat/app:latest
docker buildx imagetools inspect ghcr.io/bylexus/collage-o-mat:latest
```

### GitHub container registry

One time setup for `ghcr.io/bylexus/collage-o-mat`:

1. Create a token (classic): <https://github.com/settings/tokens/new?scopes=write:packages>. GitHub Packages
   does not support fine-grained tokens.
2. `docker login ghcr.io -u bylexus` and enter the token as password.
3. Run `make publish-image`. The first push creates the package. It is **private**.
4. On GitHub: profile → *Packages* → `collage-o-mat` → *Package settings* → *Danger Zone* →
   *Change visibility* → *Public*. This cannot be undone. After that, a pull needs no login.

The label `org.opencontainers.image.source` in `docker/Dockerfile` links the package to the repository.

## Desktop dists

All 6 binaries are built on the macOS host with `go build -tags desktop,production` (no Docker, no Wails
Taskfile). The `wails3` CLI v3.1.0 is used only as a build tool (icons, Windows resources). Packaging files
are in `desktop/`, intermediate output in `bin/desktop/`, artifacts in `dist/<version>/` (git-ignored).

| Artifact | OS / arch | Format |
|---|---|---|
| `Collage-o-mat-<ver>-macos-universal.dmg` | macOS 13.0+, amd64 + arm64 (universal) | DMG with `Collage-o-mat.app` (CGO build) |
| `Collage-o-mat-<ver>-windows-amd64.zip` | Windows amd64 | zip with `Collage-o-mat.exe` (no CGO) |
| `Collage-o-mat-<ver>-windows-arm64.zip` | Windows arm64 | zip with `Collage-o-mat.exe` (no CGO) |
| `Collage-o-mat-<ver>-linux-amd64.tar.gz` | Linux amd64 | tar.gz with `collageomat`, `.desktop` file, icon (no CGO, purego) |
| `Collage-o-mat-<ver>-linux-arm64.tar.gz` | Linux arm64 | tar.gz with `collageomat`, `.desktop` file, icon (no CGO, purego) |
| `SHA256SUMS` | — | SHA-256 of the 5 files (`shasum -a 256 -c SHA256SUMS`) |

Version rules:

- `DIST_VERSION`: the tag exactly at `HEAD`, else `git describe --tags --always --dirty` (e.g.
  `0.12.0-6-g09d66f0-dirty`). A leading `v` is removed. It is used in the file names, in `dist/<version>/`
  and in the macOS `Info.plist`.
- Windows version info needs 4 numbers: `x.y.z` of `DIST_VERSION` + the number of commits after the tag
  (else 0). Other suffixes are removed (`0.13.0-rc.1` → `0.13.0.0`). The string `ProductVersion` keeps the
  full version.

Runtime notes:

- macOS: minimum macOS 13.0 (Go 1.27 linker minimum). The app has only an ad-hoc signature, no
  notarization: at the first start, macOS shows a Gatekeeper warning (see README).
- Windows: unsigned (SmartScreen warning at the first start). Needs the WebView2 runtime (preinstalled
  on Windows 10/11).
- Linux: the purego backend is experimental in Wails 3.1. The user needs the GTK4 and WebKitGTK 6.0
  runtime libraries (e.g. Debian 13, Ubuntu 24.04+).

## Run

```sh
docker run -d --name collageomat -p 8080:8080 \
  -e COLLAGEOMAT_SECRET=<long random string> \
  -e COLLAGEOMAT_PUBLIC_URL=https://<your domain> \
  -v collageomat-data:/data \
  ghcr.io/bylexus/collage-o-mat:latest

docker exec -it collageomat /app/collageomat user add --username <name> --admin
docker exec -it collageomat /app/collageomat user passwd --username <name>
docker exec -it collageomat /app/collageomat photos recalc-size --all   # or --username <name>
```

- Put a TLS reverse proxy in front. Set `-e COLLAGEOMAT_COOKIE_SECURE=false` only for plain HTTP, else
  login does not work.
- The import of a [collage package](architecture.md#collage-package) sends chunks of 2 MiB
  (`COLLAGEOMAT_IMPORT_CHUNK_MB`). The proxy must allow request bodies of this size, else the import fails with 413
  (nginx: `client_max_body_size`, default 1 MB). If you cannot change the proxy, set the chunk size to `1`. Photo
  uploads need up to 50 MiB. The last request of the import can take some seconds for a large package, and
  longer if it must wait (max. 3 imports run at the same time): the read timeout of the proxy must allow this.
- `<DATA_DIR>/tmp` needs up to 2 GiB of free space for each open package import (max. 2 per user), in addition to
  the space of the imported photos. It does not need a backup.
- The app sends a `Content-Security-Policy` header. Other pages cannot show the app in an iframe, and a proxy must not add
  scripts to the pages.
- `COLLAGEOMAT_SECRET` must stay the same for the life of the data. A new secret makes stored connector
  API keys unreadable (the user must enter them again).
- Set `COLLAGEOMAT_PUBLIC_URL` to the URL that the users open in the browser (`scheme://host[:port]`, no
  path). It sets the RP ID (the host name) and the allowed origin of the passkeys. Without it, the dev
  default (`localhost`) applies and the log shows a warning: passkeys then do not work on the real
  domain. WebAuthn needs HTTPS (except on `localhost`).
- Passkeys are bound to the RP ID. The default RP ID is the host name of `COLLAGEOMAT_PUBLIC_URL`;
  `COLLAGEOMAT_WEBAUTHN_RP_ID` can set a parent domain of it. See
  [Move to another address](#move-to-another-address).
- The container runs as uid/gid 10001. A named volume works directly. For a bind mount on a Linux host,
  run `chown 10001:10001 <dir>` first.
- All environment variables: [development.md](development.md#environment-variables).

Local test of the prod image (data in `data-prod/`, never commit it):

```sh
make image
docker run --rm -p 8080:8080 -e COLLAGEOMAT_SECRET=x -e COLLAGEOMAT_COOKIE_SECURE=false \
  -v "$PWD/data-prod:/data" registry.alexi.ch/collageomat/app:latest
```

## Move to another address

Keep the data directory and `COLLAGEOMAT_SECRET`, and set `COLLAGEOMAT_PUBLIC_URL` to the new URL. A new
host name has these effects:

- **Session:** the session cookie belongs to the old host. All users must sign in again.
- **Passkeys:** they are bound to the RP ID.
  - If the new host is the old host or a subdomain of it (e.g. `example.com` → `app.example.com`), set
    `COLLAGEOMAT_WEBAUTHN_RP_ID` to the old host (`example.com`). The existing passkeys stay valid. Keep
    this value as long as these passkeys are in use. The RP ID that was set before (if any) can also stay,
    if the new host is equal to it or a subdomain of it.
  - For all other hosts, the existing passkeys are unusable: the users must sign in with the password and
    add new passkeys. A passkey-only user has no password; recover the account with
    `docker exec -it collageomat /app/collageomat user passwd --username <name>` or with "new password" in
    the admin user management. Both set a new password and turn the password login on again.
- **Google Photos:** each connector stores its redirect URI. Each user must add
  `https://<new host>/api/googlephotos/oauth/callback` to the OAuth client in the Google Cloud console and
  update the connector.

`COLLAGEOMAT_WEBAUTHN_RP_ID` must be the host of `COLLAGEOMAT_PUBLIC_URL` or a parent domain of it with at
least 2 labels, without scheme, port or path. It needs `COLLAGEOMAT_PUBLIC_URL`. An invalid value stops the
start. Do not use a public suffix (e.g. `co.uk`): the server does not detect it, but browsers reject it.

## Upgrade

1. `docker pull ghcr.io/bylexus/collage-o-mat:latest` (or a version or SHA tag). Installations with the
   old image path `registry.alexi.ch/collageomat` must change to this path.
2. Recreate the container with the same volume and secret.
3. The database schema is migrated at start (GORM `AutoMigrate`). Make a backup of the data volume
   (`collageomat.db` + `photos/` + `thumbs/`) before an upgrade; there is no down-migration.

Version notes:

- **Storage quota (first version with `photos.size_bytes`):** after the update, run once:

  ```sh
  docker exec -it collageomat /app/collageomat photos recalc-size --all
  ```

  It sets the size of all existing photos from the files on disk. Until then, old photos count as 0 bytes
  in the storage limit. It may run while the server runs.
- **Collage data in the storage limit (first version with `collages.content_bytes`):** the texts, shapes and settings also
  count to the storage of a user. The server fills the values at the first start; no command is necessary. The used
  storage of all users increases a little.

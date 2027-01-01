# Collage-o-mat

A Photo collage web app inspired by CollageIt! Pro, in Go / Angular.

![Main screen screenshot](doc/screens/main-screen.jpg)

<p>
  <a href="doc/screens/example-center-photo.jpg"><img src="doc/screens/example-center-photo.jpg" alt="Example collage: large photo in the centre, surrounded by smaller photos" width="32%"></a>
  <a href="doc/screens/example-photo-heap.jpg"><img src="doc/screens/example-photo-heap.jpg" alt="Example collage: heap of rotated Polaroid photos" width="32%"></a>
  <a href="doc/screens/example-shapes.jpg"><img src="doc/screens/example-shapes.jpg" alt="Example collage: photos with geometric shapes" width="32%"></a>
</p>

## Features

* **Import photos** (Immich, Synology and Google Photos in preview or original size) from:
  * [**Immich**](https://immich.app/) server albums ([setup](#connect-an-immich-server))
  * [**Synology Photos**](https://www.synology.com/dsm/feature/photos) (DSM 7 or newer): albums, folders, albums shared with the account, Shared Space ([setup](#connect-a-synology-photos-nas))
  * [**Google Photos**](https://photos.google.com/): selection in the Google Photos picker, own Google OAuth client ([setup](#connect-google-photos))
  * local files (upload)
* Page presets (A5, A4, A3, Letter, 30 × 30 cm) or custom size, DPI setting
* **Arrange photos automatically** in several modes (grid, center mode, random heap, masonry, blocks, free placement)
* Center mode with three layouts around the centre photo: blocks (varied cuts, little crop), masonry, grid (rows / columns per area)
* Settings dialog per arrangement mode, quick re-roll with the same settings
* Random photo order for grid and center mode
* Swap two photos, set the centre photo
* Background (color, linear or radial gradient with adjustable position, image)
* **Photo borders** for all photos or per photo: colour border, Polaroid card (600 / i-Type, Go, Spectra formats, scaled to the frame), photo corners (album-style triangles)
* **Gradient fills** (linear, radial) for colour borders, Polaroid cards and texts, with an opacity per colour
* Border margins, paddings
* Free placement, rotation and resize; the resize can keep the aspect ratio (Shift) or make a square / circle (Cmd / Ctrl)
* **Duplicate** photos, texts and shapes with one click or Ctrl / Cmd + D
* **Crop photos inside their frame**: pan, zoom, free rotation with a helper grid (e.g. to level a tilted horizon), 90° turns, horizontal and vertical mirror
* Photo adjustments (non-destructive): brightness, contrast, colour tint (e.g. sepia, greyscale)
* Display lengths in mm or px
* **Magnetic snap grid** to align photos, texts and shapes
* **Object snapping**: photos, texts and shapes snap to the edges of each other and of the page while you move or resize them, and to their centres while you move them
* **Helper lines** (vertical, horizontal) as snap targets: drag them or set an exact position; they also snap to photos, texts and the page; photos snap with their border or, as an option, with the visible photo inside it
* **Text elements** with 16 bundled fonts
* **Photo-filled text**: the letters show a photo of the collage (text as a mask), with zoom, position, opacity and photo blur
* **Geometric shapes**: ovals, polygons, stars and hearts, filled with a colour, a gradient or a photo, with border, shadow and background blur
* **Touch gestures and tablet layout**: move and zoom the view and rotate elements with two fingers, side panel that you can hide
* Undo/redo and auto-save
* **Collage list with thumbnails**: card grid with a preview image per collage, updated automatically while you edit; sort by title or last change
* Duplicate a collage (full, independent copy with all photos and texts)
* Export final image to png, jpg
* **Collage packages**: export a complete collage with all photos as one `.collageomat` file and import it on another instance (or in the desktop app)
* **Storage quota per user**: server-wide default (2 GB) set by the admin, own limit per user; usage shown in the admin user list, on the profile page and per collage
* **Passkey login** (WebAuthn): sign in with a passkey instead of the password, with or without the username; manage passkeys in the profile; optional "passkey only" mode per user (password login disabled, recovery with `user passwd` or by an admin)
* **single-binary server**: just deploy one single binary to your server / container!

## Deploy

The app is one Docker image. All data (SQLite database, photos) is in the volume `/data`.

### Start a local instance

You need only Docker. Start the container and create the first user (the command asks for a password):

```sh
docker run -d --name collageomat -p 8080:8080 \
  -e COLLAGEOMAT_SECRET=change-me-to-a-long-random-string \
  -e COLLAGEOMAT_COOKIE_SECURE=false \
  -v collageomat-data:/data \
  ghcr.io/bylexus/collage-o-mat:latest
docker exec -it collageomat /app/collageomat user add --username alex --admin
```

Then open http://localhost:8080 and sign in.

### Run on a server

Use HTTPS (reverse proxy), set the public URL and do not set `COLLAGEOMAT_COOKIE_SECURE`:

```sh
docker run -d --name collageomat -p 8080:8080 \
  -e COLLAGEOMAT_SECRET=<secret> \
  -e COLLAGEOMAT_PUBLIC_URL=https://collage.example.com \
  -v collageomat-data:/data \
  ghcr.io/bylexus/collage-o-mat:latest
docker exec -it collageomat /app/collageomat user add --username alex --admin
```

The container runs as uid/gid 10001. For a bind mount on a Linux host, `chown 10001:10001 <dir>` first.

The public image is `ghcr.io/bylexus/collage-o-mat`. 

Upgrade, backup and move to another address: see [doc/deployment.md](doc/deployment.md).

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `COLLAGEOMAT_SECRET` | — (required) | Key for the encrypted connector API keys and passwords. Do not change it later. |
| `COLLAGEOMAT_DATA_DIR` | `/data` | SQLite database and photos |
| `COLLAGEOMAT_LISTEN` | `:8080` | Listen address |
| `COLLAGEOMAT_COOKIE_SECURE` | `true` | Set `false` only without HTTPS |
| `COLLAGEOMAT_COOKIE_NAME` | `collageomat_session` | Name of the session cookie |
| `COLLAGEOMAT_PUBLIC_URL` | — (dev default) | Public URL of the app (`scheme://host[:port]`, no path), e.g. `https://collage.example.com`. Passkeys are bound to its host name (see `COLLAGEOMAT_WEBAUTHN_RP_ID`). Not set: passkeys work only on `http://localhost:4200` and `http://localhost:8080` (warning in the log). |
| `COLLAGEOMAT_WEBAUTHN_RP_ID` | host of the public URL | RP ID of the passkeys: the host of `COLLAGEOMAT_PUBLIC_URL` or a parent domain of it. Set it to keep the passkeys after a move to a subdomain ([doc/deployment.md](doc/deployment.md#move-to-another-address)). |
| `COLLAGEOMAT_IMPORT_CHUNK_MB` | `2` | Size of the upload chunks of the collage package import in MiB (1 to 100). A reverse proxy must allow request bodies of this size. |

### Passkeys

Passkeys need HTTPS (except on `localhost`) and a host name (an IP address does not work). A user in
"passkey only" mode who lost all passkeys gets the password login back with
`docker exec -it collageomat /app/collageomat user passwd --username <name>` or a new password set by an
admin.

## Desktop app

Collage-o-mat is also available as a desktop app for macOS, Windows and Linux. Download it from the
[GitHub releases](https://github.com/bylexus/collage-o-mat/releases).

* The desktop app is for **one local user**: no login, no server. Immich and Synology connectors and
  local uploads work as in the web app. **Google Photos is not available** in the desktop app yet.
* The data (database, photos) is stored in the user config directory of the OS:
  * macOS: `~/Library/Application Support/Collage-o-mat`
  * Windows: `%AppData%\Collage-o-mat`
  * Linux: `~/.config/Collage-o-mat`
* The apps are not signed by Apple or Microsoft. The OS shows a warning at the first start (see below).

**macOS** (13.0 or newer, Intel and Apple Silicon): `Collage-o-mat-<version>-macos-universal.dmg`

1. Open the DMG and drag *Collage-o-mat* to *Applications*.
2. Start the app. macOS blocks it at the first start. Go to *System Settings → Privacy & Security* and
   click *Open Anyway*. Or remove the quarantine flag in a terminal:

   ```sh
   xattr -dr com.apple.quarantine /Applications/Collage-o-mat.app
   ```

**Windows** (amd64 or arm64): `Collage-o-mat-<version>-windows-<arch>.zip`

1. Unzip the file and start `Collage-o-mat.exe`.
2. If SmartScreen shows "Windows protected your PC", click *More info → Run anyway*.
3. The app needs the Microsoft Edge WebView2 runtime (preinstalled on Windows 10 and 11).

**Linux** (amd64 or arm64): `Collage-o-mat-<version>-linux-<arch>.tar.gz`

1. Unpack the file (`tar xzf Collage-o-mat-<version>-linux-<arch>.tar.gz`) and start `collageomat`.
2. The app needs GTK4 and WebKitGTK 6.0, e.g. on Debian 13 / Ubuntu 24.04 or newer:

   ```sh
   sudo apt install libgtk-4-1 libwebkitgtk-6.0-4
   ```

## Development

Requirements: Docker (with compose), `make`. All tools (Go 1.27, Node 26) run in the dev container.

On the host:

```sh
make dev-up      # build and start the dev container
make dev-shell   # open a shell in the dev container
make dev-down    # stop and remove the dev container
```

In the dev container (`/workspace`):

```sh
make install                         # npm ci + go mod download (first time, after dependency changes)
make user-add USERNAME=alex ADMIN=1  # create a user (password prompt); make user-passwd USERNAME=alex
make backend-run                     # Go backend on :8080
make frontend-serve                  # Angular dev server on :4200, proxies /api to :8080
```

Run `backend-run` and `frontend-serve` in two shells, then open http://localhost:4200.

`make build` builds the frontend, embeds it in the Go binary and writes `bin/collageomat`
(`./bin/collageomat serve` serves the app on http://localhost:8080).

The dev container sets the environment variables. Data (SQLite database, photos) is stored in `data/`.
`make` without a target lists all targets.

### Build and publish the image

The prod image (`docker/Dockerfile`) is one Alpine image with the Go binary and the embedded frontend.
Build it on the host:

```sh
make image           # build for the local platform, tags registry.alexi.ch/collageomat/app:latest and :<git sha>
make publish-image   # build linux/amd64 + linux/arm64 and push to both registries (latest, <git sha>, <version> if HEAD is tagged)
```

`make publish-image` needs `docker login` for `registry.alexi.ch` and `ghcr.io`, and a buildx builder that can build
multi-platform images (docker-container driver or containerd image store). The Makefile does not select a
builder. A full release (`make release VERSION=x.y.z`, then `make publish`: image, desktop apps, GitHub
draft release) is described in [doc/deployment.md](doc/deployment.md).

### Landing page

The public landing page (https://collageomat.alexi.ch) is not part of this app. It is a separate app on the
orphan branch `site`. Never merge this branch.

## Connectors

### Connect an [Immich](https://immich.app/) server

Collageomat can directly import photos from Immich albums. You define an Immich Connector in Collageomat and 
provide the Immich server URL and an API key.

The API Key needs the following permissions:

`asset.read`, `asset.download`, `asset.view`, `album.read`

### Connect a Synology Photos NAS

Collageomat can import photos from **Synology Photos on DSM 7 or newer** (Photo Station / DSM 6 is not
supported). You define a Synology Connector in Collageomat and provide the NAS URL (e.g.
`https://nas.example.com:5001`), an account and its password. Collageomat shows the albums and folders of
the account's **Personal Space**, the albums that other NAS users shared with the account (tab
"Shared with me") and the folders of the **Shared Space** (tab "Shared Space").

* DSM has no API keys: the connector logs in with account + password. 2-factor authentication is not
  supported.
* Use a **dedicated, read-only NAS account** without 2FA that has access to Synology Photos only.
* The "Shared Space" tab is shown only if the account has access to the Shared Space. The NAS admin must
  enable the Shared Space in Synology Photos and give the account access to it.
* For a self-signed certificate, the connector has the option "Skip TLS certificate verification".

### Connect Google Photos

Collageomat can import photos from your Google Photos library. Google does not let third-party apps browse
a library any more. You select the photos in Google's own **Google Photos picker** page:

1. In the editor, select *Import → <your Google Photos connector>* and click *Open Google Photos*.
2. A popup window opens. Sign in to Google (only when needed, see below) and select the photos.
3. Click *Done*. The popup closes, and Collageomat shows the selected photos. Select *Pick more photos* to
   add more, then import them in preview size (long edge 2048 px) or original size.

Collageomat does not store a Google token. Each import starts with a Google sign-in in the popup. If you
gave consent before and use only one Google account in the browser, Google forwards you at once. The
access token stays in the server memory for 30 minutes, so more imports in that time need no sign-in.

#### Create a Google OAuth client

Google requires a registered app (OAuth client) for each installation. Each Collageomat user creates an
own client in an own (free) Google Cloud project and enters it in the connector. You do this one time.

1. Open the [Google Cloud Console](https://console.cloud.google.com/) with your Google account and create
   a new project (e.g. "Collageomat").
2. **Enable the API:** go to *APIs & Services → Library*, search for **"Google Photos Picker API"** and
   click *Enable*. (Do not use the "Google Picker API" — that is a different API.)
3. **Configure the consent screen:** go to *Google Auth Platform* (*APIs & Services → OAuth consent
   screen*) and click *Get started*:
   * *App information:* app name (e.g. "Collageomat"), your e-mail as support e-mail.
   * *Audience:* **External**.
   * *Contact information:* your e-mail. Accept the policy and click *Create*.
4. **Add yourself as test user:** in *Google Auth Platform → Audience*, keep the publishing status
   **Testing** and add your Google account (the one with your photos) under *Test users*. Only test users
   can sign in (max. 100).
5. **Add the scope:** in *Google Auth Platform → Data Access*, click *Add or remove scopes* and add
   `https://www.googleapis.com/auth/photospicker.mediaitems.readonly` (filter for "photospicker"). Click
   *Save*.
6. **Create the client:** in *Google Auth Platform → Clients*, click *Create client*:
   * *Application type:* **Web application**, name e.g. "Collageomat".
   * *Authorized JavaScript origins:* leave empty.
   * *Authorized redirect URIs:* add the **redirect URI** that the Collageomat connector form shows, e.g.
     `https://collage.example.com/api/googlephotos/oauth/callback`. It must match exactly (scheme, host,
     port, path).
   * Click *Create* and copy the **Client ID** and the **Client secret**. Keep the secret safe.
7. In Collageomat, go to *Connectors → Add connector → Google Photos* and enter the client ID
   and the client secret. Click *Test* to check them.

Notes:

* **Redirect URI:** Google accepts only `https://` URIs, except `http://localhost`. If you open
  Collageomat with a different address (another host name or port), add that redirect URI in Google too
  and save the connector again from that address.
* **Testing status:** Google shows the warning "Google hasn't verified this app". This is normal for your
  own app: click *Continue*. In the Testing status, Google asks for your consent again after 7 days. You do
  not need to publish or verify the app.
* **Popups:** allow popups for Collageomat in the browser, or the picker cannot open.
* **Videos** cannot be imported; selected videos are skipped. One selection can have up to 2000 items.
* The selected photos stay available for about 1 hour (Google limit). After that, select them again.

## Acknowledgements

Example photos:

* either my own (© Alexander Schenkel)
* or from Lorem Picsum: <https://picsum.photos/>

## License

The source code is under the [MIT License](LICENSE).

**The photos are not covered by the MIT License.** This applies to all images that show photos or collages:
`doc/screens/` and `frontend/public/login-screen*`.

* My own photos: © Alexander Schenkel, all rights reserved.
* Photos from Lorem Picsum: the rights stay with the photographers ([Unsplash License](https://unsplash.com/license)).

Third-party libraries and fonts keep their own licenses.

# Collage-o-mat site

The landing page of [Collage-o-mat](https://github.com/bylexus/collage-o-mat) at
`https://collageomat.alexi.ch`: a small Go web app with static HTML pages (English and German) and a contact
form (feedback and login requests) that sends each message by email and stores nothing. The app is at
`https://app.collageomat.alexi.ch`.

## This branch

`site` is an **orphan branch**: it has no common history with `main`. **Never merge it into `main`** (and never
merge `main` into it). The app is on `main`. To have both at the same time, use a second worktree:

```sh
git worktree add ../collage-o-mat-site site
```

## Requirements

- Go 1.27.3 or newer
- `make`
- Docker with compose and buildx (Mailpit, image)
- Only to change images: ImageMagick, `cwebp`, `avifenc`

No Node: all scripts and styles are files in the repository.

## Run locally

With Go on the host and Mailpit in Docker:

```sh
make mail-up     # Mailpit: SMTP on localhost:1025, mails on http://localhost:8025
make run         # site on http://localhost:8090
make mail-down
```

Complete test with the built image:

```sh
docker compose up --build    # site on http://localhost:8090, mails on http://localhost:8025
docker compose down
```

The ports 8080 and 4200 are left free for the app. Other host ports: set `SITE_PORT`, `MAIL_SMTP_PORT`,
`MAIL_UI_PORT`, e.g. `make run SITE_PORT=9000` or `SITE_PORT=9000 docker compose up --build`.

The pages, texts and static files are embedded in the binary: restart `make run` (or build the image again)
after a change.

`make` without a target lists all targets. `make check` runs `gofmt` (check only), `go vet` and `go build`;
`make build` writes `bin/collageomat-site`. There are no automated tests.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `SITE_LISTEN` | `:8080` | Listen address |
| `SITE_SMTP_HOST` | — (required) | Mail server: host name or IP address |
| `SITE_SMTP_FROM` | — (required) | Sender, a plain ASCII address (not `Name <address>`) |
| `SITE_SMTP_TO` | — (required) | Recipient of the messages, a plain ASCII address |
| `SITE_SMTP_TLS` | `starttls` | `starttls`, `tls` (TLS from the first byte) or `none` (plain text) |
| `SITE_SMTP_PORT` | `587` / `465` / `25` | Depends on `SITE_SMTP_TLS`: `starttls` / `tls` / `none` |
| `SITE_SMTP_USER` | — | SMTP login (AUTH PLAIN only) |
| `SITE_SMTP_PASSWORD` | — | Set together with `SITE_SMTP_USER` |

The site does not start if a required variable is missing or a value is invalid. A login with
`SITE_SMTP_TLS=none` is allowed only for `localhost`. With `starttls` there is no fallback to plain text.

The public addresses of the site and of the app are constants in `internal/page/page.go`.

## Routes

| Route | Result |
|---|---|
| `GET /` | English page, or `302` to `/de/` (see [Languages](#languages)) |
| `GET /de/` | German page; `/de` redirects (`301`) to it |
| `GET /static/…` | Embedded files. With the current content hash in `?v=`: cached for one year, else one hour |
| `GET /robots.txt`, `/sitemap.xml`, `/favicon.ico` | For search engines and browsers |
| `GET /healthz` | `200`, for health checks (not logged) |
| `GET /api/contact/challenge` | Captcha challenge (ALTCHA) |
| `POST /api/contact` | Send a message (JSON); `204` on success |
| Other paths | `404` page with links to the site and the app; below `/api/` a JSON `404` |

Contact form limits: name 100, email 254, message 5000 characters; 5 messages per client address per hour and
50 in total per 24 hours; a captcha is valid for 20 minutes and only one time.

## Languages

On `/`, in this order:

1. `/?lang=en` or `/?lang=de` (the language link): sets the cookie `lang` (1 year) and redirects to `/` or
   `/de/`. Other query parameters are kept.
2. The cookie `lang`.
3. The `Accept-Language` header: German or English with the higher `q` value. Else English.

`/de/` never redirects. The 404 page follows the cookie and the header.

## Change texts and images

### Texts

All texts are in `web/texts/en.json` and `web/texts/de.json` (German with Swiss spelling: "ss", never "ß").
Always change both. The site does not start if a key is missing or empty in one language, or if a template
uses an unknown key. Keys `error.<errorKey>` are the texts for the errors of the contact API.

The HTML is in `web/templates/`. The lists of examples and features are in `internal/page/page.go`.

### Images

The originals are in `photos/` (not in the image). The site serves the AVIF and WebP files in
`web/static/img/`, named `<name>-<width>.<format>`.

| Original in `photos/` | `<name>` |
|---|---|
| `demo_center Photo.jpg` | `center-photo` |
| `demo_grid.jpg` | `grid` |
| `demo_masonry.jpg` | `masonry` |
| `demo_borders.jpg` | `borders` (square) |
| `demo_tone.jpg` | `colour-tone` (square) |
| `demo_text Fun.jpg` | `text` |
| `demo_photo Heap.jpg` | `photo-heap` |
| `demo_blocks.jpg` | `blocks` |
| `demo_shapes.jpg` | `shapes` |
| `demo_hero.jpg` | `hero`, `hero-portrait`, `og.jpg` |

One example of the gallery (examples with a `Size` need the widths 640, 960, 1200 and 1600 for AVIF):

```sh
name=grid; src=photos/demo_grid.jpg; tmp=$(mktemp -d)
for w in 360 640 960 1600; do
  magick "$src" -resize ${w}x -strip "$tmp/$w.png"
  avifenc -q 60 "$tmp/$w.png" "web/static/img/$name-$w.avif"
done
for w in 640 1600; do cwebp -q 80 "$tmp/$w.png" -o "web/static/img/$name-$w.webp"; done
command rm -rf "$tmp"
```

Also set `Width` and `Height` (of the 1600 px file) in the `examples` list if the aspect ratio changes.

The hero (wide screens) and its portrait cut (narrow screens). The crop removes the copyright line that is
part of the original; the page shows it as text.

```sh
tmp=$(mktemp -d)
magick photos/demo_hero.jpg -crop 1920x1150+0+0 +repage -strip "$tmp/hero.png"
magick photos/demo_hero.jpg -crop 860x1150+614+0 +repage -strip "$tmp/portrait.png"
for w in 960 1440 1920; do
  magick "$tmp/hero.png" -resize ${w}x "$tmp/$w.png"
  avifenc -q 60 "$tmp/$w.png" "web/static/img/hero-$w.avif"
done
for w in 960 1920; do cwebp -q 80 "$tmp/$w.png" -o "web/static/img/hero-$w.webp"; done
for w in 480 860; do
  magick "$tmp/portrait.png" -resize ${w}x "$tmp/p$w.png"
  avifenc -q 60 "$tmp/p$w.png" "web/static/img/hero-portrait-$w.avif"
done
cwebp -q 80 "$tmp/p860.png" -o web/static/img/hero-portrait-860.webp
command rm -rf "$tmp"
```

`web/static/img/og.jpg` (1200 × 630, preview image for shared links) is the hero with a dark gradient at the
bottom, the icon and the name. There is no script for it: make a new one in an image editor.

## Vendored files

| Files | Source | Licence |
|---|---|---|
| `web/static/vendor/altcha/altcha.min.js`, `altcha.css` | npm [`altcha`](https://www.npmjs.com/package/altcha) 3.9.2, `dist/external/` | MIT (`LICENSE.txt` there) |
| `web/static/vendor/altcha/pbkdf2.js` | same package, `dist/workers/` | MIT |
| `web/static/vendor/altcha/de.js` | same package, `dist/i18n/`, changed to Swiss spelling | MIT |
| `web/static/fonts/roboto-latin-{400,500}-normal.woff2` | npm [`@fontsource/roboto`](https://www.npmjs.com/package/@fontsource/roboto) 5.3.0, `files/` | SIL Open Font License 1.1 (`LICENSE.txt` there) |

The **external** build of the ALTCHA widget is necessary: it has its CSS and worker in separate files, so it
works with the Content-Security-Policy of the pages (no inline scripts or styles).

Update, with the new version number:

```sh
tmp=$(mktemp -d)
npm pack altcha@<version> --pack-destination "$tmp" && tar -xzf "$tmp"/altcha-*.tgz -C "$tmp"
p="$tmp/package"; d=web/static/vendor/altcha
cp "$p/dist/external/altcha.min.js" "$p/dist/external/altcha.css" "$p/dist/workers/pbkdf2.js" "$p/LICENSE.txt" "$d/"
cp "$p/dist/i18n/de.js" "$d/de.js"    # then: replace "ß" with "ss" and add the first-line comment again
command rm -rf "$tmp"
```

This needs `npm`. Then test the form (check, send) in both languages, and update the version here. Roboto: the
same with `npm pack @fontsource/roboto@<version>`, files `files/*.woff2` and `LICENSE` (as `LICENSE.txt`).

The only Go dependency is `github.com/altcha-org/altcha-lib-go/v2` (MIT).

## Photo credits

- Hero and preview image: © Alexander Schenkel
- Example collages: photos from [Unsplash](https://unsplash.com/), via [Lorem Picsum](https://picsum.photos/), and own photos, © Alexander Schenkel

## Image

```sh
make image          # local platform, loaded into Docker
make publish-image  # linux/amd64 + linux/arm64, pushed
```

Tags: `registry.alexi.ch/collageomat/site:latest` and `:<git sha>`. The site has no version. The tag is the
commit at `HEAD`, but the content is the working tree: commit first. `make publish-image` needs
`docker login registry.alexi.ch` and a buildx builder that can build multi-platform images.

The image is Alpine with the static binary. It runs as uid/gid 10001, listens on `:8080` and needs no volume.

## Deployment

```sh
docker run -d --name collageomat-site --restart unless-stopped -p 127.0.0.1:8090:8080 \
  -e SITE_SMTP_HOST=<mail server> \
  -e SITE_SMTP_USER=<smtp user> \
  -e SITE_SMTP_PASSWORD=<smtp password> \
  -e SITE_SMTP_FROM=<sender address> \
  -e SITE_SMTP_TO=<your address> \
  registry.alexi.ch/collageomat/site:latest
```

- **SMTP is mandatory:** the site does not start without it.
- **Reverse proxy with TLS:** the contact form works only over HTTPS (except on `localhost`): the browser allows
  the captcha calculation only there.
- **Client address:** the proxy must *append* the client address to `X-Forwarded-For`. The site uses the
  right-most address for the message limit. Else all visitors can share one limit. Without a proxy, a client
  can set the header and avoid the limit.
- The proxy sets `X-Forwarded-Proto: https`, so that the language cookie gets the `Secure` flag.
- **One replica only:** the message limits and the used captchas are in memory. A restart resets them, and open
  forms need a new captcha check.
- **Health check:** `GET /healthz`.
- The log (stdout) has method, path, status and duration of each request, but no client address.

## License

The source code is under the [MIT License](LICENSE).

**The photos are not covered by the MIT License.** This applies to all images that show photos or collages:
`photos/` and `web/static/img/`.

* My own photos: © Alexander Schenkel, all rights reserved.
* Photos from Lorem Picsum: the rights stay with the photographers ([Unsplash License](https://unsplash.com/license)).

The bundled fonts and the ALTCHA widget keep their own licenses ([fonts](web/static/fonts/LICENSE.txt),
[ALTCHA](web/static/vendor/altcha/LICENSE.txt)).

# AGENTS.md

Landing page of Collage-o-mat (`https://collageomat.alexi.ch`) with a contact form. One Go binary with embedded
templates, texts and static files. No database. The app (`https://app.collageomat.alexi.ch`) is on the branch
`main`; this is the orphan branch `site`.

## Stack

- Go 1.27, stdlib `net/http`, `html/template`; only dependency: `github.com/altcha-org/altcha-lib-go/v2`
- Plain CSS and JavaScript, no Node, no framework; vendored: ALTCHA widget, Roboto
- Prod: multi-arch image `registry.alexi.ch/collageomat/site` (`Dockerfile`)

## Repository layout

| Path | Content |
|---|---|
| `main.go` | Start, configuration, graceful shutdown |
| `internal/site/` | Routes, language selection, CSP, static files, robots, sitemap |
| `internal/page/` | Rendering of the pages (once, at start), asset hashes, public URLs |
| `internal/{contact,mailaddr,config,httpx}/` | Contact API (captcha, limits, mail), configuration, HTTP helpers |
| `web/templates/`, `web/texts/`, `web/static/` | HTML templates, texts per language, CSS/JS/images/vendored files |
| `photos/` | Original photos (not in the image) |

## Commands

```sh
make mail-up && make run           # site on :8090, Mailpit UI on :8025
make check                         # gofmt check, go vet, go build
make build                         # bin/collageomat-site
docker compose up --build          # image + Mailpit
make image | make publish-image    # build the image | build amd64+arm64 and push
```

## Rules for agents

- You are a professional software developer. Act as such.
- Do not commit, push or merge unless the developer asks for it in that moment.
- **Never merge this branch into `main`**, and never merge `main` into it.
- Do not add libraries without the developer's approval.
- No automated tests exist. Verify with `make check`, then run the site with Mailpit and give the developer
  manual test steps.
- Always both languages: every text is in `web/texts/en.json` and `de.json`. German uses Swiss spelling
  ("ss", never "ß").
- No inline scripts, inline styles or `style` attributes: the Content-Security-Policy forbids them.
- Never commit secrets (`/.env` is git-ignored).
- If a command or path is blocked by the sandbox, report the exact command/path to the developer.

## Documentation

[README.md](README.md): local run, configuration, routes, languages, texts and images, vendored files,
deployment.

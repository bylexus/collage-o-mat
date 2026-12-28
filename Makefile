# Collage-o-mat site - Makefile.
# Needs Go (run, build, check) and Docker with compose and buildx (mail-*, image, publish-image).
# Note: macOS has GNU Make 3.81 (/usr/bin/make); keep this file compatible with it.

.DEFAULT_GOAL := help

# Local ports, also used by compose.yaml (8080 and 4200 belong to the app dev container).
SITE_PORT      ?= 8090
MAIL_SMTP_PORT ?= 1025
MAIL_UI_PORT   ?= 8025
export SITE_PORT MAIL_SMTP_PORT MAIL_UI_PORT

# Prod image (Dockerfile). No version tags: the site has no version.
REGISTRY  ?= registry.alexi.ch
IMAGE     ?= collageomat/site
IMAGE_REF := $(REGISTRY)/$(IMAGE)
GIT_SHA   := $(shell git rev-parse --verify --quiet --short HEAD 2>/dev/null)
PLATFORMS ?= linux/amd64,linux/arm64
IMAGE_TAGS = -t $(IMAGE_REF):latest -t $(IMAGE_REF):$(GIT_SHA)

.PHONY: help run build check mail-up mail-down image publish-image

help: ## Show this help
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z_-]+:.*## / {printf "  %-16s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

run: ## Run the site on http://localhost:8090 with the local Mailpit (make mail-up first)
	SITE_LISTEN=127.0.0.1:$(SITE_PORT) \
	SITE_SMTP_HOST=localhost SITE_SMTP_PORT=$(MAIL_SMTP_PORT) SITE_SMTP_TLS=none \
	SITE_SMTP_FROM=site@example.com SITE_SMTP_TO=owner@example.com \
	go run .

build: ## Build bin/collageomat-site
	CGO_ENABLED=0 go build -trimpath -o bin/collageomat-site .

check: ## Check gofmt, run go vet and go build
	@out=$$(gofmt -l .) || exit 1; \
	if [ -n "$$out" ]; then echo "gofmt needed:" >&2; echo "$$out" >&2; exit 1; fi
	go vet ./...
	go build ./...

mail-up: ## Start Mailpit (SMTP localhost:1025, web UI http://localhost:8025)
	docker compose up -d mailpit

mail-down: ## Stop and remove the compose containers (Mailpit and the site)
	docker compose down

image: ## Build the image for the local platform and load it (tags latest + git sha)
	@test -n "$(GIT_SHA)" || { echo "no git commit found (git rev-parse --short HEAD)" >&2; exit 1; }
	docker buildx build --load $(IMAGE_TAGS) .

publish-image: ## Build linux/amd64 + linux/arm64 and push (tags latest + git sha)
	@test -n "$(GIT_SHA)" || { echo "no git commit found (git rev-parse --short HEAD)" >&2; exit 1; }
	docker buildx build --platform $(PLATFORMS) $(IMAGE_TAGS) --push .

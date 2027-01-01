# Collage-o-mat - central Makefile.
# Host targets: dev-up, dev-shell, dev-down, image, release, publish, publish-image, publish-github,
# desktop-run, desktop-spa, desktop-dist, desktop-dist-darwin, desktop-dist-windows, desktop-dist-linux.
# Release flow: `make release VERSION=x.y.z` (commit + tag), then `make publish` (image, desktop dists,
# git push + tag, GitHub draft release).
# All other targets run inside the dev container (/workspace). The test targets also work on the host.
# Note: macOS has GNU Make 3.81 (/usr/bin/make); keep this file compatible with it.

.DEFAULT_GOAL := help

WEB_DIST := backend/internal/web/dist

# Shell snippet (used by build and desktop-spa): copy the one frontend/dist/*/browser directory into
# $(WEB_DIST) (keeps .gitkeep).
COPY_SPA = set -e; \
	n=$$(ls -d frontend/dist/*/browser 2>/dev/null | wc -l | tr -d ' '); \
	if [ "$$n" != "1" ]; then \
		echo "expected exactly one frontend/dist/*/browser directory, found $$n" >&2; exit 1; \
	fi; \
	out=$$(ls -d frontend/dist/*/browser); \
	find $(WEB_DIST) -mindepth 1 -maxdepth 1 ! -name .gitkeep -exec rm -rf {} +; \
	cp -R "$$out"/. $(WEB_DIST)/; \
	echo "copied $$out -> $(WEB_DIST)"

# Prod image (docker/Dockerfile)
REGISTRY  ?= registry.alexi.ch
IMAGE     ?= collageomat/app
IMAGE_REF := $(REGISTRY)/$(IMAGE)
# Second, public registry for publish-image (GitHub container registry).
GHCR_REF  ?= ghcr.io/bylexus/collage-o-mat
PUBLISH_REFS := $(IMAGE_REF) $(GHCR_REF)
IMAGE_DESCRIPTION := Self-hosted web app to make photo collages
GIT_SHA   := $(shell git rev-parse --short HEAD 2>/dev/null)
PLATFORMS ?= linux/amd64,linux/arm64
# publish uses the current default buildx builder. Configuring a builder that can build and push
# multi-platform images (docker-container driver, or containerd image store) is up to the user.
IMAGE_TAGS = -t $(IMAGE_REF):latest -t $(IMAGE_REF):$(GIT_SHA)
PUBLISH_TAGS = $(foreach r,$(PUBLISH_REFS),$(foreach t,latest $(GIT_SHA) $(RELEASE_VERSION),-t $(r):$(t)))

# Release tag exactly at HEAD (made by `make release`), empty if none. git and gh use the tag name as it
# is; the image tag and dist/<version>/ use the version without a leading "v".
RELEASE_TAG     := $(shell git describe --exact-match --tags HEAD 2>/dev/null)
RELEASE_VERSION := $(patsubst v%,%,$(RELEASE_TAG))

# Version shown in the UI (about page, login page copyright line). Set by `make release`.
VERSION_FILE := frontend/src/app/shared/app-version.ts

# Desktop dists (host, macOS). Packaging files in desktop/, intermediate output in bin/desktop/,
# artifacts in dist/<version>/. The wails3 CLI is used only as a build tool (icons, Windows .syso).
WAILS3       ?= go run github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
DESKTOP_DIR  := desktop
DESKTOP_OUT  := bin/desktop
DESKTOP_PKG  := ./cmd/collageomat-desktop
DESKTOP_TAGS := desktop,production
DESKTOP_LDFLAGS := -s -w
# Minimum macOS version (desktop/Info.plist LSMinimumSystemVersion must match). Go 1.27 needs macOS 13
# (the Go linker builds its objects for 13.0; a lower value only gives ld warnings).
MACOS_MIN    := 13.0
# Dist version: the tag exactly at HEAD, else `git describe --tags --always --dirty`
# (e.g. 0.12.0-6-g09d66f0-dirty); a leading "v" is removed.
DIST_VERSION := $(patsubst v%,%,$(or $(shell git describe --exact-match --tags 2>/dev/null),$(shell git describe --tags --always --dirty 2>/dev/null)))
# Windows version info needs 4 numbers (a.b.c.d): x.y.z of DIST_VERSION + the number of commits after
# the tag (git describe "-<n>-g<sha>"), else 0. Other suffixes (-rc.1, -dirty) are dropped.
# Examples: 0.12.0 -> 0.12.0.0, 0.13.0-rc.1 -> 0.13.0.0, 0.12.0-6-g09d66f0-dirty -> 0.12.0.6.
# No x.y.z at the start (no tag, only a commit hash) -> 0.0.0.<n or 0>.
DIST_WIN_VERSION := $(shell v='$(DIST_VERSION)'; \
	b=$$(echo "$$v" | sed -nE 's/^([0-9]+\.[0-9]+\.[0-9]+).*/\1/p'); \
	n=$$(echo "$$v" | sed -nE 's/.*-([0-9]+)-g[0-9a-f]+(-dirty)?$$/\1/p'); \
	echo "$${b:-0.0.0}.$${n:-0}")
DIST_DIR     := dist/$(DIST_VERSION)
DIST_DMG     := Collage-o-mat-$(DIST_VERSION)-macos-universal.dmg
DIST_WIN     := $(foreach a,amd64 arm64,Collage-o-mat-$(DIST_VERSION)-windows-$(a).zip)
DIST_LINUX   := $(foreach a,amd64 arm64,Collage-o-mat-$(DIST_VERSION)-linux-$(a).tar.gz)

.PHONY: help dev-up dev-shell dev-down image publish publish-check registry-login-check publish-image publish-github release desktop-run desktop-spa desktop-dist desktop-dist-darwin desktop-dist-windows desktop-dist-linux desktop-version-check install backend-run frontend-serve build test test-backend test-frontend user-add user-passwd

help: ## Show this help
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z_-]+:.*## / {printf "  %-22s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

## --- Host (macOS) ---

dev-up: ## [host] Build and start the dev container
	docker compose up -d --build dev

dev-shell: ## [host] Open a shell in the dev container
	docker compose exec dev bash

dev-down: ## [host] Stop and remove the dev container
	docker compose down

image: ## [host] Build the prod image for the local platform and load it (tags latest + git sha)
	@test -n "$(GIT_SHA)" || { echo "no git commit found (git rev-parse --short HEAD)" >&2; exit 1; }
	docker buildx build --load -f docker/Dockerfile $(IMAGE_TAGS) .

publish: publish-check registry-login-check ## [host] Full release of the tag at HEAD: publish-image, desktop-dist, publish-github
	@# Sequential sub-makes: the order is fixed (also with -j). A failed step stops the rest.
	$(MAKE) publish-image
	$(MAKE) desktop-dist
	$(MAKE) publish-github

# Checks before `make publish` (nothing is built or pushed when one fails). Ignored files do not count.
publish-check:
	@test -n "$(RELEASE_TAG)" || { echo "no release tag at HEAD (git describe --exact-match --tags HEAD). Run: make release VERSION=<version>" >&2; exit 1; }
	@test -z "$$(git status --porcelain)" || { echo "working tree is not clean (git status --porcelain). Commit or stash the changes first." >&2; git status --short >&2; exit 1; }
	@gh auth status >/dev/null 2>&1 || { echo "gh is not logged in (gh auth status). Run: gh auth login" >&2; exit 1; }
	@docker buildx version >/dev/null 2>&1 || { echo "docker buildx not found (docker buildx version)" >&2; exit 1; }
	@echo "publish: release tag $(RELEASE_TAG), version $(RELEASE_VERSION), commit $(GIT_SHA)"

# Stops before the build if docker has no valid login for one of the registries (uses the stored logins;
# it does not check the write permission).
registry-login-check:
	@set -e; for r in $(sort $(foreach r,$(PUBLISH_REFS),$(firstword $(subst /, ,$(r))))); do \
		docker login "$$r" </dev/null >/dev/null 2>&1 || \
			{ echo "docker is not logged in to $$r. Run: docker login $$r" >&2; exit 1; }; \
	done

publish-image: registry-login-check ## [host] Build amd64+arm64 prod image, push to both registries: latest, git sha, + version if HEAD has a release tag
	@test -n "$(GIT_SHA)" || { echo "no git commit found (git rev-parse --short HEAD)" >&2; exit 1; }
	@test -z "$(RELEASE_VERSION)" || echo '$(RELEASE_VERSION)' | grep -Eq '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$$' || \
		{ echo "version '$(RELEASE_VERSION)' is not a valid Docker image tag" >&2; exit 1; }
	docker buildx build --platform $(PLATFORMS) -f docker/Dockerfile $(PUBLISH_TAGS) \
		--annotation 'index:org.opencontainers.image.description=$(IMAGE_DESCRIPTION)' --push .

publish-github: ## [host] Push branch + release tag, create a GitHub draft release with dist/<version>/ (needs gh)
	@test -n "$(RELEASE_TAG)" || { echo "no release tag at HEAD (git describe --exact-match --tags HEAD). Run: make release VERSION=<version>" >&2; exit 1; }
	@gh auth status >/dev/null 2>&1 || { echo "gh is not logged in (gh auth status). Run: gh auth login" >&2; exit 1; }
	@set -e; for f in $(DIST_DMG) $(DIST_WIN) $(DIST_LINUX) SHA256SUMS; do \
		test -f "$(DIST_DIR)/$$f" || { echo "missing $(DIST_DIR)/$$f. Run: make desktop-dist" >&2; exit 1; }; \
	done; \
	( cd $(DIST_DIR) && shasum -a 256 -c -s SHA256SUMS ) || { echo "SHA256SUMS check failed in $(DIST_DIR). Run: make desktop-dist" >&2; exit 1; }
	git push origin HEAD
	git push origin 'refs/tags/$(RELEASE_TAG)'
	cd $(DIST_DIR) && gh release create '$(RELEASE_TAG)' $(DIST_DMG) $(DIST_WIN) $(DIST_LINUX) SHA256SUMS \
		--draft --title '$(RELEASE_TAG)' --generate-notes --verify-tag
	@echo "draft release '$(RELEASE_TAG)' created (URL above). Check it and publish it on GitHub:"
	@echo "  gh release view '$(RELEASE_TAG)' --web"

release: ## [host] Set the UI version, commit it and tag the commit: make release VERSION=1.2.0
	@test -n "$(VERSION)" || { echo "usage: make release VERSION=<version>" >&2; exit 1; }
	@echo '$(VERSION)' | grep -Eq '^v?[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.-]+)?$$' || \
		{ echo "invalid version '$(VERSION)' (expected e.g. 1.2.0, v1.2.0, 1.2.0-rc.1)" >&2; exit 1; }
	@! git rev-parse -q --verify 'refs/tags/$(VERSION)' >/dev/null || \
		{ echo "tag '$(VERSION)' exists already" >&2; exit 1; }
	perl -pi -e "s/^export const APP_VERSION = .*/export const APP_VERSION = '$(VERSION)';/" $(VERSION_FILE)
	@grep -q "^export const APP_VERSION = '$(VERSION)';$$" $(VERSION_FILE) || \
		{ echo "could not set the version in $(VERSION_FILE)" >&2; exit 1; }
	git add -- $(VERSION_FILE)
	git commit -m "Release $(VERSION)" -- $(VERSION_FILE)
	git tag -a '$(VERSION)' -m "Release $(VERSION)"
	@echo "tagged $(VERSION). Publish with: make publish (pushes the image, the branch and the tag; GitHub draft release)"

desktop-run: ## [host] Run the desktop app (Wails, needs Go + Xcode CLT; env COLLAGEOMAT_DEV_FRONTEND_URL)
	cd backend && go run -tags desktop ./cmd/collageomat-desktop

desktop-spa: ## [host] Build the SPA on the host (npm ci + ng build, needs Node 26) and copy it to the backend
	cd frontend && npm ci && npx ng build
	@$(COPY_SPA)

desktop-dist: desktop-dist-darwin desktop-dist-windows desktop-dist-linux ## [host] Build all desktop dists + SHA256SUMS into dist/<version>/
	cd $(DIST_DIR) && shasum -a 256 $(DIST_DMG) $(DIST_WIN) $(DIST_LINUX) > SHA256SUMS
	@echo "desktop dists in $(DIST_DIR):"; ls -l $(DIST_DIR)

desktop-dist-darwin: desktop-version-check desktop-spa $(DESKTOP_OUT)/icons.stamp ## [host] macOS universal Collage-o-mat.app (CGO) in a DMG -> dist/<version>/
	rm -rf $(DESKTOP_OUT)/darwin
	mkdir -p $(DESKTOP_OUT)/darwin $(DIST_DIR)
	@set -e; for arch in amd64 arm64; do \
		echo "go build darwin/$$arch"; \
		( cd backend && CGO_ENABLED=1 GOOS=darwin GOARCH=$$arch \
			MACOSX_DEPLOYMENT_TARGET=$(MACOS_MIN) \
			CGO_CFLAGS="-O2 -mmacosx-version-min=$(MACOS_MIN)" \
			CGO_LDFLAGS="-mmacosx-version-min=$(MACOS_MIN)" \
			go build -tags $(DESKTOP_TAGS) -trimpath -ldflags "$(DESKTOP_LDFLAGS)" \
			-o ../$(DESKTOP_OUT)/darwin/collageomat-$$arch $(DESKTOP_PKG) ); \
	done
	@# hdiutil: without -fs, "hdiutil create -srcfolder" fails with "no space left on device" (macOS 27).
	@set -e; app=$(DESKTOP_OUT)/darwin/Collage-o-mat.app; \
	mkdir -p "$$app/Contents/MacOS" "$$app/Contents/Resources"; \
	lipo -create -output "$$app/Contents/MacOS/collageomat" \
		$(DESKTOP_OUT)/darwin/collageomat-amd64 $(DESKTOP_OUT)/darwin/collageomat-arm64; \
	sed 's/@VERSION@/$(DIST_VERSION)/g' $(DESKTOP_DIR)/Info.plist > "$$app/Contents/Info.plist"; \
	plutil -lint -s "$$app/Contents/Info.plist"; \
	cp $(DESKTOP_OUT)/icons.icns "$$app/Contents/Resources/icons.icns"; \
	codesign --force --deep -s - "$$app"; \
	codesign --verify --deep --strict "$$app"; \
	stage=$(DESKTOP_OUT)/darwin/dmg; \
	mkdir -p "$$stage"; \
	ditto "$$app" "$$stage/Collage-o-mat.app"; \
	ln -s /Applications "$$stage/Applications"; \
	hdiutil create -quiet -volname Collage-o-mat -srcfolder "$$stage" -fs HFS+ -ov -format UDZO $(DIST_DIR)/$(DIST_DMG); \
	echo "built $(DIST_DIR)/$(DIST_DMG)"

desktop-dist-windows: desktop-version-check desktop-spa $(DESKTOP_OUT)/icons.stamp ## [host] Windows amd64+arm64 Collage-o-mat.exe (no CGO) in zips -> dist/<version>/
	rm -rf $(DESKTOP_OUT)/windows
	mkdir -p $(DESKTOP_OUT)/windows $(DIST_DIR)
	sed -e 's/@VERSION@/$(DIST_VERSION)/g' -e 's/@WIN_VERSION@/$(DIST_WIN_VERSION)/g' \
		$(DESKTOP_DIR)/info.json > $(DESKTOP_OUT)/windows/info.json
	sed -e 's/@WIN_VERSION@/$(DIST_WIN_VERSION)/g' \
		$(DESKTOP_DIR)/collageomat.exe.manifest > $(DESKTOP_OUT)/windows/collageomat.exe.manifest
	@# The .syso (icon, manifest, version info) must be in the package dir for go build. The name
	@# rsrc_windows_<arch>.syso makes Go link it only for windows/<arch>; it is removed after the build.
	@set -e; pkgdir=backend/cmd/collageomat-desktop; \
	trap 'rm -f backend/cmd/collageomat-desktop/rsrc_windows_*.syso' EXIT; \
	for arch in amd64 arm64; do \
		echo "go build windows/$$arch"; \
		$(WAILS3) generate syso -arch $$arch -icon $(DESKTOP_OUT)/icon.ico \
			-manifest $(DESKTOP_OUT)/windows/collageomat.exe.manifest \
			-info $(DESKTOP_OUT)/windows/info.json -out "$$pkgdir/rsrc_windows_$$arch.syso"; \
		( cd backend && CGO_ENABLED=0 GOOS=windows GOARCH=$$arch \
			go build -tags $(DESKTOP_TAGS) -trimpath -ldflags "$(DESKTOP_LDFLAGS) -H windowsgui" \
			-o ../$(DESKTOP_OUT)/windows/$$arch/Collage-o-mat.exe $(DESKTOP_PKG) ); \
		rm -f "$$pkgdir/rsrc_windows_$$arch.syso"; \
		zip="$(CURDIR)/$(DIST_DIR)/Collage-o-mat-$(DIST_VERSION)-windows-$$arch.zip"; \
		rm -f "$$zip"; \
		( cd $(DESKTOP_OUT)/windows/$$arch && zip -q -X "$$zip" Collage-o-mat.exe ); \
		echo "built $$zip"; \
	done

desktop-dist-linux: desktop-version-check desktop-spa $(DESKTOP_OUT)/icons.stamp ## [host] Linux amd64+arm64 binary (no CGO, purego, GTK4/WebKitGTK 6) in tar.gz -> dist/<version>/
	rm -rf $(DESKTOP_OUT)/linux
	mkdir -p $(DESKTOP_OUT)/linux $(DIST_DIR)
	@set -e; for arch in amd64 arm64; do \
		name=Collage-o-mat-$(DIST_VERSION)-linux-$$arch; \
		dir=$(DESKTOP_OUT)/linux/$$name; \
		echo "go build linux/$$arch"; \
		mkdir -p "$$dir"; \
		( cd backend && CGO_ENABLED=0 GOOS=linux GOARCH=$$arch \
			go build -tags $(DESKTOP_TAGS),purego -trimpath -ldflags "$(DESKTOP_LDFLAGS)" \
			-o ../$$dir/collageomat $(DESKTOP_PKG) ); \
		cp $(DESKTOP_DIR)/collageomat.desktop "$$dir/collageomat.desktop"; \
		cp $(DESKTOP_OUT)/collageomat.png "$$dir/collageomat.png"; \
		COPYFILE_DISABLE=1 tar --no-mac-metadata --no-xattrs --uid 0 --gid 0 --uname root --gname root \
			-czf "$(CURDIR)/$(DIST_DIR)/$$name.tar.gz" -C $(DESKTOP_OUT)/linux "$$name"; \
		echo "built $(DIST_DIR)/$$name.tar.gz"; \
	done

desktop-version-check:
	@test -n "$(DIST_VERSION)" || { echo "no dist version (git describe --tags --always --dirty failed)" >&2; exit 1; }
	@echo "dist version $(DIST_VERSION) (Windows $(DIST_WIN_VERSION))"

# Icons from desktop/appicon.png: macOS .icns + Windows .ico (wails3 CLI), Linux 512 px PNG (sips).
$(DESKTOP_OUT)/icons.stamp: $(DESKTOP_DIR)/appicon.png
	mkdir -p $(DESKTOP_OUT)
	$(WAILS3) generate icons -input $(DESKTOP_DIR)/appicon.png \
		-macfilename $(DESKTOP_OUT)/icons.icns -windowsfilename $(DESKTOP_OUT)/icon.ico
	sips -s format png -z 512 512 $(DESKTOP_DIR)/appicon.png --out $(DESKTOP_OUT)/collageomat.png >/dev/null
	touch $@

## --- Dev container ---

install: ## Install frontend (npm ci) and backend (go mod download) dependencies
	cd frontend && npm ci
	cd backend && go mod download

backend-run: ## Run the Go server (:8080)
	cd backend && go run ./cmd/collageomat serve

frontend-serve: ## Run ng serve with /api proxy (:4200)
	cd frontend && npx ng serve --host :: --proxy-config proxy.conf.json

build: ## Build the SPA, embed it and build bin/collageomat
	cd frontend && npx ng build
	@$(COPY_SPA)
	cd backend && CGO_ENABLED=0 go build -o ../bin/collageomat ./cmd/collageomat

test: test-backend test-frontend ## Run all tests (backend and frontend; also works on a host with Go, a C compiler and Node)

test-backend: ## Run the backend tests with the race detector (needs Go and gcc or clang)
	cd backend && go test -race ./...

test-frontend: ## Run the frontend unit tests once, without a browser (needs Node and the npm packages)
	cd frontend && npx ng test --watch=false

user-add: ## Create a user: make user-add USERNAME=alex [ADMIN=1]
	@test -n "$(USERNAME)" || { echo "usage: make user-add USERNAME=<name> [ADMIN=1]" >&2; exit 1; }
	cd backend && go run ./cmd/collageomat user add --username '$(USERNAME)' $(if $(filter 1 true yes,$(ADMIN)),--admin)

user-passwd: ## Set a user's password: make user-passwd USERNAME=alex
	@test -n "$(USERNAME)" || { echo "usage: make user-passwd USERNAME=<name>" >&2; exit 1; }
	cd backend && go run ./cmd/collageomat user passwd --username '$(USERNAME)'

# Prod image of the site: static Go binary (templates, texts and static files are embedded) -> Alpine runtime.
# The build stage runs on $BUILDPLATFORM (native, no QEMU); Go cross-compiles for $TARGETOS/$TARGETARCH.
# Build from the repo root: make image | make publish-image

# --- Build ---
FROM --platform=$BUILDPLATFORM golang:1.27.4-alpine3.24 AS build
ARG TARGETOS
ARG TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . ./
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags='-s -w' -o /out/collageomat-site .

# --- Runtime ---
FROM alpine:3.24.4
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S -g 10001 collageomat \
    && adduser -S -D -H -u 10001 -G collageomat -h /nonexistent -s /sbin/nologin collageomat
COPY --from=build /out/collageomat-site /app/collageomat-site
ENV SITE_LISTEN=:8080
EXPOSE 8080
USER 10001:10001
ENTRYPOINT ["/app/collageomat-site"]

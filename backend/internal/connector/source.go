package connector

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"strconv"
	"strings"

	"collageomat/internal/apperr"
)

// This file has the helpers that the packages of the connector types
// (immich, synology, googlephotos) share.

// thumbnailCacheControl is the Cache-Control of proxied thumbnails.
const thumbnailCacheControl = "private, max-age=86400"

// Loader loads connectors of a user (implemented by *Service).
type Loader interface {
	// LoadConfig returns apperr.ErrNotFound if the connector does not exist
	// or belongs to another user.
	LoadConfig(ctx context.Context, userID, id uint) (Connector, json.RawMessage, error)
}

// LoadTyped returns the decrypted config of a connector of the user. A
// connector of another type than typeName gives a validation error; label is
// the type with its article for the message, e.g. "an Immich".
func LoadTyped(ctx context.Context, l Loader, userID, id uint, typeName, label string) (json.RawMessage, error) {
	c, stored, err := l.LoadConfig(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	if c.Type != typeName {
		return nil, apperr.Validation(apperr.KeyInvalidRequest, nil, "connector %d is not %s connector", id, label)
	}
	return stored, nil
}

// DecodeStored decodes a stored (decrypted) config of the type typeName.
func DecodeStored[T any](typeName string, stored json.RawMessage) (T, error) {
	var cfg T
	if err := json.Unmarshal(stored, &cfg); err != nil {
		return *new(T), fmt.Errorf("decode %s config: %w", typeName, err)
	}
	return cfg, nil
}

// DecodeInput decodes a config sent by the client. Unknown fields are
// rejected, like in the rest of the API. invalidMsg is the message of the
// validation error for a config with a wrong format.
func DecodeInput[T any](input json.RawMessage, invalidMsg string) (T, error) {
	var in T
	trimmed := bytes.TrimSpace(input)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return in, apperr.Validation(apperr.KeyInvalidRequest, nil, "config is required")
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&in); err != nil {
		return *new(T), apperr.Validation(apperr.KeyInvalidRequest, nil, "%s", invalidMsg)
	}
	return in, nil
}

// SameHostRedirects is a http.Client.CheckRedirect that follows at most 10
// redirects and only to the same host, so that credentials (API key, session
// id) are never sent to another host. A redirect from https to http is not
// allowed: the credentials would be sent without encryption.
func SameHostRedirects(req *http.Request, via []*http.Request) error {
	if len(via) >= 10 {
		return errors.New("stopped after 10 redirects")
	}
	if req.URL.Host != via[0].URL.Host {
		return fmt.Errorf("redirect to another host (%s) is not allowed", req.URL.Host)
	}
	if via[len(via)-1].URL.Scheme == "https" && req.URL.Scheme != "https" {
		return errors.New("redirect from https to http is not allowed")
	}
	return nil
}

// IsImage reports whether contentType is an image type. The thumbnail
// proxies reject other answers, so that they never serve other content
// (e.g. HTML) from the app's origin.
func IsImage(contentType string) bool {
	mediaType, _, _ := mime.ParseMediaType(contentType)
	return strings.HasPrefix(mediaType, "image/")
}

// IsImportable reports whether contentType is an image type that the photo
// import can decode (see imaging). Other originals (HEIC, RAW, ...) are
// replaced by the preview.
func IsImportable(contentType string) bool {
	mediaType, _, _ := mime.ParseMediaType(contentType)
	switch mediaType {
	case "image/jpeg", "image/png", "image/webp":
		return true
	}
	return false
}

// PageParam parses the query parameter page (default 1). The service checks
// the range.
func PageParam(r *http.Request) (int, error) {
	s := r.URL.Query().Get("page")
	if s == "" {
		return 1, nil
	}
	page, err := strconv.Atoi(s)
	if err != nil {
		return 0, apperr.Validation(apperr.KeyInvalidRequest, nil, "page must be a number")
	}
	return page, nil
}

// WriteThumbnail sends the proxied thumbnail body of a connector and closes
// body. contentType must be an image type (see IsImage).
func WriteThumbnail(w http.ResponseWriter, typeName string, connectorID uint, body io.ReadCloser, contentType string) {
	defer body.Close()
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", thumbnailCacheControl)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	if _, err := io.Copy(w, body); err != nil {
		// The status is already sent; the client sees a broken image.
		slog.Warn("proxy "+typeName+" thumbnail", "connector", connectorID, "err", err)
	}
}

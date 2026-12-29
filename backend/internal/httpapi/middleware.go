package httpapi

import (
	"log/slog"
	"mime"
	"net/http"
	"runtime/debug"
	"strings"
	"time"

	"collageomat/internal/apperr"
)

// statusRecorder captures the status code written by a handler.
type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(status int) {
	r.status = status
	r.ResponseWriter.WriteHeader(status)
}

func (r *statusRecorder) Unwrap() http.ResponseWriter {
	return r.ResponseWriter
}

// Logging logs one line per request with method, path, status and duration.
func Logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		slog.Info("http request",
			"method", r.Method,
			"path", r.URL.Path,
			"status", rec.status,
			"duration", time.Since(start),
		)
	})
}

// Recover turns a panic in a handler into a 500 JSON error response.
func Recover(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				slog.Error("panic in handler", "panic", v, "stack", string(debug.Stack()))
				WriteError(w, http.StatusInternalServerError, apperr.KeyInternal, "internal server error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// RequireJSON is the CSRF protection of the API (together with the
// SameSite=Lax session cookie): a cross-site HTML form cannot send
// Content-Type: application/json without a CORS preflight.
//
// Rules for paths under /api/:
//   - POST, PUT, PATCH: Content-Type must be application/json (parameters
//     such as "; charset=utf-8" are allowed), even with an empty body.
//   - DELETE: the header is required only if the request has a body, so the
//     frontend can send DELETE without a body and without the header.
//   - Other methods (GET, HEAD, OPTIONS): not checked.
//
// Exceptions: the photo upload, POST /api/collages/<id>/uploads, the
// collage thumbnail upload, PUT /api/collages/<id>/thumbnail (<id> digits
// only), and the avatar upload, PUT /api/profile/avatar, may also send
// image/jpeg, image/png or image/webp. These are not CORS-safelisted Content-Types (only
// application/x-www-form-urlencoded, multipart/form-data and text/plain
// are), so a cross-site page also needs a preflight to send them, which
// gives the same protection as application/json. The desktop export save,
// POST /api/desktop/save-file (desktop mode only), may also send image/png
// or image/jpeg. The chunks of a collage package,
// PUT /api/collage-imports/<id>/chunks/<number>, may also send
// application/octet-stream (not CORS-safelisted either).
//
// Violations get 415 with a JSON error.
func RequireJSON(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") && needsJSONContentType(r) && !allowedContentType(r) {
			WriteError(w, http.StatusUnsupportedMediaType, apperr.KeyUnsupportedMediaType, "Content-Type must be application/json")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func needsJSONContentType(r *http.Request) bool {
	switch r.Method {
	case http.MethodPost, http.MethodPut, http.MethodPatch:
		return true
	case http.MethodDelete:
		// ContentLength is -1 for a body of unknown length (chunked).
		return r.ContentLength != 0
	default:
		return false
	}
}

// uploadContentTypes are the Content-Types allowed for the photo, avatar
// and thumbnail uploads and the desktop export save (only PNG and JPEG
// there) besides application/json (see RequireJSON).
var uploadContentTypes = map[string]bool{
	"image/jpeg": true,
	"image/png":  true,
	"image/webp": true,
}

// allowedContentType reports whether the Content-Type of r is accepted by
// RequireJSON: application/json, an image type on an upload route, or
// application/octet-stream on the chunk route of the collage package import.
func allowedContentType(r *http.Request) bool {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil {
		return false
	}
	if mediaType == "application/json" {
		return true
	}
	if mediaType == "application/octet-stream" {
		return r.Method == http.MethodPut && isImportChunkPath(r.URL.Path)
	}
	if !uploadContentTypes[mediaType] {
		return false
	}
	switch r.Method {
	case http.MethodPost:
		if r.URL.Path == "/api/desktop/save-file" {
			return mediaType == "image/png" || mediaType == "image/jpeg"
		}
		return isCollagePath(r.URL.Path, "/uploads")
	case http.MethodPut:
		return r.URL.Path == "/api/profile/avatar" || isCollagePath(r.URL.Path, "/thumbnail")
	default:
		return false
	}
}

// isCollagePath reports whether path is /api/collages/<digits><suffix>.
func isCollagePath(path, suffix string) bool {
	rest, ok := strings.CutPrefix(path, "/api/collages/")
	if !ok {
		return false
	}
	id, ok := strings.CutSuffix(rest, suffix)
	if !ok || id == "" {
		return false
	}
	for _, c := range id {
		if c < '0' || c > '9' {
			return false
		}
	}
	return true
}

// isImportChunkPath reports whether path is
// /api/collage-imports/<id>/chunks/<number>. The handler checks id and number.
func isImportChunkPath(path string) bool {
	rest, ok := strings.CutPrefix(path, "/api/collage-imports/")
	if !ok {
		return false
	}
	parts := strings.Split(rest, "/")
	return len(parts) == 3 && parts[0] != "" && parts[1] == "chunks" && parts[2] != ""
}

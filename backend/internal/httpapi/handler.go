package httpapi

import (
	"io"
	"net/http"
	"slices"
	"time"
)

// HandlerFunc is an HTTP handler that can fail. An error is written with
// WriteServiceError; a handler must not return an error after it has started
// to write the response. A handler can also write an error response itself
// (WriteError) and return nil.
type HandlerFunc func(w http.ResponseWriter, r *http.Request) error

// ServeHTTP implements http.Handler.
func (f HandlerFunc) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if err := f(w, r); err != nil {
		WriteServiceError(w, err)
	}
}

// Router returns a function that registers handlers on mux behind the
// middlewares mws (the first one is the outermost):
//
//	handle := httpapi.Router(mux, requireAuth)
//	handle("GET /api/collages", h.list)
func Router(mux *http.ServeMux, mws ...Middleware) func(pattern string, h HandlerFunc) {
	return func(pattern string, h HandlerFunc) {
		var next http.Handler = h
		for _, mw := range slices.Backward(mws) {
			next = mw(next)
		}
		mux.Handle(pattern, next)
	}
}

// ServeImmutable serves an image of the logged-in user that never changes
// under its URL (new content has a new id or a new ?v=<version>), so the
// browser may cache it forever. http.ServeContent handles HEAD, Range and
// If-Modified-Since requests.
func ServeImmutable(w http.ResponseWriter, r *http.Request, mimeType string, modTime time.Time, content io.ReadSeeker) {
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, "", modTime, content)
}

package desktop

import (
	"mime"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"collageomat/internal/apperr"
	"collageomat/internal/httpapi"
)

const (
	// MaxSaveFileBytes is the maximum size of the body of
	// POST /api/desktop/save-file (an exported image).
	MaxSaveFileBytes = 512 << 20 // 512 MiB
	// maxFileNameBytes is the maximum length of the suggested file name
	// (the file name limit of the usual file systems).
	maxFileNameBytes = 255
	// maxURLBytes is the maximum length of a URL for
	// POST /api/desktop/open-url.
	maxURLBytes = 8192
)

// saveFileTypes maps the allowed file extensions (lower case) to the
// Content-Type that the request must have.
var saveFileTypes = map[string]string{
	".png": "image/png",
	".jpg": "image/jpeg",
}

// Handler serves the desktop-only API under /api/desktop. It implements
// httpapi.Module. Register it only in auth.ModeDesktop (see the package
// documentation).
type Handler struct {
	native Native
}

// NewHandler returns the desktop HTTP handler that uses native for the OS
// features.
func NewHandler(native Native) *Handler {
	return &Handler{native: native}
}

// RegisterRoutes implements httpapi.Module. All routes need the (local)
// user.
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	handle := httpapi.Router(mux, requireAuth)
	handle("POST /api/desktop/save-file", h.saveFile)
	handle("POST /api/desktop/open-url", h.openURL)
}

// saveFileResponse is the answer of POST /api/desktop/save-file.
type saveFileResponse struct {
	// Saved is false if the user cancelled the dialog.
	Saved bool `json:"saved"`
}

// saveFile shows the "Save as" dialog with the query parameter name as the
// suggested file name and writes the request body into the chosen file.
//
// Rules: name is a plain file name with the extension .png or .jpg (any
// case, see validFileName). The Content-Type must be the type of the
// extension: image/png for .png, image/jpeg for .jpg; another type gives
// 415, a type that does not match the extension gives 400. The body is
// limited to MaxSaveFileBytes (413).
//
// Order: validate, show the dialog, then read the body. Cancel → 200
// {"saved": false}; written → 200 {"saved": true}.
func (h *Handler) saveFile(w http.ResponseWriter, r *http.Request) error {
	name := r.URL.Query().Get("name")
	if !validFileName(name) {
		return apperr.Validation(apperr.KeyInvalidRequest, nil,
			"name must be a plain file name with the extension .png or .jpg")
	}
	wantType := saveFileTypes[strings.ToLower(filepath.Ext(name))]
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || (mediaType != "image/png" && mediaType != "image/jpeg") {
		httpapi.WriteError(w, http.StatusUnsupportedMediaType, apperr.KeyUnsupportedMediaType,
			"Content-Type must be image/png or image/jpeg")
		return nil
	}
	if mediaType != wantType {
		return apperr.Validation(apperr.KeyInvalidRequest, nil,
			"Content-Type %s does not match the file extension of name", mediaType)
	}
	// A known Content-Length that is too large fails before the dialog.
	if r.ContentLength > MaxSaveFileBytes {
		return apperr.ErrTooLarge
	}

	path, ok, err := h.native.SaveFile(r.Context(), name)
	if err != nil {
		return err
	}
	if !ok {
		httpapi.WriteJSON(w, http.StatusOK, saveFileResponse{Saved: false})
		return nil
	}

	body := http.MaxBytesReader(w, r.Body, MaxSaveFileBytes)
	if err := writeFileAtomic(path, body); err != nil {
		// *http.MaxBytesError → 413; other errors → 500 (logged).
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, saveFileResponse{Saved: true})
	return nil
}

// validFileName reports whether name is a plain file name for
// POST /api/desktop/save-file: valid UTF-8, 1 to maxFileNameBytes bytes, no
// path parts ("/", "\", ".."), no control characters, an extension of
// saveFileTypes (any case) and a non-empty name before the extension.
func validFileName(name string) bool {
	if name == "" || len(name) > maxFileNameBytes || !utf8.ValidString(name) {
		return false
	}
	if strings.ContainsAny(name, `/\`) || strings.Contains(name, "..") {
		return false
	}
	for _, c := range name {
		if c < 0x20 || c == 0x7f {
			return false
		}
	}
	ext := filepath.Ext(name)
	if _, ok := saveFileTypes[strings.ToLower(ext)]; !ok {
		return false
	}
	return len(name) > len(ext)
}

// openURLRequest is the body of POST /api/desktop/open-url.
type openURLRequest struct {
	URL string `json:"url"`
}

// openURL opens an absolute http or https URL in the system browser. Other
// URLs (relative, other schemes, no host, user info) give 400. Success: 204.
func (h *Handler) openURL(w http.ResponseWriter, r *http.Request) error {
	var req openURLRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	u, ok := parseExternalURL(req.URL)
	if !ok {
		return apperr.Validation(apperr.KeyInvalidRequest, nil, "url must be an absolute http or https URL")
	}
	if err := h.native.OpenURL(u); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// parseExternalURL checks raw and returns it in normalized form: an absolute
// URL with the scheme http or https, a host, no user info, at most
// maxURLBytes bytes.
func parseExternalURL(raw string) (string, bool) {
	if raw == "" || len(raw) > maxURLBytes {
		return "", false
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", false
	}
	// url.Parse gives the scheme in lower case.
	if (u.Scheme != "http" && u.Scheme != "https") || u.Opaque != "" || u.Hostname() == "" || u.User != nil {
		return "", false
	}
	return u.String(), true
}

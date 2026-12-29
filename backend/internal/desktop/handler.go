package desktop

import (
	"context"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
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

// packageExt is the file extension of a collage package (lower case).
const packageExt = ".collageomat"

// Handler serves the desktop-only API under /api/desktop. It implements
// httpapi.Module. Register it only in auth.ModeDesktop (see the package
// documentation).
type Handler struct {
	native   Native
	packages Packages
}

// NewHandler returns the desktop HTTP handler that uses native for the OS
// features and packages for the collage packages.
func NewHandler(native Native, packages Packages) *Handler {
	return &Handler{native: native, packages: packages}
}

// RegisterRoutes implements httpapi.Module. All routes need the (local)
// user.
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	handle := httpapi.Router(mux, requireAuth)
	handle("POST /api/desktop/save-file", h.saveFile)
	handle("POST /api/desktop/collages/{id}/save-package", h.savePackage)
	handle("POST /api/desktop/open-url", h.openURL)
}

// saveFileResponse is the answer of POST /api/desktop/save-file and of
// POST /api/desktop/collages/{id}/save-package.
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
	if !validFileName(name) || saveFileTypes[fileExt(name)] == "" {
		return apperr.Validation(apperr.KeyInvalidRequest, nil,
			"name must be a plain file name with the extension .png or .jpg")
	}
	wantType := saveFileTypes[fileExt(name)]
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

	return h.save(r.Context(), w, name, func(f io.Writer) error {
		// *http.MaxBytesError → 413; other errors → 500 (logged).
		_, err := io.Copy(f, http.MaxBytesReader(w, r.Body, MaxSaveFileBytes))
		return err
	})
}

// savePackageRequest is the body of
// POST /api/desktop/collages/{id}/save-package.
type savePackageRequest struct {
	// Name is the suggested file name.
	Name string `json:"name"`
}

// savePackage shows the "Save as" dialog and writes the package of the collage
// id into the chosen file. The name must be a plain file name (see
// validFileName) with the extension .collageomat (any case).
//
// Order: validate, load the collage (404 if it does not belong to the user),
// show the dialog, then write the package. Answer like saveFile.
func (h *Handler) savePackage(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	var req savePackageRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	if !validFileName(req.Name) || fileExt(req.Name) != packageExt {
		return apperr.Validation(apperr.KeyInvalidRequest, nil,
			"name must be a plain file name with the extension %s", packageExt)
	}
	write, err := h.packages.PackageWriter(r.Context(), auth.UserID(r), id)
	if err != nil {
		return err
	}
	return h.save(r.Context(), w, req.Name, func(f io.Writer) error {
		return write(r.Context(), f)
	})
}

// save shows the "Save as" dialog with the suggested file name and writes the
// chosen file with the function write (see writeFileAtomic). Cancel → 200
// {"saved": false}; written → 200 {"saved": true}.
func (h *Handler) save(ctx context.Context, w http.ResponseWriter, name string, write func(f io.Writer) error) error {
	path, ok, err := h.native.SaveFile(ctx, name)
	if err != nil {
		return err
	}
	if ok {
		if err := writeFileAtomic(path, write); err != nil {
			return err
		}
	}
	httpapi.WriteJSON(w, http.StatusOK, saveFileResponse{Saved: ok})
	return nil
}

// validFileName reports whether name is a plain file name: valid UTF-8, 1 to
// maxFileNameBytes bytes, no path parts ("/", "\", ".."), no control characters
// and a non-empty name before the extension. The caller checks the extension
// (see fileExt).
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
	return len(name) > len(filepath.Ext(name))
}

// fileExt returns the extension of name with the dot, in lower case.
func fileExt(name string) string {
	return strings.ToLower(filepath.Ext(name))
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

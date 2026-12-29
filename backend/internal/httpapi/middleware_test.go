package httpapi

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// contentTypeStatus sends a request with a body through RequireJSON and
// returns the status: 204 if it passed, else 415.
func contentTypeStatus(method, path, contentType string, body io.Reader) int {
	h := RequireJSON(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	r := httptest.NewRequest(method, path, body)
	if contentType != "" {
		r.Header.Set("Content-Type", contentType)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec.Code
}

// A cross-site form can send only these types (and requests without type).
// They must never pass, also not on the upload paths.
func TestRequireJSONRejectsCrossSiteForms(t *testing.T) {
	t.Parallel()
	formTypes := []string{
		"",
		"application/x-www-form-urlencoded",
		"multipart/form-data; boundary=x",
		"text/plain",
		"text/plain; application/json",
		"text/plain;charset=application/json",
	}
	paths := []string{
		"/api/collages",
		"/api/auth/login",
		"/api/collages/1/uploads",
		"/api/collages/1/thumbnail",
		"/api/profile/avatar",
		"/api/collage-imports/abc/chunks/0",
		"/api/desktop/save-file",
		"/api/unknown",
	}
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete} {
		for _, path := range paths {
			for _, formType := range formTypes {
				if got := contentTypeStatus(method, path, formType, strings.NewReader("{}")); got != http.StatusUnsupportedMediaType {
					t.Errorf("%s %s with %q: status %d, want 415", method, path, formType, got)
				}
			}
		}
	}
}

func TestRequireJSON(t *testing.T) {
	t.Parallel()
	const jpeg, png, octets = "image/jpeg", "image/png", "application/octet-stream"
	tests := []struct {
		method, path, contentType string
		wantPass                  bool
	}{
		{"POST", "/api/collages", "application/json", true},
		{"PUT", "/api/collages/1", "application/json; charset=utf-8", true},
		{"PATCH", "/api/collages/1", "Application/JSON", true},
		{"POST", "/api/collages", "application/jsonp", false},
		{"POST", "/api/collages", "broken/", false},
		{"GET", "/api/collages", "text/plain", true},
		{"POST", "/other", "text/plain", true},

		// Images only for the upload routes.
		{"POST", "/api/collages/12/uploads", jpeg, true},
		{"POST", "/api/collages/12/uploads", png, true},
		{"POST", "/api/collages/12/uploads", "image/webp", true},
		{"POST", "/api/collages/12/uploads", "image/svg+xml", false},
		{"PUT", "/api/collages/12/uploads", jpeg, false},
		{"PUT", "/api/collages/12/thumbnail", jpeg, true},
		{"POST", "/api/collages/12/thumbnail", jpeg, false},
		{"PUT", "/api/profile/avatar", jpeg, true},
		{"PUT", "/api/profile/avatar/x", jpeg, false},
		{"POST", "/api/desktop/save-file", png, true},
		{"POST", "/api/desktop/save-file", "image/webp", false},
		{"POST", "/api/collages", jpeg, false},
		{"POST", "/api/collages//uploads", jpeg, false},
		{"POST", "/api/collages/x/uploads", jpeg, false},
		{"POST", "/api/collages/1/2/uploads", jpeg, false},
		{"POST", "/api/collages/12/uploads/", jpeg, false},
		{"POST", "/api/collages/12/import", jpeg, false},

		// Binary data only for the chunks of a package.
		{"PUT", "/api/collage-imports/abc/chunks/0", octets, true},
		{"PUT", "/api/collage-imports/abc/chunks/0", jpeg, false},
		{"POST", "/api/collage-imports/abc/chunks/0", octets, false},
		{"PUT", "/api/collage-imports/abc/chunks/", octets, false},
		{"PUT", "/api/collage-imports//chunks/0", octets, false},
		{"PUT", "/api/collage-imports/abc/chunks/0/1", octets, false},
		{"POST", "/api/collage-imports", octets, false},
		{"POST", "/api/collages/12/uploads", octets, false},
	}
	for _, tt := range tests {
		t.Run(tt.method+" "+tt.path+" "+tt.contentType, func(t *testing.T) {
			want := http.StatusUnsupportedMediaType
			if tt.wantPass {
				want = http.StatusNoContent
			}
			if got := contentTypeStatus(tt.method, tt.path, tt.contentType, strings.NewReader("x")); got != want {
				t.Errorf("status = %d, want %d", got, want)
			}
		})
	}
}

func TestRequireJSONWithoutBody(t *testing.T) {
	t.Parallel()
	if got := contentTypeStatus("DELETE", "/api/collages/1", "", nil); got != http.StatusNoContent {
		t.Errorf("DELETE without body: status %d, want 204", got)
	}
	if got := contentTypeStatus("POST", "/api/auth/logout", "", nil); got != http.StatusUnsupportedMediaType {
		t.Errorf("POST without body: status %d, want 415", got)
	}
	// A body of unknown length (chunked) is a body.
	if got := contentTypeStatus("DELETE", "/api/collages/1", "", io.MultiReader(strings.NewReader("x"))); got != http.StatusUnsupportedMediaType {
		t.Errorf("DELETE with a chunked body: status %d, want 415", got)
	}
}

func TestRecover(t *testing.T) {
	t.Parallel()
	h := Recover(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic("secret detail") }))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	wantError(t, rec, http.StatusInternalServerError, "internal")
	if strings.Contains(rec.Body.String(), "secret detail") {
		t.Errorf("body %s shows the panic", rec.Body)
	}
}

// http.ErrAbortHandler must reach the server, which then cuts the connection
// (a broken package download must not look complete).
func TestRecoverPassesAbort(t *testing.T) {
	t.Parallel()
	defer func() {
		if err, _ := recover().(error); !errors.Is(err, http.ErrAbortHandler) {
			t.Errorf("panic = %v, want http.ErrAbortHandler", err)
		}
	}()
	h := Recover(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) }))
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))
}

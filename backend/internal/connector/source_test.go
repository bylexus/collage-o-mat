package connector_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"collageomat/internal/connector"
)

func checkRedirect(from, to string, redirects int) error {
	via := make([]*http.Request, redirects)
	for i := range via {
		via[i] = httptest.NewRequest("GET", from, nil)
	}
	return connector.SameHostRedirects(httptest.NewRequest("GET", to, nil), via)
}

func TestSameHostRedirects(t *testing.T) {
	t.Parallel()
	const from = "https://nas.example.com:5001/a"
	for to, allowed := range map[string]bool{
		"https://nas.example.com:5001/b?x=1":              true,
		"https://evil.example/a":                          false,
		"https://nas.example.com/a":                       false, // other port
		"https://nas.example.com.evil.example:5001/a":     false,
		"https://nas.example.com:5001@evil.example/a":     false,
		"https://evil.example/https://nas.example.com:50": false,
	} {
		if err := checkRedirect(from, to, 1); (err == nil) != allowed {
			t.Errorf("redirect to %s: err = %v, want allowed: %v", to, err, allowed)
		}
	}
	if err := checkRedirect(from, from, 9); err != nil {
		t.Errorf("9 redirects: %v", err)
	}
	if err := checkRedirect(from, from, 10); err == nil {
		t.Error("10 redirects: no error, want the end of the loop")
	}
}

// The first host counts, not the one of the last redirect.
func TestSameHostRedirectsComparesWithFirstRequest(t *testing.T) {
	t.Parallel()
	via := []*http.Request{
		httptest.NewRequest("GET", "https://a.example/", nil), httptest.NewRequest("GET", "https://b.example/", nil),
	}
	if err := connector.SameHostRedirects(httptest.NewRequest("GET", "https://b.example/x", nil), via); err == nil {
		t.Error("no error")
	}
}

func TestSameHostRedirectsKeepsEncryption(t *testing.T) {
	t.Parallel()
	if err := checkRedirect("https://nas.example.com/a", "http://nas.example.com/a", 1); err == nil {
		t.Error("https to http: no error")
	}
	if err := checkRedirect("http://nas.example.com/a", "https://nas.example.com/a", 1); err != nil {
		t.Errorf("http to https: %v", err)
	}
}

func TestIsImage(t *testing.T) {
	t.Parallel()
	for contentType, want := range map[string]struct{ image, importable bool }{
		"image/jpeg":                {true, true},
		"IMAGE/PNG":                 {true, true},
		"image/webp; charset=utf-8": {true, true},
		"image/heic":                {true, false},
		"text/html":                 {false, false},
		"text/html; image/jpeg":     {false, false},
		"application/json":          {false, false},
		"imagex/png":                {false, false},
		"":                          {false, false},
	} {
		if got := connector.IsImage(contentType); got != want.image {
			t.Errorf("IsImage(%q) = %v", contentType, got)
		}
		if got := connector.IsImportable(contentType); got != want.importable {
			t.Errorf("IsImportable(%q) = %v", contentType, got)
		}
	}
}

func TestWriteThumbnail(t *testing.T) {
	t.Parallel()
	rec := httptest.NewRecorder()
	body := &closeRecorder{Reader: strings.NewReader("data")}
	connector.WriteThumbnail(rec, "immich", 1, body, "image/webp")
	h := rec.Header()
	if rec.Body.String() != "data" || h.Get("Content-Type") != "image/webp" || h.Get("X-Content-Type-Options") != "nosniff" ||
		!strings.Contains(h.Get("Cache-Control"), "private") {
		t.Errorf("response = %q %v", rec.Body, h)
	}
	if !body.closed {
		t.Error("the body is not closed")
	}
}

type closeRecorder struct {
	io.Reader
	closed bool
}

func (c *closeRecorder) Close() error {
	c.closed = true
	return nil
}

func TestPageParam(t *testing.T) {
	t.Parallel()
	for query, want := range map[string]int{"": 1, "?page=": 1, "?page=7": 7} {
		if got, err := connector.PageParam(httptest.NewRequest("GET", "/"+query, nil)); err != nil || got != want {
			t.Errorf("%q: page = %d, %v, want %d", query, got, err, want)
		}
	}
	for _, query := range []string{"?page=x", "?page=1.5", "?page=99999999999999999999"} {
		_, err := connector.PageParam(httptest.NewRequest("GET", "/"+query, nil))
		wantAPIError(t, err, http.StatusBadRequest, "request.invalid")
	}
}

package web

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestCacheControl(t *testing.T) {
	const immutable = "public, max-age=31536000, immutable"
	h := &Handler{files: fstest.MapFS{
		"index.html":             {Data: []byte("<html></html>")},
		"main-4474LXXF.js":       {Data: []byte("1")},
		"chunk-B_I_-ZUZ.js":      {Data: []byte("1")},
		"styles-EQMYJ5F5.css":    {Data: []byte("a{}")},
		"media/a-ZNJYGCVX.woff2": {Data: []byte("1")},
		"media/plain.woff2":      {Data: []byte("1")},
		"plain.js":               {Data: []byte("1")},
		"favicon.ico":            {Data: []byte("1")},
		"login-abcdefgh.webp":    {Data: []byte("1")},
	}}
	tests := []struct {
		name, path   string
		status       int
		cacheControl string
	}{
		{"hashed script", "/main-4474LXXF.js", http.StatusOK, immutable},
		{"hash with - and _", "/chunk-B_I_-ZUZ.js", http.StatusOK, immutable},
		{"hashed style", "/styles-EQMYJ5F5.css", http.StatusOK, immutable},
		{"hashed font", "/media/a-ZNJYGCVX.woff2", http.StatusOK, immutable},
		{"font without hash", "/media/plain.woff2", http.StatusOK, "no-cache"},
		{"script without hash", "/plain.js", http.StatusOK, "no-cache"},
		{"icon", "/favicon.ico", http.StatusOK, "no-cache"},
		{"public image with 8 letters", "/login-abcdefgh.webp", http.StatusOK, "no-cache"},
		{"root", "/", http.StatusOK, "no-cache"},
		{"SPA route", "/collages/1", http.StatusOK, "no-cache"},
		{"missing hashed file", "/main-AAAAAAAA.js", http.StatusNotFound, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tt.path, nil))
			if rec.Code != tt.status {
				t.Errorf("status = %d, want %d", rec.Code, tt.status)
			}
			if got := rec.Header().Get("Cache-Control"); got != tt.cacheControl {
				t.Errorf("Cache-Control = %q, want %q", got, tt.cacheControl)
			}
		})
	}
}

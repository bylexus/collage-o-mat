//go:build desktop

package main

import (
	"fmt"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// wailsRuntimeFirst returns the Wails asset server middleware: paths with
// the prefix /wails (Wails runtime, reserved) go to the Wails chain (next),
// all other paths go to handler. Pattern of the Wails Gin guide.
func wailsRuntimeFirst(handler http.Handler) application.Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/wails") {
				next.ServeHTTP(w, r)
				return
			}
			handler.ServeHTTP(w, r)
		})
	}
}

// devFrontendURL returns the URL of COLLAGEOMAT_DEV_FRONTEND_URL, or nil if
// it is not set. The value must be an absolute http or https URL.
func devFrontendURL() (*url.URL, error) {
	raw := strings.TrimSpace(os.Getenv("COLLAGEOMAT_DEV_FRONTEND_URL"))
	if raw == "" {
		return nil, nil
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, fmt.Errorf("COLLAGEOMAT_DEV_FRONTEND_URL: %q is not an absolute http or https URL", raw)
	}
	return u, nil
}

// withDevFrontend sends /api requests to appHandler and all other requests
// to the frontend dev server (ng serve) at target.
func withDevFrontend(appHandler http.Handler, target *url.URL) http.Handler {
	// Same as httputil.NewSingleHostReverseProxy, but with Rewrite (Director
	// is deprecated). SetURL also sets the Host header to the target host:
	// the webview host (wails.localhost) is not a host of the dev server.
	proxy := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api" || strings.HasPrefix(r.URL.Path, "/api/") {
			appHandler.ServeHTTP(w, r)
			return
		}
		proxy.ServeHTTP(w, r)
	})
}

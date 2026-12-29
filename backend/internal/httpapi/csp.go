package httpapi

import (
	"net/http"
	"strings"
)

// contentSecurityPolicy is the Content-Security-Policy of the web app: only
// what the SPA needs, everything else is blocked by default-src.
var contentSecurityPolicy = strings.Join([]string{
	"default-src 'none'",
	// Only the bundles of the SPA. No inline scripts: the Angular build must
	// not inline the critical CSS (inlineCritical in frontend/angular.json),
	// because it adds an inline script to index.html.
	"script-src 'self'",
	// Angular adds the component styles as <style> elements at runtime.
	"style-src 'self' 'unsafe-inline'",
	// No data: and no blob:. Konva needs data: only for the mouse cursors of
	// its rotateMode 'corners', which the editor does not use.
	"img-src 'self'",
	"font-src 'self'",
	"connect-src 'self'",
	"object-src 'none'",
	// index.html has <base href="/">.
	"base-uri 'self'",
	// The SPA handles all forms in JavaScript; no form is sent by the browser.
	"form-action 'none'",
	"frame-ancestors 'none'",
}, "; ")

// ContentSecurityPolicy sets the Content-Security-Policy header on every
// response (SPA, error pages and HTML pages of the API included). Browsers
// use it only for documents, so it has no effect on JSON, images and
// downloads that a page loads.
//
// Only the server command uses it. The desktop app does not: the header is
// not tested with the webviews and the custom URL scheme of Wails.
func ContentSecurityPolicy(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Security-Policy", contentSecurityPolicy)
		next.ServeHTTP(w, r)
	})
}

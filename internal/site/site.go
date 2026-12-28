// Package site is the HTTP handler of the landing page: routes, language
// selection, the HTML pages, the embedded static files and the files for
// search engines.
package site

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"path"
	"strconv"
	"strings"
	"time"

	"collageomat-site/internal/contact"
	"collageomat-site/internal/httpx"
	"collageomat-site/internal/page"
)

// contentSecurityPolicy is the policy of the HTML pages.
const contentSecurityPolicy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
	"font-src 'self'; connect-src 'self'; worker-src 'self'; form-action 'self'; base-uri 'none'; " +
	"frame-ancestors 'none'"

// Cache-Control values.
const (
	cacheImmutable  = "public, max-age=31536000, immutable"
	cacheShort      = "public, max-age=3600"
	cacheRevalidate = "no-cache"
)

// contentTypes are set here, so that they do not depend on the MIME tables of
// the operating system (a container has none).
var contentTypes = map[string]string{
	".avif":        "image/avif",
	".css":         "text/css; charset=utf-8",
	".ico":         "image/x-icon",
	".jpg":         "image/jpeg",
	".js":          "text/javascript; charset=utf-8",
	".json":        "application/json; charset=utf-8",
	".png":         "image/png",
	".svg":         "image/svg+xml",
	".txt":         "text/plain; charset=utf-8",
	".webmanifest": "application/manifest+json",
	".webp":        "image/webp",
	".woff2":       "font/woff2",
}

// content is a response body that is made once at start.
type content struct {
	body        []byte
	contentType string
	etag        string
}

func newContent(body []byte, contentType string) content {
	sum := sha256.Sum256(body)
	return content{body: body, contentType: contentType, etag: `"` + hex.EncodeToString(sum[:16]) + `"`}
}

// serve answers GET and HEAD, also with 304 if the client has the current
// version.
func (c content) serve(w http.ResponseWriter, r *http.Request, cacheControl string) {
	h := w.Header()
	h.Set("Content-Type", c.contentType)
	h.Set("Cache-Control", cacheControl)
	h.Set("ETag", c.etag)
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(c.body))
}

type handler struct {
	contact  *contact.Handler
	pages    map[string]content // language → landing page
	notFound map[string]content // language → 404 page
	static   map[string]content // path below web/static → file
	robots   content
	sitemap  content
}

// New renders the pages, reads the static files of files (directory
// "static") and returns the handler of the site.
func New(files fs.FS, contactHandler *contact.Handler) (http.Handler, error) {
	s := &handler{
		contact:  contactHandler,
		pages:    map[string]content{},
		notFound: map[string]content{},
		static:   map[string]content{},
		robots:   newContent([]byte(robotsTxt()), contentTypes[".txt"]),
		sitemap:  newContent([]byte(sitemapXML()), "application/xml; charset=utf-8"),
	}
	const html = "text/html; charset=utf-8"
	for _, lang := range []string{langEnglish, langGerman} {
		body, err := page.Render(lang)
		if err != nil {
			return nil, fmt.Errorf("render the page (%s): %w", lang, err)
		}
		s.pages[lang] = newContent(body, html)
		if body, err = page.NotFound(lang); err != nil {
			return nil, fmt.Errorf("render the 404 page (%s): %w", lang, err)
		}
		s.notFound[lang] = newContent(body, html)
	}
	if err := s.readStatic(files); err != nil {
		return nil, fmt.Errorf("read the static files: %w", err)
	}
	return httpx.Logging(httpx.SecurityHeaders(httpx.Recover(s))), nil
}

// readStatic loads all files below static/, except hidden files. Requests are
// answered from this map only, so there is no path traversal and no
// directory listing.
func (s *handler) readStatic(files fs.FS) error {
	return fs.WalkDir(files, "static", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasPrefix(d.Name(), ".") {
			return err
		}
		body, err := fs.ReadFile(files, name)
		if err != nil {
			return err
		}
		contentType, ok := contentTypes[path.Ext(name)]
		if !ok {
			contentType = "application/octet-stream"
		}
		s.static[strings.TrimPrefix(name, "static/")] = newContent(body, contentType)
		return nil
	})
}

// ServeHTTP implements http.Handler. The paths are compared exactly
// (no cleaning, no redirects of unclean paths).
func (s *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	switch p {
	case "/":
		w.Header().Set("Vary", "Accept-Language, Cookie")
		if allow(w, r, http.MethodGet) {
			s.home(w, r)
		}
	case "/de/":
		if allow(w, r, http.MethodGet) {
			s.page(w, r, langGerman)
		}
	case "/de":
		if allow(w, r, http.MethodGet) {
			redirect(w, r, "/de/", r.URL.RawQuery, http.StatusMovedPermanently)
		}
	case "/robots.txt":
		if allow(w, r, http.MethodGet) {
			s.robots.serve(w, r, cacheShort)
		}
	case "/sitemap.xml":
		if allow(w, r, http.MethodGet) {
			s.sitemap.serve(w, r, cacheShort)
		}
	case "/favicon.ico":
		s.file(w, r, "favicon.ico")
	case "/healthz":
		if allow(w, r, http.MethodGet) {
			w.Header().Set("Content-Type", contentTypes[".txt"])
			w.Header().Set("Cache-Control", "no-store")
			_, _ = io.WriteString(w, "ok\n")
		}
	case "/api/contact/challenge":
		if allow(w, r, http.MethodGet) {
			s.contact.Challenge(w, r)
		}
	case "/api/contact":
		if allow(w, r, http.MethodPost) {
			httpx.RequireJSON(s.contact.Send)(w, r)
		}
	default:
		switch {
		case strings.HasPrefix(p, "/static/"):
			s.file(w, r, strings.TrimPrefix(p, "/static/"))
		case p == "/api" || strings.HasPrefix(p, "/api/"):
			httpx.WriteError(w, httpx.NewError(http.StatusNotFound, httpx.KeyNotFound, nil, "not found"))
		default:
			s.pageNotFound(w, r)
		}
	}
}

// allow reports whether the request has the method of the route (GET routes
// also answer HEAD). Else it answers with 405.
func allow(w http.ResponseWriter, r *http.Request, method string) bool {
	if r.Method == method || (method == http.MethodGet && r.Method == http.MethodHead) {
		return true
	}
	allowed := method
	if method == http.MethodGet {
		allowed = "GET, HEAD"
	}
	w.Header().Set("Allow", allowed)
	if strings.HasPrefix(r.URL.Path, "/api/") {
		httpx.WriteError(w, httpx.NewError(http.StatusMethodNotAllowed, httpx.KeyMethodNotAllowed, nil, "method not allowed"))
	} else {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
	return false
}

func (s *handler) page(w http.ResponseWriter, r *http.Request, lang string) {
	w.Header().Set("Content-Security-Policy", contentSecurityPolicy)
	w.Header().Set("Content-Language", lang)
	s.pages[lang].serve(w, r, cacheRevalidate)
}

func (s *handler) pageNotFound(w http.ResponseWriter, r *http.Request) {
	lang := preferredLanguage(r)
	c := s.notFound[lang]
	h := w.Header()
	h.Set("Content-Security-Policy", contentSecurityPolicy)
	h.Set("Content-Language", lang)
	h.Set("Vary", "Accept-Language, Cookie")
	h.Set("Content-Type", c.contentType)
	h.Set("Content-Length", strconv.Itoa(len(c.body)))
	h.Set("Cache-Control", cacheRevalidate)
	w.WriteHeader(http.StatusNotFound)
	if r.Method != http.MethodHead {
		_, _ = w.Write(c.body)
	}
}

// file serves a static file. A request with the current content hash in "v"
// can be cached forever: a new content gets a new URL.
func (s *handler) file(w http.ResponseWriter, r *http.Request, name string) {
	c, ok := s.static[name]
	if !ok {
		s.pageNotFound(w, r)
		return
	}
	if !allow(w, r, http.MethodGet) {
		return
	}
	cacheControl := cacheShort
	if v := r.URL.Query().Get("v"); v != "" && v == page.AssetHash(name) {
		cacheControl = cacheImmutable
	}
	c.serve(w, r, cacheControl)
}

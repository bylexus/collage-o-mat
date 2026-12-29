package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"io"
	"io/fs"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"collageomat/internal/auth"
	"collageomat/internal/config"
)

const (
	password   = "correct horse"
	cookieName = "collageomat_test"
)

// server is the complete app behind a real HTTP server.
type server struct {
	*httptest.Server
	app *App
}

func testConfig(t *testing.T, mode auth.Mode) Config {
	t.Helper()
	return Config{Mode: mode, Native: noNative{}, Config: config.Config{
		DataDir: t.TempDir(), Secret: "app secret", CookieName: cookieName, ImportChunkMB: 1,
	}}
}

type noNative struct{}

func (noNative) SaveFile(context.Context, string) (string, bool, error) { return "", false, nil }
func (noNative) OpenURL(string) error                                   { return nil }

func startServer(t *testing.T, cfg Config) *server {
	t.Helper()
	a, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := a.Close(); err != nil {
			t.Error(err)
		}
	})
	s := &server{Server: httptest.NewServer(a.Handler()), app: a}
	t.Cleanup(s.Close)
	return s
}

func (s *server) addUser(t *testing.T, name string, isAdmin bool) uint {
	t.Helper()
	u := &auth.User{Username: name, IsAdmin: isAdmin}
	if err := auth.CreateUser(t.Context(), auth.NewGormStore(s.app.gdb), u, password); err != nil {
		t.Fatal(err)
	}
	return u.ID
}

// client is a browser with its own cookies.
type client struct {
	server *server
	http   *http.Client
}

func (s *server) newClient(t *testing.T) *client {
	t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	c := &client{server: s, http: &http.Client{Jar: jar}}
	t.Cleanup(c.http.CloseIdleConnections)
	return c
}

func (s *server) login(t *testing.T, name string) *client {
	t.Helper()
	c := s.newClient(t)
	c.postLogin(t, name, password).want(t, http.StatusOK, "")
	return c
}

func (c *client) postLogin(t *testing.T, name, password string) response {
	t.Helper()
	return c.json(t, "POST", "/api/auth/login", fmt.Sprintf(`{"username":%q,"password":%q}`, name, password))
}

type response struct {
	name   string // method and path
	status int
	header http.Header
	body   string
}

func (c *client) send(t *testing.T, method, path, contentType string, body []byte) response {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), method, c.server.URL+path, bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response{name: method + " " + path, status: resp.StatusCode, header: resp.Header, body: string(b)}
}

func (c *client) json(t *testing.T, method, path, body string) response {
	t.Helper()
	return c.send(t, method, path, "application/json", []byte(body))
}

func (c *client) get(t *testing.T, path string) response {
	t.Helper()
	return c.send(t, "GET", path, "", nil)
}

// want checks the status and, if key is not empty, the JSON error key.
func (r response) want(t *testing.T, status int, key string) {
	t.Helper()
	var body struct {
		ErrorKey string `json:"errorKey"`
	}
	if key != "" {
		_ = json.Unmarshal([]byte(r.body), &body)
	}
	if r.status != status || body.ErrorKey != key {
		t.Errorf("%s: %d %.200s, want %d %q", r.name, r.status, r.body, status, key)
	}
}

// id returns the field id of a created object.
func (r response) id(t *testing.T) string {
	t.Helper()
	var body struct {
		ID json.RawMessage `json:"id"`
	}
	if err := json.Unmarshal([]byte(r.body), &body); err != nil || r.status != http.StatusCreated || len(body.ID) == 0 {
		t.Fatalf("%s: %d %s, want a new object", r.name, r.status, r.body)
	}
	return strings.Trim(string(body.ID), `"`)
}

func pngBytes(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewGray(image.Rect(0, 0, 20, 10))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// route is an API route, e.g. {"GET", "/api/collages/{id}"}.
type route struct{ method, path string }

func (r route) String() string { return r.method + " " + r.path }

// needsSession is false for the routes that work without a login.
func (r route) needsSession() bool {
	return !slices.Contains([]string{
		"GET /api/health", "POST /api/auth/login", "POST /api/auth/logout",
		"POST /api/auth/passkey/begin", "POST /api/auth/passkey/finish",
	}, r.String())
}

func (r route) isAdmin() bool   { return strings.HasPrefix(r.path, "/api/admin/") }
func (r route) isDesktop() bool { return strings.HasPrefix(r.path, "/api/desktop/") }

// fill replaces the path parameters; the default is "1".
func (r route) fill(params map[string]string) string {
	return regexp.MustCompile(`\{\w+\}`).ReplaceAllStringFunc(r.path, func(p string) string {
		if v, ok := params[strings.Trim(p, "{}")]; ok {
			return v
		}
		return "1"
	})
}

var routePattern = regexp.MustCompile(`"((?:GET|HEAD|POST|PUT|PATCH|DELETE) )(/api/[^"]*)?"( ?\+ ?CallbackPath)?`)

// allRoutes finds the routes in the source code, so that these tests also check
// each new route. (http.ServeMux cannot list its routes.)
func allRoutes(t *testing.T) []route {
	t.Helper()
	var routes []route
	err := filepath.WalkDir("..", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return err
		}
		source, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for _, m := range routePattern.FindAllStringSubmatch(string(source), -1) {
			r := route{strings.TrimSpace(m[1]), m[2]}
			if m[3] != "" {
				r.path = "/api/googlephotos/oauth/callback"
			}
			if r.path != "" {
				routes = append(routes, r)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(routes) < 50 || !slices.Contains(routes, route{"GET", "/api/googlephotos/oauth/callback"}) {
		t.Fatalf("only %d routes found: the search does not work any more", len(routes))
	}
	return routes
}

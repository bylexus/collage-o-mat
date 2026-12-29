package googlephotos

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"

	"collageomat/internal/apperr"
	"collageomat/internal/connector"
	"collageomat/internal/httpapi"
)

const (
	alex, sam   = uint(1), uint(2)
	connectorID = uint(7)
	otherID     = uint(8) // another connector of alex
	accessToken = "secret-token"
	secret      = "secret-client"
	redirectURI = "https://collages.example.com/api/googlephotos/oauth/callback"
	pickerURL   = "https://photos.google.com/picker/1"
	photoURL    = "https://lh3.googleusercontent.com/secret-url"
)

func configFor(secret string) json.RawMessage {
	b, _ := json.Marshal(Config{ClientID: "client", ClientSecret: secret, RedirectURI: redirectURI})
	return b
}

// fakeLoader has the Google Photos connectors of alex.
type fakeLoader map[uint]json.RawMessage

func (l fakeLoader) LoadConfig(_ context.Context, userID, id uint) (connector.Connector, json.RawMessage, error) {
	config, ok := l[id]
	if userID != alex || !ok {
		return connector.Connector{}, nil, apperr.ErrNotFound
	}
	return connector.Connector{Type: Type}, config, nil
}

// fakeGoogle is the HTTP transport of the service. It answers the requests
// with the handlers of routes ("METHOD host/path", like http.ServeMux), so no
// request leaves the test.
type fakeGoogle struct {
	svc    *Service
	loader fakeLoader

	mu     sync.Mutex
	routes map[string]http.HandlerFunc
	calls  []*http.Request
}

func newGoogle(t *testing.T) *fakeGoogle {
	t.Helper()
	g := &fakeGoogle{loader: fakeLoader{connectorID: configFor(secret), otherID: configFor("other")}}
	g.routes = map[string]http.HandlerFunc{
		"POST oauth2.googleapis.com/token":                     answer(`{"access_token":"` + accessToken + `","token_type":"Bearer","expires_in":3600}`),
		"POST photospicker.googleapis.com/v1/sessions":         answer(`{"id":"s1","pickerUri":"` + pickerURL + `"}`),
		"GET photospicker.googleapis.com/v1/sessions/s1":       answer(`{"id":"s1","mediaItemsSet":true}`),
		"DELETE photospicker.googleapis.com/v1/sessions/s1":    answer(`{}`),
		"GET photospicker.googleapis.com/v1/mediaItems":        answer(`{"mediaItems":[` + item("p1", "PHOTO", "image/jpeg") + `]}`),
		"GET lh3.googleusercontent.com/secret-url=w400-h400":   file("image/jpeg", "small"),
		"GET lh3.googleusercontent.com/secret-url=w2048-h2048": file("image/jpeg", "preview"),
		"GET lh3.googleusercontent.com/secret-url=d":           file("image/jpeg", "original"),
	}
	g.svc = NewService(g.loader)
	g.svc.http.Transport = g
	g.svc.client.http.Transport = g
	return g
}

// RoundTrip implements http.RoundTripper.
func (g *fakeGoogle) RoundTrip(r *http.Request) (*http.Response, error) {
	g.mu.Lock()
	g.calls = append(g.calls, r)
	mux := http.NewServeMux()
	for pattern, h := range g.routes {
		mux.HandleFunc(pattern, h)
	}
	g.mu.Unlock()
	rec := httptest.NewRecorder()
	served := r.Clone(r.Context())
	served.Host = r.URL.Host // empty after a redirect
	mux.ServeHTTP(rec, served)
	resp := rec.Result()
	resp.Request = r
	return resp, nil
}

func (g *fakeGoogle) setRoute(pattern string, h http.HandlerFunc) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.routes[pattern] = h
}

// countCalls returns the number of requests with the method to a path that
// contains path.
func (g *fakeGoogle) countCalls(method, path string) int {
	g.mu.Lock()
	defer g.mu.Unlock()
	n := 0
	for _, r := range g.calls {
		if r.Method == method && strings.Contains(r.URL.String(), path) {
			n++
		}
	}
	return n
}

// startSignin creates a pick without a token and returns its id and the OAuth
// state of the sign-in page.
func (g *fakeGoogle) startSignin(t *testing.T) (pickID, oauthState string) {
	t.Helper()
	pickID, openURL, err := g.svc.CreatePick(t.Context(), alex, connectorID)
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(openURL)
	if err != nil || u.Host != "accounts.google.com" || u.Query().Get("state") == "" {
		t.Fatalf("URL = %s, %v, want the sign-in page with a state", openURL, err)
	}
	return pickID, u.Query().Get("state")
}

// startPicking creates a pick and signs in.
func (g *fakeGoogle) startPicking(t *testing.T) (pickID string) {
	t.Helper()
	pickID, state := g.startSignin(t)
	if _, err := g.svc.Callback(t.Context(), alex, state, "code", ""); err != nil {
		t.Fatal(err)
	}
	return pickID
}

func (g *fakeGoogle) pick(t *testing.T, pickID string) pickView {
	t.Helper()
	p, err := g.svc.Pick(t.Context(), alex, connectorID, pickID)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

// finishPick creates a pick with the photo p1.
func (g *fakeGoogle) finishPick(t *testing.T) (pickID string) {
	t.Helper()
	pickID = g.startPicking(t)
	if p := g.pick(t, pickID); p.Status != statusDone || len(p.Items) != 1 {
		t.Fatalf("pick = %+v, want one photo", p)
	}
	return pickID
}

func item(id, kind, mimeType string) string {
	return `{"id":"` + id + `","type":"` + kind + `","mediaFile":{"baseUrl":"` + photoURL + `","mimeType":"` + mimeType + `"}}`
}

func answer(json string) http.HandlerFunc { return file("application/json", json) }

func file(contentType, content string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", contentType)
		_, _ = io.WriteString(w, content)
	}
}

func failure(status int, json string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = io.WriteString(w, json)
	}
}

// wantAPIError checks the HTTP status and the error key that the client gets,
// and that the error has no secrets.
func wantAPIError(t *testing.T, err error, status int, key string) {
	t.Helper()
	if err == nil {
		t.Errorf("no error, want %d %s", status, key)
		return
	}
	rec := httptest.NewRecorder()
	httpapi.WriteServiceError(rec, err)
	if rec.Code != status || !strings.Contains(rec.Body.String(), `"errorKey":"`+key+`"`) {
		t.Errorf("response = %d %s, want %d %q", rec.Code, rec.Body, status, key)
	}
	if text := err.Error() + rec.Body.String(); strings.Contains(text, "secret-") {
		t.Errorf("a secret is visible: %s", text)
	}
}

func readBody(t *testing.T, body io.ReadCloser) string {
	t.Helper()
	defer body.Close()
	b, err := io.ReadAll(body)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

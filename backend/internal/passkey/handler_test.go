package passkey

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"collageomat/internal/auth"
	"collageomat/internal/httpapi"
)

// sessionRecorder records the user of a successful login.
type sessionRecorder struct{ username string }

func (s *sessionRecorder) StartSession(_ http.ResponseWriter, _ *http.Request, user *auth.User, _ string) error {
	s.username = user.Username
	return nil
}

type noAvatars struct{}

func (noAvatars) AvatarVersion(context.Context, uint) (*int64, error) { return nil, nil }

// routes returns a function that sends a request of alex.
func (f *fixture) routes(sessions SessionStarter) func(method, path string, body any) *httptest.ResponseRecorder {
	mux := http.NewServeMux()
	requireAuth := auth.RequireLocalUser(auth.NewGormStore(f.gdb), f.alex.ID)
	NewHandler(f.svc, f.limiter, sessions, noAvatars{}).RegisterRoutes(mux, httpapi.Middleware(requireAuth))
	return func(method, path string, body any) *httptest.ResponseRecorder {
		b, _ := json.Marshal(body)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(string(b))))
		return rec
	}
}

func wantError(t *testing.T, rec *httptest.ResponseRecorder, status int, key string) {
	t.Helper()
	if rec.Code != status || !strings.Contains(rec.Body.String(), `"errorKey":"`+key+`"`) {
		t.Errorf("response = %d %s, want %d %q", rec.Code, rec.Body, status, key)
	}
}

func TestLoginRoute(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	a, _ := f.addPasskey(t, f.alex, "a")
	sessions := &sessionRecorder{}
	send := f.routes(sessions)
	finish := func(username string, change func(a *authenticator)) *httptest.ResponseRecorder {
		t.Helper()
		id, options := f.beginLogin(t)
		used := *a
		change(&used)
		return send("POST", "/api/auth/passkey/finish", finishLoginRequest{id, username, used.get(t, options)})
	}
	valid := func(*authenticator) {}
	unknown := func(a *authenticator) { a.id = []byte("unknown credential") }
	badSignature := func(a *authenticator) { a.key = newAuthenticator(t).key }

	// All failures look the same, so they tell nothing about the users.
	first := finish("alex", unknown)
	wantError(t, first, http.StatusUnauthorized, "auth.passkeyFailed")
	for name, rec := range map[string]*httptest.ResponseRecorder{
		"bad signature": finish("alex", badSignature), "name of another user": finish("sam", valid),
		"long name": finish(strings.Repeat("a", 1000), valid),
	} {
		if rec.Code != first.Code || rec.Body.String() != first.Body.String() {
			t.Errorf("%s: %d %s, want %s", name, rec.Code, rec.Body, first.Body)
		}
	}
	if sessions.username != "" {
		t.Fatalf("a failed login started a session of %s", sessions.username)
	}

	finish("alex", unknown) // the third failure for alex
	wantError(t, finish("alex", valid), http.StatusTooManyRequests, "auth.loginBlocked")
	if _, blocked := f.limiter.Attempt(auth.LoginKey("alex", "192.0.2.1")); !blocked {
		t.Error("the password login has another limiter")
	}
	f.clock.advance(time.Hour)
	if rec := finish("alex", valid); rec.Code != http.StatusOK || sessions.username != "alex" {
		t.Errorf("valid login: %d %s, session of %q", rec.Code, rec.Body, sessions.username)
	}
}

func TestLoginRouteBlocksParallelRequests(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	send := f.routes(&sessionRecorder{})
	var checked atomic.Int32
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() {
			rec := send("POST", "/api/auth/passkey/finish", finishLoginRequest{"unknown", "alex", json.RawMessage("{}")})
			if rec.Code != http.StatusTooManyRequests {
				checked.Add(1)
			}
		})
	}
	wg.Wait()
	if n := checked.Load(); n != 3 {
		t.Errorf("%d requests were checked, want 3", n)
	}
}

func TestPasskeyRoutes(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	send := f.routes(&sessionRecorder{})
	if body := send("GET", "/api/profile/passkeys", nil).Body.String(); strings.TrimSpace(body) != "[]" {
		t.Errorf("no passkeys: %s, want []", body)
	}

	rec := send("POST", "/api/profile/passkeys/begin", map[string]string{"name": "laptop"})
	var begin beginRegistrationResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &begin); err != nil || begin.CeremonyID == "" {
		t.Fatalf("begin = %d %s, %v", rec.Code, rec.Body, err)
	}
	a := newAuthenticator(t)
	rec = send("POST", "/api/profile/passkeys/finish", finishRegistrationRequest{begin.CeremonyID, a.create(t, begin.Options)})
	if rec.Code != http.StatusCreated || !strings.Contains(rec.Body.String(), `"name":"laptop"`) {
		t.Errorf("finish = %d %s", rec.Code, rec.Body)
	}
	if body := send("GET", "/api/profile/passkeys", nil).Body.String(); strings.Contains(strings.ToLower(body), "credential") {
		t.Errorf("the list contains credential data: %s", body)
	}

	wantError(t, send("POST", "/api/profile/passkeys/finish", map[string]string{}), http.StatusBadRequest, "request.invalid")
	wantError(t, send("PUT", "/api/profile/passkey-only", map[string]string{}), http.StatusBadRequest, "request.invalid")
	rec = send("PUT", "/api/profile/passkey-only", map[string]any{"enabled": true, "currentPassword": password})
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"username":"alex"`) || !f.passkeyOnly(t, f.alex) {
		t.Errorf("passkey-only = %d %s", rec.Code, rec.Body)
	}
}

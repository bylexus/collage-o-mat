package auth

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"

	"collageomat/internal/httpapi"
)

const testCookieName = "test_session"

type noAvatars struct{}

func (noAvatars) AvatarVersion(context.Context, uint) (*int64, error) { return nil, nil }

// authApp is the auth handler with its routes and two extra test routes:
// GET /protected (session) and GET /admin (admin).
type authApp struct {
	*Handler
	store *GormStore
	gdb   *gorm.DB
	clock *testClock // of the login limiter
	mux   *http.ServeMux
}

func newAuthApp(t *testing.T) *authApp {
	t.Helper()
	store, gdb := newTestStore(t)
	limiter, clock := newTestLimiter()
	h, err := NewHandler(store, ModeServer, CookieOptions{Name: testCookieName, Secure: true}, limiter, noAvatars{})
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	h.RegisterRoutes(mux, h.RequireAuth)
	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	mux.Handle("GET /protected", h.RequireAuth(ok))
	mux.Handle("GET /admin", h.RequireAuth(h.RequireAdmin(ok)))
	return &authApp{Handler: h, store: store, gdb: gdb, clock: clock, mux: mux}
}

// request sends a request; token is the session cookie ("" = no cookie).
func (a *authApp) request(method, path, token, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		r.AddCookie(&http.Cookie{Name: testCookieName, Value: token})
	}
	rec := httptest.NewRecorder()
	a.mux.ServeHTTP(rec, r)
	return rec
}

func (a *authApp) postLogin(username, password, oldToken string) *httptest.ResponseRecorder {
	body, _ := json.Marshal(loginRequest{Username: username, Password: password})
	return a.request(http.MethodPost, "/api/auth/login", oldToken, string(body))
}

func wantStatus(t *testing.T, rec *httptest.ResponseRecorder, want int) {
	t.Helper()
	if rec.Code != want {
		t.Errorf("status = %d, want %d (body %s)", rec.Code, want, rec.Body)
	}
}

// sessionCookie returns the session cookie that the response sets, or nil.
func sessionCookie(rec *httptest.ResponseRecorder) *http.Cookie {
	for _, c := range rec.Result().Cookies() {
		if c.Name == testCookieName {
			return c
		}
	}
	return nil
}

func wantCookieCleared(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	if c := sessionCookie(rec); c == nil || c.Value != "" || c.MaxAge >= 0 {
		t.Errorf("cookie = %v, want a deleted cookie", c)
	}
}

func wantSessions(t *testing.T, gdb *gorm.DB, want ...uint) {
	t.Helper()
	if got := sessionIDs(t, gdb); !slices.Equal(got, want) {
		t.Errorf("sessions = %v, want %v", got, want)
	}
}

func TestLoginSuccess(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	user := addUser(t, app.store, "alex")

	rec := app.postLogin(" alex ", testPassword, "")
	wantStatus(t, rec, http.StatusOK)
	var resp UserResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.ID != user.ID || resp.Username != "alex" || resp.AppMode != ModeServer {
		t.Errorf("response = %+v", resp)
	}
	if strings.Contains(rec.Body.String(), user.PasswordHash) {
		t.Error("the response contains the password hash")
	}

	c := sessionCookie(rec)
	if c == nil {
		t.Fatal("no session cookie")
	}
	if !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.Path != "/" || c.Domain != "" {
		t.Errorf("cookie flags = %v", c)
	}
	if maxAge := time.Duration(c.MaxAge) * time.Second; maxAge > sessionLifetime || maxAge < sessionLifetime-time.Hour {
		t.Errorf("cookie max age = %v, want about %v", maxAge, sessionLifetime)
	}

	// A stolen database must not contain usable tokens.
	var sess Session
	if err := app.gdb.Take(&sess).Error; err != nil {
		t.Fatal(err)
	}
	if sess.UserID != user.ID || sess.TokenHash != hashToken(c.Value) || sess.TokenHash == c.Value {
		t.Errorf("stored session = %+v, want only the hash of the token", sess)
	}

	wantStatus(t, app.request(http.MethodGet, "/protected", c.Value, ""), http.StatusNoContent)
	if loadUser(t, app.store, user.ID).LastActiveAt == nil {
		t.Error("the login did not set the last activity")
	}
}

func TestLoginCookieNotSecureIfConfigured(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	app.cookie.Secure = false
	addUser(t, app.store, "alex")
	if c := sessionCookie(app.postLogin("alex", testPassword, "")); c == nil || c.Secure {
		t.Errorf("cookie = %v, want one without the Secure flag", c)
	}
}

// All failures give the same answer, so that nobody can find out which users
// exist.
func TestLoginFailuresHaveSameAnswer(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	addUser(t, app.store, "alex")
	setUserColumn(t, app.store, addUser(t, app.store, "inactive").ID, "is_active", false)
	setUserColumn(t, app.store, addUser(t, app.store, "passkey-only").ID, "password_login_disabled", true)

	want := app.postLogin("alex", "wrong password", "")
	wantErrorResponse(t, want, http.StatusUnauthorized, "auth.invalidLogin")

	tests := map[string]struct{ username, password string }{
		"unknown user":       {"nobody", testPassword},
		"inactive user":      {"inactive", testPassword},
		"passkey-only user":  {"passkey-only", testPassword},
		"empty password":     {"alex", ""},
		"empty username":     {"", testPassword},
		"SQL fragment":       {"alex' OR '1'='1", testPassword},
		"oversized username": {strings.Repeat("a", 65), testPassword},
		"oversized password": {"alex", testPassword + strings.Repeat("x", 72)},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			rec := app.postLogin(tt.username, tt.password, "")
			if rec.Code != want.Code || rec.Body.String() != want.Body.String() {
				t.Errorf("answer = %d %s, want %d %s", rec.Code, rec.Body, want.Code, want.Body)
			}
			if c := sessionCookie(rec); c != nil {
				t.Errorf("cookie = %v, want none", c)
			}
		})
	}
	wantSessions(t, app.gdb)
}

func TestLoginBlock(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	addUser(t, app.store, "alex")
	addUser(t, app.store, "sam")

	for range 3 {
		wantStatus(t, app.postLogin("alex", "wrong password", ""), http.StatusUnauthorized)
	}
	// Now also the correct password is refused.
	rec := app.postLogin("ALEX", testPassword, "")
	wantErrorResponse(t, rec, http.StatusTooManyRequests, "auth.loginBlocked")
	rec = app.postLogin("alex", testPassword, "")
	wantErrorResponse(t, rec, http.StatusTooManyRequests, "auth.loginBlocked")
	wantStatus(t, app.postLogin("sam", testPassword, ""), http.StatusOK)

	app.clock.advance(loginBlockDuration)
	wantStatus(t, app.postLogin("alex", testPassword, ""), http.StatusOK)
}

func TestLoginSuccessResetsFailures(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	addUser(t, app.store, "alex")
	for range 2 {
		for range 2 {
			wantStatus(t, app.postLogin("alex", "wrong password", ""), http.StatusUnauthorized)
		}
		wantStatus(t, app.postLogin("alex", testPassword, ""), http.StatusOK)
	}
}

// Failures of users that cannot log in count too, else the missing block
// would show that the user is special. Oversized input needs no entry.
func TestLoginFailuresCount(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	setUserColumn(t, app.store, addUser(t, app.store, "inactive").ID, "is_active", false)

	for _, username := range []string{"nobody", "inactive"} {
		for range 3 {
			wantStatus(t, app.postLogin(username, testPassword, ""), http.StatusUnauthorized)
		}
		wantStatus(t, app.postLogin(username, testPassword, ""), http.StatusTooManyRequests)
	}

	before := len(app.limiter.entries)
	app.postLogin(strings.Repeat("a", 65), testPassword, "")
	app.postLogin("other", strings.Repeat("a", 73), "")
	if got := len(app.limiter.entries); got != before {
		t.Errorf("%d limiter entries, want %d: oversized input was stored", got, before)
	}
}

func TestLoginBlockWithParallelRequests(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	addUser(t, app.store, "alex")

	codes := make([]int, 20)
	var wg sync.WaitGroup
	for i := range codes {
		wg.Go(func() { codes[i] = app.postLogin("alex", "wrong password", "").Code })
	}
	wg.Wait()

	checked := 0
	for _, code := range codes {
		if code == http.StatusUnauthorized {
			checked++
		}
	}
	if checked > maxLoginFailures {
		t.Errorf("%d passwords were checked, want at most %d", checked, maxLoginFailures)
	}
}

func TestLoginReplacesOldSession(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	alex, sam := addUser(t, app.store, "alex"), addUser(t, app.store, "sam")
	oldToken, _ := addSession(t, app.store, alex.ID, time.Hour)
	_, otherDevice := addSession(t, app.store, alex.ID, time.Hour)
	_, samSession := addSession(t, app.store, sam.ID, time.Hour)
	addSession(t, app.store, sam.ID, -time.Second) // expired

	rec := app.postLogin("alex", testPassword, oldToken)
	wantStatus(t, rec, http.StatusOK)

	if c := sessionCookie(rec); c == nil || c.Value == oldToken {
		t.Errorf("cookie = %v, want a new token", c)
	}
	wantStatus(t, app.request(http.MethodGet, "/protected", oldToken, ""), http.StatusUnauthorized)
	ids := sessionIDs(t, app.gdb)
	if len(ids) != 3 || ids[0] != otherDevice.ID || ids[1] != samSession.ID {
		t.Errorf("sessions = %v, want %d, %d and the new one", ids, otherDevice.ID, samSession.ID)
	}
}

func TestLogout(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	user := addUser(t, app.store, "alex")
	token, _ := addSession(t, app.store, user.ID, time.Hour)
	_, otherDevice := addSession(t, app.store, user.ID, time.Hour)

	rec := app.request(http.MethodPost, "/api/auth/logout", token, "")
	wantStatus(t, rec, http.StatusNoContent)
	wantCookieCleared(t, rec)
	wantSessions(t, app.gdb, otherDevice.ID)
	wantStatus(t, app.request(http.MethodGet, "/protected", token, ""), http.StatusUnauthorized)

	// Repeated, unknown and missing sessions give the same answer.
	for _, token := range []string{token, "unknown", ""} {
		rec := app.request(http.MethodPost, "/api/auth/logout", token, "")
		wantStatus(t, rec, http.StatusNoContent)
		wantCookieCleared(t, rec)
	}
	wantSessions(t, app.gdb, otherDevice.ID)
}

func TestRequireAuthRejects(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	user := addUser(t, app.store, "alex")
	valid, sess := addSession(t, app.store, user.ID, time.Hour)
	inactive := addUser(t, app.store, "inactive")
	inactiveToken, inactiveSess := addSession(t, app.store, inactive.ID, time.Hour)
	setUserColumn(t, app.store, inactive.ID, "is_active", false)
	expired, _ := addSession(t, app.store, user.ID, -time.Second)

	tests := map[string]string{
		"forged token":        "forged",
		"hash from the DB":    sess.TokenHash,
		"changed token":       valid[:len(valid)-1],
		"SQL fragment":        "' OR '1'='1",
		"oversized token":     strings.Repeat("a", 100_000),
		"inactive user":       inactiveToken,
		"expired session":     expired,
		"session of username": "alex",
	}
	for name, token := range tests {
		t.Run(name, func(t *testing.T) {
			rec := app.request(http.MethodGet, "/protected", token, "")
			wantErrorResponse(t, rec, http.StatusUnauthorized, "auth.unauthorized")
			wantCookieCleared(t, rec)
		})
	}
	t.Run("no cookie", func(t *testing.T) {
		wantErrorResponse(t, app.request(http.MethodGet, "/protected", "", ""),
			http.StatusUnauthorized, "auth.unauthorized")
	})
	t.Run("other cookie name", func(t *testing.T) {
		r := httptest.NewRequest(http.MethodGet, "/protected", nil)
		r.AddCookie(&http.Cookie{Name: "other", Value: valid})
		rec := httptest.NewRecorder()
		app.mux.ServeHTTP(rec, r)
		wantStatus(t, rec, http.StatusUnauthorized)
	})

	// Only the expired session was deleted.
	wantSessions(t, app.gdb, sess.ID, inactiveSess.ID)
	wantStatus(t, app.request(http.MethodGet, "/protected", valid, ""), http.StatusNoContent)
}

func TestRequireAuthContext(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	addUser(t, app.store, "other")
	user := addUser(t, app.store, "alex")
	token, sess := addSession(t, app.store, user.ID, time.Hour)

	var gotUser, gotSession uint
	h := app.RequireAuth(httpapi.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) error {
		gotUser, gotSession = UserID(r), SessionID(r)
		return nil
	}))
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.AddCookie(&http.Cookie{Name: testCookieName, Value: token})
	h.ServeHTTP(httptest.NewRecorder(), r)
	if gotUser != user.ID || gotSession != sess.ID {
		t.Errorf("user %d, session %d, want %d and %d", gotUser, gotSession, user.ID, sess.ID)
	}
}

func TestRequireAuthExtendsSession(t *testing.T) {
	t.Parallel()
	const day = 24 * time.Hour
	tests := map[string]struct {
		left       time.Duration
		wantExtend bool
	}{
		"less than 15 days left": {15*day - time.Minute, true},
		"more than 15 days left": {15*day + time.Minute, false},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app := newAuthApp(t)
			token, sess := addSession(t, app.store, addUser(t, app.store, "alex").ID, tt.left)

			rec := app.request(http.MethodGet, "/protected", token, "")
			wantStatus(t, rec, http.StatusNoContent)

			var got Session
			if err := app.gdb.Take(&got, sess.ID).Error; err != nil {
				t.Fatal(err)
			}
			cookie := sessionCookie(rec)
			if !tt.wantExtend {
				if cookie != nil || !got.ExpiresAt.Equal(sess.ExpiresAt) {
					t.Errorf("session was extended to %v, cookie %v", got.ExpiresAt, cookie)
				}
				return
			}
			if left := time.Until(got.ExpiresAt); left > 30*day || left < 30*day-time.Hour {
				t.Errorf("session expires in %v, want about 30 days", left)
			}
			if cookie == nil || cookie.Value != token || cookie.MaxAge <= int(29*day/time.Second) {
				t.Errorf("cookie = %v, want the same token with a new expiry", cookie)
			}
		})
	}
}

// The activity is written at most once per hour, to save writes.
func TestRequireAuthUpdatesActivity(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		age        time.Duration
		wantUpdate bool
	}{
		"59 minutes old": {59 * time.Minute, false},
		"61 minutes old": {61 * time.Minute, true},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			app := newAuthApp(t)
			user := addUser(t, app.store, "alex")
			token, _ := addSession(t, app.store, user.ID, 20*24*time.Hour)
			old := time.Now().UTC().Add(-tt.age)
			setUserColumn(t, app.store, user.ID, "last_active_at", old)

			wantStatus(t, app.request(http.MethodGet, "/protected", token, ""), http.StatusNoContent)
			got := loadUser(t, app.store, user.ID).LastActiveAt
			if got == nil || got.Equal(old) == tt.wantUpdate {
				t.Errorf("last activity = %v, before %v, want update: %v", got, old, tt.wantUpdate)
			}
		})
	}
}

func TestRequireAdmin(t *testing.T) {
	t.Parallel()
	app := newAuthApp(t)
	user, admin := addUser(t, app.store, "alex"), addUser(t, app.store, "admin")
	setUserColumn(t, app.store, admin.ID, "is_admin", true)
	userToken, _ := addSession(t, app.store, user.ID, time.Hour)
	adminToken, _ := addSession(t, app.store, admin.ID, time.Hour)

	wantStatus(t, app.request(http.MethodGet, "/admin", adminToken, ""), http.StatusNoContent)
	wantErrorResponse(t, app.request(http.MethodGet, "/admin", userToken, ""), http.StatusForbidden, "auth.forbidden")
	wantErrorResponse(t, app.request(http.MethodGet, "/admin", "", ""), http.StatusUnauthorized, "auth.unauthorized")

	// The role is checked for each request, not only at the login.
	setUserColumn(t, app.store, admin.ID, "is_admin", false)
	wantStatus(t, app.request(http.MethodGet, "/admin", adminToken, ""), http.StatusForbidden)

	// Without RequireAuth in front of it, it must not let anybody pass.
	rec := httptest.NewRecorder()
	app.RequireAdmin(http.NotFoundHandler()).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	wantStatus(t, rec, http.StatusUnauthorized)
}

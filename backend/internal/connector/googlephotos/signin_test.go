package googlephotos

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/httpapi"
	"collageomat/internal/testdb"
)

func TestSigninPage(t *testing.T) {
	t.Parallel()
	g := newGoogle(t)
	_, openURL, err := g.svc.CreatePick(t.Context(), alex, connectorID)
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(openURL)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	if q.Get("client_id") != "client" || q.Get("redirect_uri") != redirectURI || q.Get("scope") != Scope {
		t.Errorf("sign-in page = %s", openURL)
	}
	if strings.Contains(openURL, secret) {
		t.Error("the client secret is sent to the browser")
	}
	_, first := g.startSignin(t)
	if _, second := g.startSignin(t); first == second || len(first) < 40 {
		t.Errorf("states %q and %q, want long random values", first, second)
	}
}

func TestCallback(t *testing.T) {
	t.Parallel()
	g := newGoogle(t)
	pickID, state := g.startSignin(t)
	got, err := g.svc.Callback(t.Context(), alex, state, "code", "")
	if err != nil || got != pickerURL+"/autoclose" {
		t.Errorf("picker = %q, %v", got, err)
	}
	if p, err := g.svc.state.view(alex, connectorID, pickID); err != nil || p.Status != statusPicking {
		t.Errorf("pick = %+v, %v, want picking", p, err)
	}
	// The next pick needs no sign-in.
	if _, openURL, err := g.svc.CreatePick(t.Context(), alex, connectorID); err != nil || openURL != pickerURL+"/autoclose" {
		t.Errorf("second pick: %q, %v, want the picker", openURL, err)
	}
	// Another connector does not use this token.
	if _, openURL, err := g.svc.CreatePick(t.Context(), alex, otherID); err != nil || !strings.Contains(openURL, "accounts.google.com") {
		t.Errorf("other connector: %q, %v, want the sign-in page", openURL, err)
	}
}

// The state protects against a sign-in that another person started.
func TestCallbackChecksState(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		g := newGoogle(t)
		reject := func(name string, userID uint, state string) {
			t.Helper()
			before := g.countCalls("POST", "token")
			_, err := g.svc.Callback(t.Context(), userID, state, "code", "")
			if d, _ := apperr.DetailOf(err); d.Key != "googlePhotos.stateInvalid" {
				t.Errorf("%s: err = %v, want an invalid state", name, err)
			}
			if g.countCalls("POST", "token") != before {
				t.Errorf("%s: the code was sent to Google", name)
			}
		}
		pickID, state := g.startSignin(t)
		reject("empty", alex, "")
		reject("forged", alex, "forged")
		reject("changed", alex, state+"x")
		reject("pick id", alex, pickID)
		reject("other user", sam, state)
		reject("no user", 0, state)

		// The attempts did not use up the state of alex.
		if _, err := g.svc.Callback(t.Context(), alex, state, "code", ""); err != nil {
			t.Error(err)
		}
		reject("used twice", alex, state)

		g.loader[connectorID] = configFor("new secret") // needs a new sign-in
		_, state = g.startSignin(t)
		time.Sleep(10*time.Minute - time.Nanosecond)
		if _, err := g.svc.Callback(t.Context(), alex, state, "code", ""); err != nil {
			t.Errorf("just before the end: %v", err)
		}
		g.loader[connectorID] = configFor("third secret")
		pickID, state = g.startSignin(t)
		time.Sleep(10 * time.Minute)
		reject("expired", alex, state)
		if p := g.pick(t, pickID); p.Status != statusError || p.Error.Key != "googlePhotos.pickSigninTimeout" {
			t.Errorf("pick = %+v, want the timeout", p)
		}
	})
}

func TestCallbackFailureEndsPick(t *testing.T) {
	t.Parallel()
	const token = "POST oauth2.googleapis.com/token"
	const sessions = "POST photospicker.googleapis.com/v1/sessions"
	for name, tt := range map[string]struct {
		code, oauthError string
		prepare          func(g *fakeGoogle)
		wantStatus       int
		wantKey          string
	}{
		"cancelled":      {"", "access_denied", nil, 400, "googlePhotos.signinCancelled"},
		"other error":    {"code", "server_error", nil, 400, "googlePhotos.oauthError"},
		"no code":        {"", "", nil, 400, "googlePhotos.noCode"},
		"connector gone": {"code", "", func(g *fakeGoogle) { delete(g.loader, connectorID) }, 400, "googlePhotos.connectorGone"},
		"wrong secret": {"code", "", func(g *fakeGoogle) {
			g.setRoute(token, failure(401, `{"error":"invalid_client"}`))
		}, 502, "googlePhotos.signinRefused"},
		"Google is down": {"code", "", func(g *fakeGoogle) { g.setRoute(token, failure(503, "")) }, 502, "googlePhotos.signinRefusedStatus"},
		"no Google Photos": {"code", "", func(g *fakeGoogle) {
			g.setRoute(sessions, failure(400, `{"error":{"status":"FAILED_PRECONDITION"}}`))
		}, 502, "googlePhotos.noGooglePhotos"},
		"picker without https": {"code", "", func(g *fakeGoogle) {
			g.setRoute(sessions, answer(`{"id":"s1","pickerUri":"javascript:alert(1)"}`))
		}, 502, "upstream"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			g := newGoogle(t)
			pickID, state := g.startSignin(t)
			if tt.prepare != nil {
				tt.prepare(g)
			}
			_, err := g.svc.Callback(t.Context(), alex, state, tt.code, tt.oauthError)
			wantAPIError(t, err, tt.wantStatus, tt.wantKey)
			p, err := g.svc.state.view(alex, connectorID, pickID)
			if err != nil || p.Status != statusError || p.Error.Key != "googlePhotos.signinFailed" || p.Error.Params["reasonKey"] != tt.wantKey {
				t.Errorf("pick = %+v, %v, want the reason %s", p, err, tt.wantKey)
			}
		})
	}
}

func TestCallbackAfterDialogWasClosed(t *testing.T) {
	t.Parallel()
	g := newGoogle(t)
	pickID, state := g.startSignin(t)
	g.setRoute("POST photospicker.googleapis.com/v1/sessions", func(w http.ResponseWriter, r *http.Request) {
		if err := g.svc.DeletePick(r.Context(), alex, connectorID, pickID); err != nil {
			t.Error(err)
		}
		answer(`{"id":"s1","pickerUri":"`+pickerURL+`"}`)(w, r)
	})
	_, err := g.svc.Callback(t.Context(), alex, state, "code", "")
	wantAPIError(t, err, http.StatusBadRequest, "googlePhotos.selectionClosed")
	if g.countCalls("DELETE", "/sessions/s1") != 1 {
		t.Error("the unused session at Google was not deleted")
	}

	// Closed before the user comes back from the sign-in page.
	g.loader[connectorID] = configFor("new secret")
	pickID, state = g.startSignin(t)
	if err := g.svc.DeletePick(t.Context(), alex, connectorID, pickID); err != nil {
		t.Fatal(err)
	}
	_, err = g.svc.Callback(t.Context(), alex, state, "code", "")
	wantAPIError(t, err, http.StatusBadRequest, "googlePhotos.stateInvalid")
}

func TestCallbackPageEscapesError(t *testing.T) {
	t.Parallel()
	g := newGoogle(t)
	gdb := testdb.Open(t, &auth.User{})
	if err := gdb.Create(&auth.User{ID: alex, Username: "alex", PasswordHash: "x", IsActive: true}).Error; err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	NewHandler(g.svc).RegisterRoutes(mux, httpapi.Middleware(auth.RequireLocalUser(auth.NewGormStore(gdb), alex)))
	get := func(query url.Values) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest("GET", CallbackPath+"?"+query.Encode(), nil))
		return rec
	}
	_, state := g.startSignin(t)
	rec := get(url.Values{"state": {state}, "error": {"<script>alert(1)</script>"}})
	if body := rec.Body.String(); rec.Code != http.StatusBadRequest || strings.Contains(body, "<script") ||
		!strings.Contains(body, "&lt;script") || rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("page = %d %s", rec.Code, body)
	}

	_, state = g.startSignin(t)
	rec = get(url.Values{"state": {state}, "code": {"code"}})
	if rec.Code != http.StatusFound || rec.Header().Get("Location") != pickerURL+"/autoclose" || rec.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("success = %d %v, want a redirect to the picker", rec.Code, rec.Header())
	}
}

func TestTokenExpires(t *testing.T) {
	t.Parallel()
	hash := hashConfig(configFor(secret))
	synctest.Test(t, func(t *testing.T) {
		for name, tt := range map[string]struct{ expiresIn, want time.Duration }{
			"long token":  {time.Hour, 30 * time.Minute},
			"short token": {10 * time.Minute, 9 * time.Minute},
			"unknown":     {0, 30 * time.Minute},
		} {
			s := newState(time.Now)
			var expiry time.Time
			if tt.expiresIn > 0 {
				expiry = time.Now().Add(tt.expiresIn)
			}
			s.putToken(connectorID, hash, accessToken, expiry)
			if _, ok := s.token(connectorID, hashConfig(configFor("other"))); ok {
				t.Errorf("%s: the token is used for a changed config", name)
			}
			time.Sleep(tt.want - time.Nanosecond)
			if got, ok := s.token(connectorID, hash); !ok || got != accessToken {
				t.Errorf("%s: no token before %v", name, tt.want)
			}
			time.Sleep(time.Nanosecond)
			if _, ok := s.token(connectorID, hash); ok {
				t.Errorf("%s: token after %v", name, tt.want)
			}
		}
	})
}

func TestRevokedTokenNeedsNewSignin(t *testing.T) {
	t.Parallel()
	g := newGoogle(t)
	g.startPicking(t)
	g.setRoute("POST photospicker.googleapis.com/v1/sessions", failure(401, "{}"))
	g.startSignin(t) // fails if the URL is not the sign-in page
	if _, ok := g.svc.state.token(connectorID, hashConfig(configFor(secret))); ok {
		t.Error("the refused token is still stored")
	}
}

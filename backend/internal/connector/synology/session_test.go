package synology

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

const (
	listAlbums = apiBrowseAlbum + " list"
	thumbnail  = apiThumbnail + " get"
	download   = apiDownload + " download"
	listItems  = apiBrowseItem + " list"
	listShared = apiSharingMisc + " list_shared_with_me_album"
)

func TestSessionIsShared(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	nas.answers[listAlbums] = data(`{"list":[]}`)
	var wg sync.WaitGroup
	for range 10 {
		wg.Go(func() {
			if _, err := nas.svc.Albums(t.Context(), alex, connectorID); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if n := nas.loginCount(); n != 1 {
		t.Errorf("%d logins, want 1", n)
	}
}

func TestExpiredSessionLogsInAgain(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	nas.answers[listAlbums] = data(`{"list":[{"id":1}]}`)
	nas.answers[thumbnail] = file("image/jpeg", "x")
	if _, err := nas.svc.Albums(t.Context(), alex, connectorID); err != nil {
		t.Fatal(err)
	}
	nas.expire()
	if albums, err := nas.svc.Albums(t.Context(), alex, connectorID); err != nil || len(albums) != 1 {
		t.Errorf("albums = %v, %v", albums, err)
	}
	nas.expire()
	body, _, err := nas.svc.Thumbnail(t.Context(), alex, connectorID, "1", "1_2")
	if err != nil {
		t.Fatal(err)
	}
	_ = body.Close()
	if n := nas.loginCount(); n != 3 {
		t.Errorf("%d logins, want 3", n)
	}

	// The NAS refuses each session: only one new login, no loop.
	nas.answers[listAlbums] = failure(codeSessionTimeout)
	_, err = nas.svc.Albums(t.Context(), alex, connectorID)
	wantAPIError(t, err, http.StatusBadGateway, "synology.sessionInvalid")
	if n := nas.loginCount(); n != 4 {
		t.Errorf("%d logins, want 4", n)
	}
}

// DSM blocks the IP address of the server after some failed logins.
func TestFailedLoginIsNotRepeated(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	nas.answers[listAlbums] = data(`{"list":[]}`)
	nas.loader.config = configFor(nas.URL, "wrong")
	var wg sync.WaitGroup
	for range 5 {
		wg.Go(func() {
			_, err := nas.svc.Albums(t.Context(), alex, connectorID)
			wantAPIError(t, err, http.StatusBadGateway, "synology.loginWrongPassword")
		})
	}
	wg.Wait()
	if n := nas.loginCount(); n != 1 {
		t.Errorf("%d logins with the wrong password, want 1", n)
	}
	// A corrected password works at once.
	nas.loader.config = configFor(nas.URL, password)
	if _, err := nas.svc.Albums(t.Context(), alex, connectorID); err != nil {
		t.Error(err)
	}
}

func TestSessionLoginCooldown(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var s session
		logins := 0
		errLogin := errors.New("login failed")
		get := func() (string, error) {
			return s.get(t.Context(), func(context.Context) (string, error) {
				logins++
				if logins == 1 {
					return "", errLogin
				}
				return "sid", nil
			})
		}
		for range 2 {
			if _, err := get(); !errors.Is(err, errLogin) || logins != 1 {
				t.Errorf("err = %v, %d logins, want the first error", err, logins)
			}
			time.Sleep(time.Minute - time.Nanosecond)
		}
		time.Sleep(time.Nanosecond)
		if sid, err := get(); sid != "sid" || err != nil {
			t.Errorf("after the cooldown: %q, %v", sid, err)
		}

		// A late report about an old session does not end the new one.
		s.invalidate("old sid")
		if _, _ = get(); logins != 2 {
			t.Errorf("%d logins, want 2", logins)
		}
	})
}

// The login of a cancelled request goes on, because other requests wait for it.
func TestCancelledRequestDoesNotStopSharedLogin(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		var s session
		login := func(ctx context.Context) (string, error) {
			select {
			case <-ctx.Done():
				return "", ctx.Err()
			case <-time.After(time.Second):
				return "sid", nil
			}
		}
		first, cancel := context.WithCancel(t.Context())
		go func() { _, _ = s.get(first, login) }()
		synctest.Wait()
		waiting, cancelWaiting := context.WithCancel(t.Context())
		waitErr := make(chan error, 1)
		go func() {
			_, err := s.get(waiting, login)
			waitErr <- err
		}()
		synctest.Wait()
		cancel()
		cancelWaiting()
		if err := <-waitErr; !errors.Is(err, context.Canceled) {
			t.Errorf("a waiting request that is cancelled: %v", err)
		}
		if sid, err := s.get(t.Context(), login); sid != "sid" || err != nil {
			t.Errorf("other request: %q, %v, want the session of the first login", sid, err)
		}
	})
}

func TestConnectionTest(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	kind := NewKind()
	for _, tt := range []struct {
		password string
		answer   func(http.ResponseWriter, url.Values)
		wantKey  string // empty = OK
	}{
		{password, data(`{"list":[]}`), ""},
		{password, failure(codeNoPermission), "synology.noPermission"},
		{password, file("text/html", "<html>"), "synology.notJson"},
		{"wrong", nil, "synology.loginWrongPassword"},
		{"wrong", nil, "synology.loginWrongPassword"},
	} {
		nas.answers[listAlbums] = tt.answer
		before := nas.loginCount()
		res, err := kind.Test(t.Context(), configFor(nas.URL, tt.password))
		if err != nil || res.OK != (tt.wantKey == "") || res.ErrorKey != tt.wantKey {
			t.Errorf("result = %+v, %v, want key %q", res, err, tt.wantKey)
		}
		wantNoSecrets(t, res.Error)
		if n := nas.loginCount() - before; n != 1 {
			t.Errorf("%d logins, want a real login for each test", n)
		}
		if tt.password == password {
			nas.wantParams(t, map[string]string{"api": apiAuth, "method": "logout"})
		}
	}
	nas.Close()
	if res, err := kind.Test(t.Context(), configFor(nas.URL, password)); err != nil || res.ErrorKey != "synology.unreachable" {
		t.Errorf("NAS is off: %+v, %v", res, err)
	}
}

func TestSecretsAreNotSentToOtherHost(t *testing.T) {
	t.Parallel()
	var requests atomic.Int32
	evil := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { requests.Add(1) }))
	t.Cleanup(evil.Close)
	redirect := func(w http.ResponseWriter, params url.Values) {
		w.Header().Set("Location", evil.URL+"/?"+params.Encode())
		w.WriteHeader(http.StatusTemporaryRedirect)
	}
	nas := newNAS(t)
	nas.answers[listAlbums], nas.answers[thumbnail] = redirect, redirect
	_, err := nas.svc.Albums(t.Context(), alex, connectorID)
	wantAPIError(t, err, http.StatusBadGateway, "synology.unreachable")
	_, _, err = nas.svc.Thumbnail(t.Context(), alex, connectorID, "1", "1_2")
	wantAPIError(t, err, http.StatusBadGateway, "synology.unreachable")

	// The login request has the password.
	login := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { redirect(w, nil) }))
	t.Cleanup(login.Close)
	nas.loader.config = configFor(login.URL, password)
	_, err = nas.svc.Albums(t.Context(), alex, connectorID)
	wantAPIError(t, err, http.StatusBadGateway, "synology.unreachable")
	if n := requests.Load(); n != 0 {
		t.Errorf("the other host got %d requests", n)
	}
}

func TestCertificateIsCheckedByDefault(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	nas.answers[listAlbums] = data(`{"list":[]}`)
	tls := httptest.NewTLSServer(nas.Config.Handler) // self-signed certificate
	t.Cleanup(tls.Close)
	nas.loader.config = configFor(tls.URL, password)
	_, err := nas.svc.Albums(t.Context(), alex, connectorID)
	wantAPIError(t, err, http.StatusBadGateway, "synology.unreachableCertificate")
	if nas.loginCount() != 0 {
		t.Error("the password was sent to a server with an unknown certificate")
	}

	config, _ := NewKind().BuildConfig([]byte(`{"url":"`+tls.URL+`","account":"photos","password":"`+password+`","skipTlsVerify":true}`), nil)
	nas.loader.config = config
	if _, err := nas.svc.Albums(t.Context(), alex, connectorID); err != nil {
		t.Errorf("without the check: %v", err)
	}
}

package googlephotos

import (
	"errors"
	"net/http"
	"testing"
	"testing/synctest"
	"time"

	"collageomat/internal/apperr"
	"collageomat/internal/photo"
)

const (
	getSession = "GET photospicker.googleapis.com/v1/sessions/s1"
	listItems  = "GET photospicker.googleapis.com/v1/mediaItems"
)

func TestPickListsPhotos(t *testing.T) {
	t.Parallel()
	g := newGoogle(t)
	pickID := g.startPicking(t)
	g.setRoute(getSession, answer(`{"id":"s1","pollingConfig":{"pollInterval":"5s","timeoutIn":"100s"}}`))
	if p := g.pick(t, pickID); p.Status != statusPicking || p.PollInterval != 5*time.Second || len(p.Items) != 0 {
		t.Errorf("pick = %+v, want picking", p)
	}

	g.setRoute(getSession, answer(`{"id":"s1","mediaItemsSet":true}`))
	g.setRoute(listItems, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("pageToken") == "" {
			answer(`{"mediaItems":[`+item("p1", "PHOTO", "image/jpeg")+`,`+item("v1", "VIDEO", "video/mp4")+`],"nextPageToken":"2"}`)(w, r)
			return
		}
		answer(`{"mediaItems":[`+item("p2", "PHOTO", "image/heic")+`]}`)(w, r)
	})
	p := g.pick(t, pickID)
	if p.Status != statusDone || len(p.Items) != 2 || p.Items[0].ID != "p1" || p.Items[1].ID != "p2" || p.SkippedVideos != 1 {
		t.Errorf("pick = %+v, want the photos of both pages and 1 skipped video", p)
	}
	// A finished pick asks Google no more.
	calls := g.countCalls("GET", "/sessions/")
	g.pick(t, pickID)
	if g.countCalls("GET", "/sessions/") != calls {
		t.Error("the finished pick was requested again")
	}
}

func TestPickErrors(t *testing.T) {
	t.Parallel()
	for name, tt := range map[string]struct {
		answer     http.HandlerFunc
		wantStatus pickStatus
		wantKey    string
	}{
		"signed out":      {failure(401, "{}"), statusError, "googlePhotos.pickSigninExpired"},
		"session is gone": {failure(404, "{}"), statusError, "googlePhotos.pickPickerExpired"},
		"refused":         {failure(403, "{}"), statusError, "googlePhotos.forbidden"},
		"no time left":    {answer(`{"pollingConfig":{"timeoutIn":"0s"}}`), statusError, "googlePhotos.pickPickerTimeout"},
		"session expired": {answer(`{"expireTime":"2020-01-01T00:00:00Z"}`), statusError, "googlePhotos.pickPickerTimeout"},
		"Google is down":  {failure(503, "{}"), statusPicking, ""}, // the client asks again
	} {
		g := newGoogle(t)
		pickID := g.startPicking(t)
		g.setRoute(getSession, tt.answer)
		if p := g.pick(t, pickID); p.Status != tt.wantStatus || p.Error.Key != tt.wantKey {
			t.Errorf("%s: pick = %+v, want %s %q", name, p, tt.wantStatus, tt.wantKey)
		}
	}
}

func TestPickBelongsToUserAndConnector(t *testing.T) {
	t.Parallel()
	g := newGoogle(t)
	pickID := g.finishPick(t)
	for name, c := range map[string]struct {
		userID, connectorID uint
		pickID              string
	}{
		"other user": {sam, connectorID, pickID}, "other connector": {alex, otherID, pickID},
		"unknown connector": {alex, 99, pickID}, "unknown pick": {alex, connectorID, "x"},
	} {
		_, pickErr := g.svc.Pick(t.Context(), c.userID, c.connectorID, c.pickID)
		_, _, thumbErr := g.svc.Thumbnail(t.Context(), c.userID, c.connectorID, c.pickID, "p1")
		for op, err := range map[string]error{
			"Pick": pickErr, "Thumbnail": thumbErr,
			"DeletePick": g.svc.DeletePick(t.Context(), c.userID, c.connectorID, c.pickID),
		} {
			if !errors.Is(err, apperr.ErrNotFound) {
				t.Errorf("%s: %s: err = %v, want not found", name, op, err)
			}
		}
	}
	if _, err := g.svc.Source(t.Context(), sam, connectorID); !errors.Is(err, apperr.ErrNotFound) {
		t.Errorf("Source: err = %v, want not found", err)
	}
	// Photos of a pick cannot be imported through another connector.
	src, err := g.svc.Source(t.Context(), alex, otherID)
	if err != nil {
		t.Fatal(err)
	}
	_, err = src.Image(t.Context(), "p1", photo.SizePreview)
	wantAPIError(t, err, http.StatusBadRequest, "googlePhotos.selectionExpired")
	if p := g.pick(t, pickID); p.Status != statusDone {
		t.Errorf("pick = %+v, want no change", p)
	}
}

func TestDeletePick(t *testing.T) {
	t.Parallel()
	g := newGoogle(t)
	pickID := g.finishPick(t)
	if err := g.svc.DeletePick(t.Context(), alex, connectorID, pickID); err != nil {
		t.Fatal(err)
	}
	if g.countCalls("DELETE", "/sessions/s1") != 1 {
		t.Error("the session at Google was not deleted")
	}
	if _, err := g.svc.Pick(t.Context(), alex, connectorID, pickID); !errors.Is(err, apperr.ErrNotFound) {
		t.Errorf("err = %v, want not found", err)
	}
	src, err := g.svc.Source(t.Context(), alex, connectorID)
	if err != nil {
		t.Fatal(err)
	}
	_, err = src.Image(t.Context(), "p1", photo.SizePreview)
	wantAPIError(t, err, http.StatusBadRequest, "googlePhotos.selectionExpired")
}

func TestThumbnail(t *testing.T) {
	t.Parallel()
	g := newGoogle(t)
	pickID := g.finishPick(t)
	body, contentType, err := g.svc.Thumbnail(t.Context(), alex, connectorID, pickID, "p1")
	if err != nil {
		t.Fatal(err)
	}
	if got := readBody(t, body); got != "small" || contentType != "image/jpeg" {
		t.Errorf("thumbnail = %q %q", got, contentType)
	}
	if _, _, err := g.svc.Thumbnail(t.Context(), alex, connectorID, pickID, "x"); !errors.Is(err, apperr.ErrNotFound) {
		t.Errorf("unknown photo: %v, want not found", err)
	}
	const thumb = "GET lh3.googleusercontent.com/secret-url=w400-h400"
	g.setRoute(thumb, file("text/html", "<script>alert(1)</script>"))
	_, _, err = g.svc.Thumbnail(t.Context(), alex, connectorID, pickID, "p1")
	wantAPIError(t, err, http.StatusBadGateway, "googlePhotos.noImage")
	g.setRoute(thumb, failure(500, "{}"))
	_, _, err = g.svc.Thumbnail(t.Context(), alex, connectorID, pickID, "p1")
	wantAPIError(t, err, http.StatusBadGateway, "googlePhotos.requestFailed")
}

func TestSourceImage(t *testing.T) {
	t.Parallel()
	const original = "GET lh3.googleusercontent.com/secret-url=d"
	for name, tt := range map[string]struct {
		mimeType     string
		original     http.HandlerFunc
		size         photo.ImageSize
		wantBody     string
		wantFallback bool
	}{
		"preview":              {"image/jpeg", nil, photo.SizePreview, "preview", false},
		"original":             {"image/jpeg", file("image/jpeg", "original"), photo.SizeOriginal, "original", false},
		"HEIC":                 {"image/heic", nil, photo.SizeOriginal, "preview", true},
		"answer is other type": {"image/jpeg", file("image/heic", "x"), photo.SizeOriginal, "preview", true},
	} {
		g := newGoogle(t)
		g.setRoute(listItems, answer(`{"mediaItems":[`+item("p1", "PHOTO", tt.mimeType)+`]}`))
		if tt.original != nil {
			g.setRoute(original, tt.original)
		}
		g.finishPick(t)
		src, err := g.svc.Source(t.Context(), alex, connectorID)
		if err != nil {
			t.Fatal(err)
		}
		img, err := src.Image(t.Context(), "p1", tt.size)
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		if got := readBody(t, img.Body); got != tt.wantBody || img.Fallback != tt.wantFallback {
			t.Errorf("%s: %q, fallback %v, want %q, %v", name, got, img.Fallback, tt.wantBody, tt.wantFallback)
		}
		g.setRoute(original, file("text/html", "<html>"))
		if tt.mimeType == "image/jpeg" {
			_, err = src.Image(t.Context(), "p1", photo.SizeOriginal)
			wantAPIError(t, err, http.StatusBadGateway, "googlePhotos.noImage")
		}
	}
}

func TestTokenIsNotSentToOtherHost(t *testing.T) {
	t.Parallel()
	g := newGoogle(t)
	pickID := g.finishPick(t)
	redirected := false
	g.setRoute("GET lh3.googleusercontent.com/secret-url=w400-h400", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+accessToken {
			t.Error("the request to Google has no token")
		}
		http.Redirect(w, r, "https://evil.example/x", http.StatusFound)
	})
	g.setRoute("GET evil.example/x", func(w http.ResponseWriter, r *http.Request) {
		redirected = true
		if r.Header.Get("Authorization") != "" {
			t.Error("the other host got the token")
		}
		file("image/jpeg", "x")(w, r)
	})
	if body, _, err := g.svc.Thumbnail(t.Context(), alex, connectorID, pickID, "p1"); err == nil {
		_ = body.Close()
	}
	if !redirected {
		t.Error("test: the redirect was not followed")
	}
}

func TestPhotoURLMustBeHTTPS(t *testing.T) {
	t.Parallel()
	g := newGoogle(t)
	g.setRoute(listItems, answer(`{"mediaItems":[{"id":"p1","type":"PHOTO","mediaFile":{"baseUrl":"http://lh3.googleusercontent.com/a"}}]}`))
	pickID := g.finishPick(t)
	_, _, err := g.svc.Thumbnail(t.Context(), alex, connectorID, pickID, "p1")
	wantAPIError(t, err, http.StatusBadGateway, "upstream")
	if g.countCalls("GET", "http://") != 0 {
		t.Error("the token was sent without encryption")
	}
}

func TestPicksExpire(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := newState(time.Now)
		add := func() string {
			t.Helper()
			id, _, err := s.addPick(alex, connectorID, &pickingSession{ID: "s"})
			if err != nil {
				t.Fatal(err)
			}
			return id
		}
		exists := func(id string) bool {
			_, err := s.view(alex, connectorID, id)
			return err == nil
		}
		open, listed := add(), add()
		time.Sleep(30 * time.Minute)
		s.setItems(listed, []mediaItem{{ID: "p1"}}, 0)
		time.Sleep(30*time.Minute - time.Nanosecond)
		if !exists(open) {
			t.Error("the open pick ended before 1 hour")
		}
		time.Sleep(time.Nanosecond)
		if exists(open) || !exists(listed) {
			t.Error("after 1 hour: want only the listed pick")
		}
		time.Sleep(25*time.Minute - time.Nanosecond)
		if _, ok := s.item(alex, connectorID, "p1"); !ok || !exists(listed) {
			t.Error("the listed pick ended before 55 minutes")
		}
		time.Sleep(time.Nanosecond)
		if _, ok := s.item(alex, connectorID, "p1"); ok || exists(listed) {
			t.Error("the listed pick is there after 55 minutes")
		}

		// The sessions of expired picks are deleted at Google.
		s.putToken(connectorID, configHash{}, accessToken, time.Time{})
		if stale := s.sweep(); len(stale) != 2 || stale[0] != (staleSession{"s", accessToken}) {
			t.Errorf("stale sessions = %v, want 2", stale)
		}
		if len(s.picks) != 0 {
			t.Errorf("%d picks are left in the memory", len(s.picks))
		}
	})
}

func TestPicksPerUserAreLimited(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s := newState(time.Now)
		add := func(userID uint) error {
			_, _, err := s.addPick(userID, connectorID, nil)
			return err
		}
		for range 20 {
			if err := add(alex); err != nil {
				t.Fatal(err)
			}
		}
		wantAPIError(t, add(alex), http.StatusTooManyRequests, "googlePhotos.tooManyPicks")
		if err := add(sam); err != nil {
			t.Errorf("other user: %v", err)
		}
		time.Sleep(time.Hour)
		if err := add(alex); err != nil {
			t.Errorf("after the expiry: %v", err)
		}
	})
}

func TestOnePollAtATime(t *testing.T) {
	t.Parallel()
	s := newState(time.Now)
	id, _, err := s.addPick(alex, connectorID, &pickingSession{ID: "s"})
	if err != nil {
		t.Fatal(err)
	}
	begin := func() bool {
		_, ok, err := s.beginPoll(alex, connectorID, id)
		if err != nil {
			t.Error(err)
		}
		return ok
	}
	if !begin() || begin() {
		t.Error("want only the first poll")
	}
	s.endPoll(id)
	if !begin() {
		t.Error("no poll after the end of the first one")
	}
}

func TestPollInterval(t *testing.T) {
	t.Parallel()
	for in, want := range map[string]time.Duration{
		"": 3 * time.Second, "x": 3 * time.Second, "3.5s": 3500 * time.Millisecond, "0s": time.Second, "-5s": time.Second,
		"100h": 10 * time.Second,
	} {
		if got := pollInterval(&pollingConfig{PollInterval: in}); got != want {
			t.Errorf("%q: %v, want %v", in, got, want)
		}
	}
}

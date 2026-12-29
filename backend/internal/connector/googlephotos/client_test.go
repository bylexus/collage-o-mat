package googlephotos

import (
	"net/http"
	"testing"
)

// The access token must not be sent without encryption.
func TestRedirectOnlyToHTTPS(t *testing.T) {
	t.Parallel()
	for target, wantCalls := range map[string]int{
		"https://photospicker.googleapis.com/moved": 1,
		"http://photospicker.googleapis.com/moved":  0,
	} {
		g := newGoogle(t)
		g.setRoute("GET photospicker.googleapis.com/v1/sessions/s1", func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, target, http.StatusFound)
		})
		g.setRoute("GET photospicker.googleapis.com/moved", answer(`{"id":"s1"}`))
		_, err := g.svc.client.getSession(t.Context(), accessToken, "s1")
		if (err == nil) != (wantCalls == 1) {
			t.Errorf("redirect to %s: err = %v", target, err)
		}
		if n := g.countCalls("GET", "/moved"); n != wantCalls {
			t.Errorf("redirect to %s: %d requests to the target, want %d", target, n, wantCalls)
		}
	}
}

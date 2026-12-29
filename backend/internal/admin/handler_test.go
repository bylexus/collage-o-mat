package admin

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"collageomat/internal/auth"
	"collageomat/internal/httpapi"
)

// newRoutes returns the admin routes for requests of alex. (The checks of the
// session and of the admin role are tested in the packages auth and app.)
func newRoutes(f *fixture) http.Handler {
	mux := http.NewServeMux()
	noCheck := func(next http.Handler) http.Handler { return next }
	NewHandler(f.svc, noCheck).RegisterRoutes(mux, httpapi.Middleware(auth.RequireLocalUser(f.users, f.alex)))
	return mux
}

func send(h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
	return rec
}

// An old client that does not know a field must not reset it.
func TestUpdateNeedsAllFields(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.setColumn(t, f.sam, "max_storage_bytes", 5)
	routes := newRoutes(f)
	path := "/api/admin/users/" + strconv.Itoa(int(f.sam))
	before := f.state(t)
	for _, body := range []string{
		`{"isActive":true,"maxStorageBytes":null,"language":null}`,
		`{"isAdmin":false,"maxStorageBytes":null,"language":null}`,
		`{"isAdmin":false,"isActive":true,"language":null}`,
		`{"isAdmin":false,"isActive":true,"maxStorageBytes":null}`,
		`{"isAdmin":null,"isActive":true,"maxStorageBytes":null,"language":null}`,
	} {
		rec := send(routes, "PATCH", path, body)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"request.invalid"`) {
			t.Errorf("%s: %d %s, want 400 request.invalid", body, rec.Code, rec.Body)
		}
	}
	f.wantState(t, before)

	rec := send(routes, "PATCH", path, `{"isAdmin":false,"isActive":true,"maxStorageBytes":null,"language":null}`)
	if rec.Code != http.StatusOK || f.user(t, f.sam).MaxStorageBytes != nil {
		t.Errorf("all fields: %d %s, want 200 and the default limit", rec.Code, rec.Body)
	}
}

func TestResponsesHaveNoPasswordHash(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	routes := newRoutes(f)
	for _, rec := range []*httptest.ResponseRecorder{
		send(routes, "GET", "/api/admin/users", ""),
		send(routes, "POST", "/api/admin/users", `{"username":"kim","password":"`+newPassword+`"}`),
	} {
		body := strings.ToLower(rec.Body.String())
		if rec.Code >= 300 || strings.Contains(body, "hash") || strings.Contains(body, "password") {
			t.Errorf("response = %d %s", rec.Code, body)
		}
	}
}

func TestAvatarOfUser(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.addData(t, f.sam, "sam")
	routes := newRoutes(f)
	avatar := func(userID uint) *httptest.ResponseRecorder {
		return send(routes, "GET", "/api/admin/users/"+strconv.Itoa(int(userID))+"/avatar", "")
	}
	if rec := avatar(f.sam); rec.Code != 200 || rec.Header().Get("Content-Type") != "image/jpeg" ||
		!strings.Contains(rec.Header().Get("Cache-Control"), "private") {
		t.Errorf("avatar: %d %v", rec.Code, rec.Header())
	}
	for _, id := range []uint{f.alex, unknownUser} {
		if rec := avatar(id); rec.Code != http.StatusNotFound {
			t.Errorf("user %d without avatar: %d, want 404", id, rec.Code)
		}
	}
}

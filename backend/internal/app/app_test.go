package app

import (
	"cmp"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"testing"

	"collageomat/internal/auth"
	"collageomat/internal/jsoncol"
	"collageomat/internal/passkey"
)

func TestRoutesNeedSession(t *testing.T) {
	t.Parallel()
	s := startServer(t, testConfig(t, auth.ModeServer))
	anonymous, forged := s.newClient(t), s.newClient(t)
	serverURL, _ := url.Parse(s.URL)
	forged.http.Jar.SetCookies(serverURL, []*http.Cookie{{Name: cookieName, Value: "forged"}})
	for _, r := range allRoutes(t) {
		switch {
		case r.isDesktop():
			// The routes for the native window must not exist on a server.
			anonymous.json(t, r.method, r.fill(nil), "{}").want(t, http.StatusNotFound, "notFound")
		case r.needsSession():
			anonymous.json(t, r.method, r.fill(nil), "{}").want(t, http.StatusUnauthorized, "auth.unauthorized")
			forged.json(t, r.method, r.fill(nil), "{}").want(t, http.StatusUnauthorized, "auth.unauthorized")
		}
	}
	anonymous.get(t, "/api/health").want(t, http.StatusOK, "")
	anonymous.json(t, "POST", "/api/auth/logout", "").want(t, http.StatusNoContent, "")
	anonymous.json(t, "POST", "/api/auth/passkey/begin", "").want(t, http.StatusOK, "")
	anonymous.json(t, "POST", "/api/auth/passkey/finish", "{}").want(t, http.StatusUnauthorized, "auth.passkeyFailed")
}

func TestAdminRoutesNeedAdmin(t *testing.T) {
	t.Parallel()
	s := startServer(t, testConfig(t, auth.ModeServer))
	s.addUser(t, "admin", true)
	s.addUser(t, "sam", false)
	admin, sam := s.login(t, "admin"), s.login(t, "sam")
	n := 0
	for _, r := range allRoutes(t) {
		if !r.isAdmin() {
			continue
		}
		n++
		path := r.fill(map[string]string{"id": "4711"}) // no user
		sam.json(t, r.method, path, "{}").want(t, http.StatusForbidden, "auth.forbidden")
		if got := admin.json(t, r.method, path, "{}"); got.status == http.StatusForbidden || got.status == http.StatusUnauthorized {
			t.Errorf("%s as admin: %d %s", r, got.status, got.body)
		}
	}
	if n < 7 {
		t.Errorf("%d admin routes tested, want at least 7", n)
	}

	// A user cannot get the role with the own session.
	sam.json(t, "PUT", "/api/profile/language", `{"language":"de","isAdmin":true}`).want(t, http.StatusBadRequest, "request.invalidJson")
	sam.get(t, "/api/admin/users").want(t, http.StatusForbidden, "auth.forbidden")
}

// A form of another website can send only these content types without a
// preflight request.
func TestFormRequestsAreRejected(t *testing.T) {
	t.Parallel()
	s := startServer(t, testConfig(t, auth.ModeServer))
	s.addUser(t, "admin", true)
	admin := s.login(t, "admin")
	for _, r := range allRoutes(t) {
		if r.method == "GET" {
			continue
		}
		for _, contentType := range []string{"application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "text/plain", ""} {
			admin.send(t, r.method, r.fill(nil), contentType, []byte(`{"username":"admin"}`)).
				want(t, http.StatusUnsupportedMediaType, "request.unsupportedMediaType")
		}
	}
	admin.get(t, "/api/auth/me").want(t, http.StatusOK, "") // no logout by a form
}

func TestUnknownAPIPath(t *testing.T) {
	t.Parallel()
	s := startServer(t, testConfig(t, auth.ModeServer))
	s.addUser(t, "sam", false)
	for _, c := range []*client{s.newClient(t), s.login(t, "sam")} {
		for _, path := range []string{"/api/", "/api/unknown", "/api/collages/1/unknown", "/api/auth/login"} {
			r := c.get(t, path)
			r.want(t, http.StatusNotFound, "notFound")
			if ct := r.header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
				t.Errorf("%s: Content-Type %q, want JSON", path, ct)
			}
		}
	}
}

func TestLoginToLogout(t *testing.T) {
	t.Parallel()
	s := startServer(t, testConfig(t, auth.ModeServer))
	s.addUser(t, "sam", false)
	browser := s.newClient(t)
	browser.postLogin(t, "sam", "wrong password").want(t, http.StatusUnauthorized, "auth.invalidLogin")
	browser.get(t, "/api/auth/me").want(t, http.StatusUnauthorized, "auth.unauthorized")

	login := browser.postLogin(t, "sam", password)
	login.want(t, http.StatusOK, "")
	cookie := login.header.Get("Set-Cookie")
	if !strings.HasPrefix(cookie, cookieName+"=") || !strings.Contains(cookie, "HttpOnly") || !strings.Contains(cookie, "SameSite=Lax") {
		t.Errorf("cookie = %s", cookie)
	}
	me := browser.get(t, "/api/auth/me")
	me.want(t, http.StatusOK, "")
	if !strings.Contains(me.body, `"username":"sam"`) || me.body != login.body {
		t.Errorf("me = %s, want the answer of the login %s", me.body, login.body)
	}

	// A copy of the cookie must not work after the logout.
	thief := s.newClient(t)
	serverURL, _ := url.Parse(s.URL)
	thief.http.Jar.SetCookies(serverURL, browser.http.Jar.Cookies(serverURL))
	thief.get(t, "/api/auth/me").want(t, http.StatusOK, "")
	browser.json(t, "POST", "/api/auth/logout", "").want(t, http.StatusNoContent, "")
	browser.get(t, "/api/auth/me").want(t, http.StatusUnauthorized, "auth.unauthorized")
	thief.get(t, "/api/auth/me").want(t, http.StatusUnauthorized, "auth.unauthorized")
}

func TestPasswordChangeEndsOtherSessions(t *testing.T) {
	t.Parallel()
	s := startServer(t, testConfig(t, auth.ModeServer))
	s.addUser(t, "sam", false)
	s.addUser(t, "kim", false)
	browser, phone, kim := s.login(t, "sam"), s.login(t, "sam"), s.login(t, "kim")
	change := func(current string) response {
		return browser.json(t, "PUT", "/api/profile/password", `{"currentPassword":"`+current+`","newPassword":"a new password"}`)
	}
	change("wrong password").want(t, http.StatusBadRequest, "auth.wrongCurrentPassword")
	phone.get(t, "/api/auth/me").want(t, http.StatusOK, "")
	change(password).want(t, http.StatusNoContent, "")
	browser.get(t, "/api/auth/me").want(t, http.StatusOK, "")
	phone.get(t, "/api/auth/me").want(t, http.StatusUnauthorized, "auth.unauthorized")
	kim.get(t, "/api/auth/me").want(t, http.StatusOK, "")
	phone.postLogin(t, "sam", password).want(t, http.StatusUnauthorized, "auth.invalidLogin")
	phone.postLogin(t, "sam", "a new password").want(t, http.StatusOK, "")
}

// userData are the ids of the objects of one user.
type userData struct{ collage, photo, connector, upload, passkey string }

func addData(t *testing.T, s *server, c *client, userID uint) userData {
	t.Helper()
	var d userData
	d.collage = c.json(t, "POST", "/api/collages", `{"name":"private","settings":{}}`).id(t)
	upload := c.send(t, "POST", "/api/collages/"+d.collage+"/uploads", "image/png", pngBytes(t))
	_, rest, _ := strings.Cut(upload.body, `"id":`)
	d.photo, _, _ = strings.Cut(rest, ",")
	c.send(t, "PUT", "/api/collages/"+d.collage+"/thumbnail", "image/png", pngBytes(t))
	// Nothing listens on this port.
	d.connector = c.json(t, "POST", "/api/connectors",
		`{"type":"immich","name":"home","config":{"url":"http://127.0.0.1:1","apiKey":"key"}}`).id(t)
	d.upload = c.json(t, "POST", "/api/collage-imports", `{"size":4}`).id(t)
	p := passkey.Passkey{UserID: userID, CredentialID: d.collage, Credential: jsoncol.JSON("{}"), Name: "key"}
	if err := s.app.gdb.Create(&p).Error; err != nil {
		t.Fatal(err)
	}
	d.passkey = fmt.Sprint(p.ID)
	return d
}

// Each route with an id gives 404 for the objects of another user.
func TestUserCannotReachDataOfOtherUser(t *testing.T) {
	t.Parallel()
	s := startServer(t, testConfig(t, auth.ModeServer))
	alexID := s.addUser(t, "alex", false)
	s.addUser(t, "sam", true) // an admin has no access to the data either
	alex, sam := s.login(t, "alex"), s.login(t, "sam")
	data := addData(t, s, alex, alexID)
	samCollage := sam.json(t, "POST", "/api/collages", `{"name":"own","settings":{}}`).id(t)

	image := string(pngBytes(t))
	bodies := map[string]struct{ contentType, body string }{
		"PATCH /api/collages/{id}":                      {"application/json", `{"name":"x"}`},
		"POST /api/collages/{id}/duplicate":             {"application/json", `{"name":"x"}`},
		"PUT /api/collages/{id}/layout":                 {"application/json", `{"settings":{},"photos":[],"texts":[]}`},
		"PUT /api/collages/{id}/thumbnail":              {"image/png", image},
		"POST /api/collages/{id}/uploads":               {"image/png", image},
		"POST /api/collages/{id}/import":                {"application/json", `{"connectorId":` + data.connector + `,"assetIds":["a"]}`},
		"PUT /api/connectors/{id}":                      {"application/json", `{"name":"x","config":{"url":"http://127.0.0.1:1"}}`},
		"PUT /api/collage-imports/{id}/chunks/{number}": {"application/octet-stream", "data"},
	}
	send := func(c *client, r route) response {
		t.Helper()
		params := map[string]string{"photoId": data.photo, "number": "0"}
		for prefix, id := range map[string]string{
			"/api/collages/": data.collage, "/api/connectors/": data.connector,
			"/api/collage-imports/": data.upload, "/api/profile/passkeys/": data.passkey,
		} {
			if strings.HasPrefix(r.path, prefix) {
				params["id"] = id
			}
		}
		path := r.fill(params)
		if strings.HasSuffix(r.path, "/synology/assets/{assetId}/thumbnail") {
			path += "?key=1_1"
		}
		if body, ok := bodies[r.String()]; ok {
			return c.send(t, r.method, path, body.contentType, []byte(body.body))
		}
		contentType := "application/json"
		if r.method == "GET" {
			contentType = ""
		}
		return c.send(t, r.method, path, contentType, nil)
	}

	routes := slices.DeleteFunc(allRoutes(t), func(r route) bool {
		return !strings.Contains(r.path, "{id}") || r.isAdmin() || r.isDesktop()
	})
	private := []string{"/api/collages", "/api/collages/" + data.collage, "/api/connectors", "/api/profile/passkeys", "/api/profile/storage"}
	state := func() []string {
		contents := make([]string, len(private))
		for i, path := range private {
			contents[i] = alex.get(t, path).body
		}
		return contents
	}
	before := state()
	for _, r := range routes {
		if r.String() == "DELETE /api/collage-imports/{id}" {
			send(sam, r).want(t, http.StatusNoContent, "") // no error for an unknown upload, by design
			continue
		}
		if got := send(sam, r); got.status != http.StatusNotFound {
			t.Errorf("%s for data of alex: %d %.200s, want 404", r, got.status, got.body)
		}
	}
	// A connector of alex with a collage of sam.
	sam.json(t, "POST", "/api/collages/"+samCollage+"/import", `{"connectorId":`+data.connector+`,"assetIds":["a"]}`).
		want(t, http.StatusNotFound, "notFound")
	for _, path := range []string{"/api/connectors", "/api/profile/passkeys"} {
		if body := strings.TrimSpace(sam.get(t, path).body); body != "[]" {
			t.Errorf("%s of sam = %s, want []", path, body)
		}
	}
	if after := state(); !reflect.DeepEqual(after, before) {
		t.Errorf("the data of alex was changed: %q, want %q", after, before)
	}

	// The same requests find the data for alex, so the ids above are correct.
	// Deletes are last, the ones with the longest path first.
	order := func(r route) int {
		if r.method == "DELETE" {
			return 1000 - len(r.path)
		}
		return 0
	}
	slices.SortStableFunc(routes, func(a, b route) int { return cmp.Compare(order(a), order(b)) })
	for _, r := range routes {
		got := send(alex, r)
		notFound := got.status == http.StatusNotFound && !strings.Contains(r.path, "/googlephotos/")
		if notFound || got.status == http.StatusUnsupportedMediaType {
			t.Errorf("%s for alex: %d %s", r, got.status, got.body)
		}
	}
}

func TestDataSurvivesRestart(t *testing.T) {
	t.Parallel()
	cfg := testConfig(t, auth.ModeServer)
	a, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	u := &auth.User{Username: "sam"}
	if err := auth.CreateUser(t.Context(), auth.NewGormStore(a.gdb), u, password); err != nil {
		t.Fatal(err)
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	if err := a.Close(); err != nil {
		t.Errorf("second Close: %v", err)
	}
	startServer(t, cfg).login(t, "sam")
}

func TestNewRejectsBadConfig(t *testing.T) {
	t.Parallel()
	for name, change := range map[string]func(*Config){
		"no secret":              func(c *Config) { c.Secret = "" },
		"no mode":                func(c *Config) { c.Mode = "" },
		"unknown mode":           func(c *Config) { c.Mode = "x" },
		"desktop without window": func(c *Config) { c.Mode, c.Native = auth.ModeDesktop, nil },
	} {
		cfg := testConfig(t, auth.ModeServer)
		change(&cfg)
		if a, err := New(cfg); err == nil {
			_ = a.Close()
			t.Errorf("%s: no error", name)
		}
	}
}

// The desktop app has one local user without a login and without the modules
// of the server.
func TestDesktopMode(t *testing.T) {
	t.Parallel()
	c := startServer(t, testConfig(t, auth.ModeDesktop)).newClient(t)
	me := c.get(t, "/api/auth/me")
	me.want(t, http.StatusOK, "")
	if !strings.Contains(me.body, `"username":"local"`) || !strings.Contains(me.body, `"isAdmin":false`) {
		t.Errorf("me = %s, want the local user without the admin role", me.body)
	}
	c.json(t, "POST", "/api/collages", `{"name":"a","settings":{}}`).id(t)
	for _, r := range allRoutes(t) {
		serverOnly := r.isAdmin() || strings.Contains(r.path, "passkey") || strings.Contains(r.path, "/googlephotos/") ||
			r.path == "/api/auth/login" || r.path == "/api/auth/logout" || r.path == "/api/profile/password"
		if serverOnly {
			c.json(t, r.method, r.fill(nil), "{}").want(t, http.StatusNotFound, "notFound")
		}
	}
}

package profile

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"

	"collageomat/internal/auth"
	"collageomat/internal/httpapi"
	"collageomat/internal/imaging"
	"collageomat/internal/testdb"
)

// fixture has the profile routes for requests of alex. sam is another user
// with the avatar samAvatar.
type fixture struct {
	svc       *Service
	gdb       *gorm.DB
	routes    http.Handler
	alex, sam uint
	samAvatar []byte
}

type fakeStorage struct{}

func (fakeStorage) Usage(context.Context, uint) (used, limit int64, err error) { return 30, 100, nil }

func newFixture(t *testing.T, mode auth.Mode) *fixture {
	t.Helper()
	gdb := testdb.Open(t, &auth.User{}, &Avatar{})
	f := &fixture{gdb: gdb, svc: NewService(NewGormStore(gdb), imaging.NewDecodeLimiter(2))}
	for name, id := range map[string]*uint{"alex": &f.alex, "sam": &f.sam} {
		u := auth.User{Username: name, PasswordHash: "x", IsActive: true, Language: new("en")}
		if err := gdb.Create(&u).Error; err != nil {
			t.Fatal(err)
		}
		*id = u.ID
	}
	if err := f.svc.SetAvatar(t.Context(), f.sam, "image/png", bytes.NewReader(pngBytes(t, 7, 7))); err != nil {
		t.Fatal(err)
	}
	f.samAvatar = f.avatar(t, f.sam).Data

	mux := http.NewServeMux()
	requireAuth := auth.RequireLocalUser(auth.NewGormStore(gdb), f.alex)
	// No request of these tests reaches the password change (nil).
	NewHandler(f.svc, nil, fakeStorage{}, mode).RegisterRoutes(mux, httpapi.Middleware(requireAuth))
	f.routes = mux
	return f
}

func (f *fixture) send(method, path, contentType string, body io.Reader) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, body)
	r.Header.Set("Content-Type", contentType)
	rec := httptest.NewRecorder()
	f.routes.ServeHTTP(rec, r)
	return rec
}

func (f *fixture) sendAvatar(contentType string, data []byte) *httptest.ResponseRecorder {
	return f.send("PUT", "/api/profile/avatar", contentType, bytes.NewReader(data))
}

func (f *fixture) avatar(t *testing.T, userID uint) *Avatar {
	t.Helper()
	a, err := f.svc.Avatar(t.Context(), userID)
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func (f *fixture) wantSamUnchanged(t *testing.T) {
	t.Helper()
	if !bytes.Equal(f.avatar(t, f.sam).Data, f.samAvatar) {
		t.Error("the avatar of sam was changed")
	}
	if l := f.language(t, f.sam); l == nil || *l != "en" {
		t.Error("the language of sam was changed")
	}
}

func (f *fixture) language(t *testing.T, userID uint) *string {
	t.Helper()
	var u auth.User
	if err := f.gdb.First(&u, userID).Error; err != nil {
		t.Fatal(err)
	}
	return u.Language
}

func pngBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewGray(image.Rect(0, 0, w, h))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func wantError(t *testing.T, rec *httptest.ResponseRecorder, status int, key string) {
	t.Helper()
	if rec.Code != status || !strings.Contains(rec.Body.String(), `"errorKey":"`+key+`"`) {
		t.Errorf("response = %d %s, want %d %q", rec.Code, rec.Body, status, key)
	}
}

// wantUser checks that the response is the user DTO and returns the field.
func wantUser(t *testing.T, rec *httptest.ResponseRecorder, field string) any {
	t.Helper()
	var user map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &user); err != nil {
		t.Fatal(err)
	}
	value, ok := user[field]
	if rec.Code != http.StatusOK || user["username"] != "alex" || !ok {
		t.Fatalf("response = %d %s, want 200 and alex with %s", rec.Code, rec.Body, field)
	}
	return value
}

func TestSetAvatarStoresSmallSquareJPEG(t *testing.T) {
	t.Parallel()
	f := newFixture(t, auth.ModeServer)
	for name, tt := range map[string]struct{ w, h, wantEdge int }{
		"large landscape":  {1200, 600, 500},
		"large portrait":   {510, 1000, 500},
		"at the limit":     {500, 500, 500},
		"never made wider": {30, 20, 20},
		"one pixel":        {1, 1, 1},
	} {
		rec := f.sendAvatar("image/png", pngBytes(t, tt.w, tt.h))
		if wantUser(t, rec, "avatarVersion") == nil {
			t.Errorf("%s: the answer has no avatar version", name)
		}
		rec = f.send("GET", "/api/profile/avatar", "", nil)
		cfg, format, err := image.DecodeConfig(rec.Body)
		if err != nil || format != "jpeg" || cfg.Width != tt.wantEdge || cfg.Height != tt.wantEdge {
			t.Errorf("%s: %s %d x %d, err %v, want a JPEG of %d", name, format, cfg.Width, cfg.Height, err, tt.wantEdge)
		}
		if ct := rec.Header().Get("Content-Type"); ct != "image/jpeg" {
			t.Errorf("%s: Content-Type %q", name, ct)
		}
	}
	f.wantSamUnchanged(t)
}

// The browser caches the avatar forever: a new avatar needs a new version.
func TestReplacedAvatarHasNewVersion(t *testing.T) {
	t.Parallel()
	f := newFixture(t, auth.ModeServer)
	f.sendAvatar("image/png", pngBytes(t, 10, 10))
	old := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	err := f.gdb.Model(&Avatar{}).Where("user_id = ?", f.alex).
		UpdateColumns(map[string]any{"created_at": old, "updated_at": old}).Error
	if err != nil {
		t.Fatal(err)
	}
	version := func() int64 {
		t.Helper()
		v, err := f.svc.AvatarVersion(t.Context(), f.alex)
		if err != nil || v == nil {
			t.Fatalf("version = %v, err %v", v, err)
		}
		all, err := f.svc.AvatarVersions(t.Context())
		if err != nil || len(all) != 2 || all[f.alex] != *v {
			t.Errorf("versions of all users = %v, err %v, want %d for alex", all, err, *v)
		}
		return *v
	}
	if v := version(); v != old.UnixMilli() {
		t.Errorf("version = %d, want %d", v, old.UnixMilli())
	}
	before := f.avatar(t, f.alex)
	f.sendAvatar("image/png", pngBytes(t, 20, 20))
	if version() <= old.UnixMilli() {
		t.Error("the new avatar has the old version")
	}
	after := f.avatar(t, f.alex)
	if bytes.Equal(after.Data, before.Data) || !after.CreatedAt.Equal(old) {
		t.Error("want new data and the old creation time")
	}
	f.wantSamUnchanged(t)
}

func TestSetAvatarRejectsBadFile(t *testing.T) {
	t.Parallel()
	f := newFixture(t, auth.ModeServer)
	valid := pngBytes(t, 10, 10)
	f.sendAvatar("image/png", valid)
	before := f.avatar(t, f.alex)
	for name, tt := range map[string]struct {
		contentType string
		data        []byte
		wantStatus  int
		wantKey     string
	}{
		"SVG":                 {"image/svg+xml", []byte("<svg/>"), 400, "image.unsupported"},
		"HTML":                {"text/html", []byte("<html>"), 400, "image.unsupported"},
		"no content type":     {"", valid, 400, "image.unsupported"},
		"HTML as PNG":         {"image/png", []byte("<html>"), 400, "image.unsupported"},
		"cut":                 {"image/png", valid[:len(valid)/2], 400, "image.unreadable"},
		"empty":               {"image/png", nil, 400, "upload.empty"},
		"one byte over limit": {"image/png", padded(valid, MaxAvatarBytes+1), 413, "request.tooLarge"},
	} {
		t.Run(name, func(t *testing.T) {
			wantError(t, f.sendAvatar(tt.contentType, tt.data), tt.wantStatus, tt.wantKey)
		})
	}
	if !bytes.Equal(f.avatar(t, f.alex).Data, before.Data) {
		t.Error("a refused file changed the avatar")
	}
	if rec := f.sendAvatar("image/png", padded(valid, MaxAvatarBytes)); rec.Code != http.StatusOK {
		t.Errorf("file with exactly the maximum size: %d %s", rec.Code, rec.Body)
	}
}

// padded adds zeros after the end of the image, which decoders ignore.
func padded(data []byte, size int) []byte {
	return slices.Concat(data, make([]byte, size-len(data)))
}

func TestDeleteAvatar(t *testing.T) {
	t.Parallel()
	f := newFixture(t, auth.ModeServer)
	f.sendAvatar("image/png", pngBytes(t, 10, 10))
	for range 2 { // no avatar is not an error
		if v := wantUser(t, f.send("DELETE", "/api/profile/avatar", "", nil), "avatarVersion"); v != nil {
			t.Errorf("version = %v, want none", v)
		}
	}
	wantError(t, f.send("GET", "/api/profile/avatar", "", nil), http.StatusNotFound, "notFound")
	f.wantSamUnchanged(t)
}

func TestSetLanguage(t *testing.T) {
	t.Parallel()
	f := newFixture(t, auth.ModeServer)
	set := func(body string) *httptest.ResponseRecorder {
		return f.send("PUT", "/api/profile/language", "application/json", strings.NewReader(body))
	}
	if got := wantUser(t, set(`{"language":"de"}`), "language"); got != "de" || *f.language(t, f.alex) != "de" {
		t.Errorf("language = %v, want de", got)
	}
	wantError(t, set(`{}`), http.StatusBadRequest, "request.invalid")
	wantError(t, set(`{"language":"fr"}`), http.StatusBadRequest, "auth.languageInvalid")
	wantError(t, set(`{"language":""}`), http.StatusBadRequest, "auth.languageInvalid")
	if *f.language(t, f.alex) != "de" {
		t.Error("a refused value changed the language")
	}
	if got := wantUser(t, set(`{"language":null}`), "language"); got != nil || f.language(t, f.alex) != nil {
		t.Errorf("language = %v, want none", got)
	}
	f.wantSamUnchanged(t)
}

func TestStorageUsage(t *testing.T) {
	t.Parallel()
	f := newFixture(t, auth.ModeServer)
	rec := f.send("GET", "/api/profile/storage", "", nil)
	if got := strings.TrimSpace(rec.Body.String()); got != `{"usedBytes":30,"limitBytes":100}` {
		t.Errorf("storage = %s", got)
	}
}

// The local user of the desktop app has no password.
func TestDesktopHasNoPasswordChange(t *testing.T) {
	t.Parallel()
	f := newFixture(t, auth.ModeDesktop)
	rec := f.send("PUT", "/api/profile/password", "application/json", strings.NewReader(`{}`))
	if rec.Code != http.StatusNotFound {
		t.Errorf("status = %d, want 404", rec.Code)
	}
}

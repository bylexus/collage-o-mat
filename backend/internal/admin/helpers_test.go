package admin

import (
	"bytes"
	"errors"
	"image"
	"image/png"
	"io/fs"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/collage"
	"collageomat/internal/connector"
	"collageomat/internal/db"
	"collageomat/internal/filestore"
	"collageomat/internal/httpapi"
	"collageomat/internal/imaging"
	"collageomat/internal/jsoncol"
	"collageomat/internal/passkey"
	"collageomat/internal/photo"
	"collageomat/internal/profile"
	"collageomat/internal/quota"
	"collageomat/internal/settings"
	"collageomat/internal/testdb"
)

// fixture is an admin service with a real database, real files and the real
// services of the other packages.
type fixture struct {
	svc      *Service
	users    *auth.GormStore
	collages *collage.Service
	photos   *photo.Service
	profiles *profile.Service
	settings *settings.Service
	gdb      *gorm.DB
	dir      string // data directory with photos/ and thumbs/

	alex uint // the only admin
	sam  uint
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	gdb := testdb.Open(t, &auth.User{}, &auth.Session{}, &passkey.Passkey{}, &collage.Collage{},
		&collage.CollageText{}, &collage.CollageShape{}, &connector.Connector{}, &photo.Photo{}, &profile.Avatar{},
		&settings.SystemSetting{})
	f := &fixture{gdb: gdb, dir: t.TempDir(), users: auth.NewGormStore(gdb)}
	openFiles := func(name string) *filestore.Store {
		files, err := filestore.New(filepath.Join(f.dir, name))
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = files.Close() })
		return files
	}
	photoFiles, thumbFiles := openFiles("photos"), openFiles("thumbs")
	photoStore := photo.NewGormStore(gdb)
	decoder := imaging.NewDecodeLimiter(2)
	f.settings = settings.NewService(settings.NewGormStore(gdb))
	quotas := quota.NewService(quota.NewGormStore(gdb), photoStore, f.settings)
	f.collages = collage.NewService(collage.NewGormStore(gdb), photo.NewCollagePhotos(photoStore, photoFiles), quotas,
		db.NewTransactor(gdb), thumbFiles, decoder)
	f.photos = photo.NewService(photoStore, photoFiles, f.collages, nil, quotas, decoder)
	f.profiles = profile.NewService(profile.NewGormStore(gdb), decoder)
	f.svc = NewService(f.users, f.collages, quotas, f.profiles)

	f.alex = f.addUser(t, "alex", true)
	f.sam = f.addUser(t, "sam", false)
	return f
}

func (f *fixture) addUser(t *testing.T, name string, isAdmin bool) uint {
	t.Helper()
	u := auth.User{Username: name, PasswordHash: "old hash", IsActive: true, IsAdmin: isAdmin}
	if err := f.gdb.Create(&u).Error; err != nil {
		t.Fatal(err)
	}
	return u.ID
}

func (f *fixture) addSession(t *testing.T, userID uint, token string) {
	t.Helper()
	s := auth.Session{TokenHash: token, UserID: userID, ExpiresAt: time.Now().Add(time.Hour)}
	if err := f.gdb.Create(&s).Error; err != nil {
		t.Fatal(err)
	}
}

// addData gives the user at least one row in each table and files.
func (f *fixture) addData(t *testing.T, userID uint, name string) {
	t.Helper()
	ctx := t.Context()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	f.addSession(t, userID, "token of "+name)
	must(f.gdb.Create(&passkey.Passkey{
		UserID: userID, CredentialID: name, Credential: jsoncol.JSON("{}"), Name: "key",
	}).Error)
	con := connector.Connector{UserID: userID, Type: "immich", Name: "server", Config: "x"}
	must(f.gdb.Create(&con).Error)
	must(f.profiles.SetAvatar(ctx, userID, "image/png", bytes.NewReader(pngBytes(t, 20, 10))))
	for range 2 {
		c, err := f.collages.Create(ctx, userID, "holidays", jsoncol.JSON("{}"))
		must(err)
		res, err := f.photos.Upload(ctx, userID, c.ID, "image/png", bytes.NewReader(pngBytes(t, 30, 10)))
		must(err)
		must(f.gdb.Model(&res.Photos[0]).Update("connector_id", con.ID).Error)
		element := collage.TextData{ID: res.Photos[0].FileName, Props: jsoncol.JSON("{}")}
		must(f.collages.SaveLayout(ctx, userID, c.ID, collage.Layout{
			Settings: jsoncol.JSON("{}"), Photos: []collage.PhotoPropsUpdate{},
			Texts: []collage.TextData{element}, Shapes: []collage.ShapeData{element},
		}))
		must(f.collages.SetThumbnail(ctx, userID, c.ID, "image/png", bytes.NewReader(pngBytes(t, 40, 10))))
	}
}

// state is the content of all tables and files.
type state struct {
	rows  map[string][]map[string]any
	files map[string]string
}

func (f *fixture) state(t *testing.T) state {
	t.Helper()
	s := state{rows: make(map[string][]map[string]any), files: make(map[string]string)}
	tables, err := f.gdb.Migrator().GetTables()
	if err != nil {
		t.Fatal(err)
	}
	for _, table := range tables {
		if strings.HasPrefix(table, "sqlite_") {
			continue // e.g. the last used ids
		}
		var rows []map[string]any
		if err := f.gdb.Table(table).Order("1").Find(&rows).Error; err != nil {
			t.Fatal(err)
		}
		s.rows[table] = rows
	}
	err = filepath.WalkDir(f.dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := os.ReadFile(path)
		s.files[path] = string(b)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func (f *fixture) wantState(t *testing.T, want state) {
	t.Helper()
	got := f.state(t)
	for table := range want.rows {
		if !reflect.DeepEqual(got.rows[table], want.rows[table]) {
			t.Errorf("table %s = %v, want %v", table, got.rows[table], want.rows[table])
		}
	}
	if !reflect.DeepEqual(got.files, want.files) {
		t.Errorf("%d files, want the %d files from before", len(got.files), len(want.files))
	}
}

func (f *fixture) user(t *testing.T, id uint) *auth.User {
	t.Helper()
	u, err := f.users.FindUser(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func (f *fixture) setColumn(t *testing.T, userID uint, column string, value any) {
	t.Helper()
	if err := f.gdb.Model(&auth.User{}).Where("id = ?", userID).Update(column, value).Error; err != nil {
		t.Fatal(err)
	}
}

// sessions returns the tokens of all sessions.
func (f *fixture) sessions(t *testing.T) []string {
	t.Helper()
	var tokens []string
	if err := f.gdb.Model(&auth.Session{}).Order("id").Pluck("token_hash", &tokens).Error; err != nil {
		t.Fatal(err)
	}
	return tokens
}

func pngBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewGray(image.Rect(0, 0, w, h))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// wantAPIError checks the HTTP status and the error key that the client gets.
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
}

func wantNotFound(t *testing.T, err error) {
	t.Helper()
	if !errors.Is(err, apperr.ErrNotFound) {
		t.Errorf("err = %v, want not found", err)
	}
}

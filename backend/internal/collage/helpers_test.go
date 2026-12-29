package collage_test

import (
	"bytes"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"io/fs"
	"maps"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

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
	"collageomat/internal/photo"
	"collageomat/internal/quota"
	"collageomat/internal/settings"
	"collageomat/internal/testdb"
)

// These tests use the real photo package, which imports collage. So they are
// in the package collage_test.

// fixture is a collage service with a real database, real files and the real
// photo and quota services. The users alex and sam have no storage limit.
type fixture struct {
	svc    *collage.Service
	photos *photo.Service
	quotas *quota.Service
	gdb    *gorm.DB
	dir    string // data directory with photos/ and thumbs/

	alex, sam uint
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	gdb := testdb.Open(t, &auth.User{}, &collage.Collage{}, &collage.CollageText{}, &collage.CollageShape{},
		&connector.Connector{}, &photo.Photo{}, &settings.SystemSetting{})
	f := &fixture{gdb: gdb, dir: t.TempDir()}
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
	f.quotas = quota.NewService(quota.NewGormStore(gdb), photoStore, settings.NewService(settings.NewGormStore(gdb)))
	f.svc = collage.NewService(collage.NewGormStore(gdb), photo.NewCollagePhotos(photoStore, photoFiles), f.quotas,
		db.NewTransactor(gdb), thumbFiles, decoder)
	f.photos = photo.NewService(photoStore, photoFiles, f.svc, nil, f.quotas, decoder)

	for name, id := range map[string]*uint{"alex": &f.alex, "sam": &f.sam} {
		u := auth.User{Username: name, PasswordHash: "x", IsActive: true, MaxStorageBytes: new(int64(0))}
		if err := gdb.Create(&u).Error; err != nil {
			t.Fatal(err)
		}
		*id = u.ID
	}
	return f
}

func (f *fixture) addCollage(t *testing.T, userID uint, name string) uint {
	t.Helper()
	c, err := f.svc.Create(t.Context(), userID, name, jsoncol.JSON("{}"))
	if err != nil {
		t.Fatal(err)
	}
	return c.ID
}

// addPhoto uploads an image of w x 10 pixels.
func (f *fixture) addPhoto(t *testing.T, userID, collageID uint, w int) photo.Photo {
	t.Helper()
	res, err := f.photos.Upload(t.Context(), userID, collageID, "image/png", bytes.NewReader(pngBytes(t, w, 10)))
	if err != nil {
		t.Fatal(err)
	}
	return res.Photos[0]
}

func (f *fixture) save(t *testing.T, userID, collageID uint, layout collage.Layout) {
	t.Helper()
	if err := f.svc.SaveLayout(t.Context(), userID, collageID, layout); err != nil {
		t.Fatal(err)
	}
}

func (f *fixture) detail(t *testing.T, userID, collageID uint) *collage.Detail {
	t.Helper()
	d, err := f.svc.Detail(t.Context(), userID, collageID)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func (f *fixture) setLimit(t *testing.T, userID uint, limit int64) {
	t.Helper()
	if err := f.gdb.Model(&auth.User{}).Where("id = ?", userID).Update("max_storage_bytes", limit).Error; err != nil {
		t.Fatal(err)
	}
}

func (f *fixture) used(t *testing.T, userID uint) int64 {
	t.Helper()
	used, _, err := f.quotas.Usage(t.Context(), userID)
	if err != nil {
		t.Fatal(err)
	}
	return used
}

// state is everything that the service stores: the rows of the tables and the
// files. Compare two states to check that an operation changed nothing.
type state struct {
	rows  map[string][]map[string]any
	files map[string]string
}

func (f *fixture) state(t *testing.T) state {
	t.Helper()
	s := state{rows: make(map[string][]map[string]any), files: make(map[string]string)}
	for _, table := range []string{"collages", "photos", "collage_texts", "collage_shapes"} {
		var rows []map[string]any
		if err := f.gdb.Table(table).Order("id").Find(&rows).Error; err != nil {
			t.Fatal(err)
		}
		s.rows[table] = rows
	}
	// The parent directory shows files that were written outside of dir too.
	root := filepath.Dir(f.dir)
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasPrefix(d.Name(), "test.db") {
			return err
		}
		rel, _ := filepath.Rel(f.dir, path)
		b, err := os.ReadFile(path)
		s.files[filepath.ToSlash(rel)] = string(b)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// fileNames returns the names of the stored files, sorted.
func (f *fixture) fileNames(t *testing.T) []string {
	t.Helper()
	return slices.Sorted(maps.Keys(f.state(t).files))
}

func pngBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewGray(image.Rect(0, 0, w, h))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func jpegBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, image.NewGray(image.Rect(0, 0, w, h)), nil); err != nil {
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

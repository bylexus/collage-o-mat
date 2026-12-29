package photo

import (
	"bytes"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"io"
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
	"collageomat/internal/quota"
	"collageomat/internal/settings"
	"collageomat/internal/testdb"
)

// fixture is a photo service with a real database and real files. The users
// alex and sam have one collage each and no storage limit.
type fixture struct {
	svc      *Service
	store    *GormStore
	photos   *CollagePhotos
	files    *filestore.Store
	quotas   *quota.Service
	collages *collage.Service
	gdb      *gorm.DB
	dir      string // of the photo files
	sources  *fakeSources

	alex, sam               uint
	alexCollage, samCollage uint
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	gdb := testdb.Open(t, &auth.User{}, &collage.Collage{}, &collage.CollageText{}, &collage.CollageShape{},
		&connector.Connector{}, &Photo{}, &settings.SystemSetting{})
	f := &fixture{gdb: gdb, dir: t.TempDir(), store: NewGormStore(gdb), sources: &fakeSources{}}
	var err error
	if f.files, err = filestore.New(f.dir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.files.Close() })
	f.photos = NewCollagePhotos(f.store, f.files)
	f.quotas = quota.NewService(quota.NewGormStore(gdb), f.store, settings.NewService(settings.NewGormStore(gdb)))
	decoder := imaging.NewDecodeLimiter(2)
	f.collages = collage.NewService(collage.NewGormStore(gdb), f.photos, f.quotas, db.NewTransactor(gdb), nil, decoder)
	f.svc = NewService(f.store, f.files, f.collages, f.sources, f.quotas, decoder)

	f.alex, f.sam = f.addUser(t, "alex"), f.addUser(t, "sam")
	f.alexCollage, f.samCollage = f.addCollage(t, f.alex), f.addCollage(t, f.sam)
	return f
}

func (f *fixture) addUser(t *testing.T, name string) uint {
	t.Helper()
	u := auth.User{Username: name, PasswordHash: "x", IsActive: true, MaxStorageBytes: new(int64(0))}
	if err := f.gdb.Create(&u).Error; err != nil {
		t.Fatal(err)
	}
	return u.ID
}

func (f *fixture) addCollage(t *testing.T, userID uint) uint {
	t.Helper()
	c, err := f.collages.Create(t.Context(), userID, "collage", jsoncol.JSON("{}"))
	if err != nil {
		t.Fatal(err)
	}
	return c.ID
}

func (f *fixture) addConnector(t *testing.T, userID uint) uint {
	t.Helper()
	c := connector.Connector{UserID: userID, Type: "fake", Name: "x", Config: "x"}
	if err := f.gdb.Omit("User").Create(&c).Error; err != nil {
		t.Fatal(err)
	}
	return c.ID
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

// upload uploads data as PNG to the collage of alex.
func (f *fixture) upload(t *testing.T, data []byte) (Photo, error) {
	t.Helper()
	res, err := f.svc.Upload(t.Context(), f.alex, f.alexCollage, "image/png", bytes.NewReader(data))
	if err != nil {
		return Photo{}, err
	}
	if len(res.Photos) != 1 || res.Skipped != 0 {
		t.Fatalf("result = %+v, want one photo", res)
	}
	return res.Photos[0], nil
}

// addPhoto uploads a small image to the collage of alex.
func (f *fixture) addPhoto(t *testing.T) Photo {
	t.Helper()
	p, err := f.upload(t, pngBytes(t, 20, 10))
	if err != nil {
		t.Fatal(err)
	}
	return p
}

// rows returns all photo rows, oldest first.
func (f *fixture) rows(t *testing.T) []Photo {
	t.Helper()
	var rows []Photo
	if err := f.gdb.Order("id").Find(&rows).Error; err != nil {
		t.Fatal(err)
	}
	return rows
}

// diskFiles returns the content of all stored files by name.
func (f *fixture) diskFiles(t *testing.T) map[string]string {
	t.Helper()
	files := make(map[string]string)
	err := filepath.WalkDir(f.dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, _ := filepath.Rel(f.dir, path)
		b, err := os.ReadFile(path)
		files[filepath.ToSlash(rel)] = string(b)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

// wantConsistent checks that there are n photo rows, that each has its file
// with the stored size and that there are no other files.
func (f *fixture) wantConsistent(t *testing.T, n int) {
	t.Helper()
	rows, files := f.rows(t), f.diskFiles(t)
	if len(rows) != n {
		t.Errorf("%d photo rows, want %d", len(rows), n)
	}
	if len(files) != len(rows) {
		t.Errorf("%d rows, but files %q", len(rows), slices.Sorted(maps.Keys(files)))
	}
	for _, p := range rows {
		content, ok := files[p.FileName]
		if !ok || int64(len(content)) != p.SizeBytes {
			t.Errorf("photo %d: file %q exists: %v, size %d, row has %d", p.ID, p.FileName, ok, len(content), p.SizeBytes)
		}
	}
}

func pngBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, w, h))); err != nil {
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

func readAll(t *testing.T, f io.ReadCloser) string {
	t.Helper()
	defer f.Close()
	b, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

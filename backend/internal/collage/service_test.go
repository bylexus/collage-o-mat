package collage_test

import (
	"bytes"
	"context"
	"fmt"
	"image/jpeg"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"collageomat/internal/collage"
	"collageomat/internal/jsoncol"
)

const (
	emptyObject = "{}"
	// textID is a normal element id, like the frontend makes it.
	textID = "0b2f1c5e-7f0e-4b1c-9a51-2f8a3f6f1a11"
)

func element(id, props string) collage.ElementData {
	return collage.ElementData{ID: id, Props: jsoncol.JSON(props)}
}

func photoProps(id uint, props string) collage.PhotoPropsUpdate {
	return collage.PhotoPropsUpdate{ID: id, Props: jsoncol.JSON(props)}
}

// Every method gives "not found" for a collage of another user.
func TestOwnership(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.addCollage(t, f.alex, "holiday")
	f.addPhoto(t, f.alex, id, 10)
	setThumbnail(t, f, f.alex, id)
	f.addCollage(t, f.sam, "of sam")
	before := f.state(t)

	layout := collage.Layout{
		Settings: jsoncol.JSON(emptyObject), Photos: []collage.PhotoPropsUpdate{}, Texts: []collage.TextData{},
	}
	methods := map[string]func(ctx context.Context, userID, id uint) error{
		"Get": func(ctx context.Context, userID, id uint) error {
			_, err := f.svc.Get(ctx, userID, id)
			return err
		},
		"Detail": func(ctx context.Context, userID, id uint) error {
			_, err := f.svc.Detail(ctx, userID, id)
			return err
		},
		"Rename": func(ctx context.Context, userID, id uint) error {
			_, err := f.svc.Rename(ctx, userID, id, "stolen")
			return err
		},
		"Delete":     f.svc.Delete,
		"SaveLayout": func(ctx context.Context, userID, id uint) error { return f.svc.SaveLayout(ctx, userID, id, layout) },
		"Duplicate": func(ctx context.Context, userID, id uint) error {
			_, err := f.svc.Duplicate(ctx, userID, id, "copy")
			return err
		},
		"SetThumbnail": func(ctx context.Context, userID, id uint) error {
			return f.svc.SetThumbnail(ctx, userID, id, "image/png", bytes.NewReader(pngBytes(t, 5, 5)))
		},
		"OpenThumbnail": func(ctx context.Context, userID, id uint) error {
			_, _, err := f.svc.OpenThumbnail(ctx, userID, id)
			return err
		},
		"Package": func(ctx context.Context, userID, id uint) error {
			_, err := f.svc.Package(ctx, userID, id)
			return err
		},
		"PackageWriter": func(ctx context.Context, userID, id uint) error {
			_, err := f.svc.PackageWriter(ctx, userID, id)
			return err
		},
	}
	for name, method := range methods {
		t.Run(name, func(t *testing.T) {
			wantNotFound(t, method(t.Context(), f.sam, id))
			wantNotFound(t, method(t.Context(), f.alex, 999))
			wantNotFound(t, method(t.Context(), 0, id))
		})
	}
	if after := f.state(t); !reflect.DeepEqual(after, before) {
		t.Error("the data of another user was changed")
	}

	list, err := f.svc.List(t.Context(), f.sam)
	if err != nil || len(list) != 1 || list[0].Name != "of sam" {
		t.Errorf("list of sam = %+v, %v, want only the own collage", list, err)
	}
}

func TestName(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.addCollage(t, f.alex, "old")
	methods := map[string]func(name string) (string, error){
		"Create": func(name string) (string, error) {
			c, err := f.svc.Create(t.Context(), f.alex, name, jsoncol.JSON(emptyObject))
			if err != nil {
				return "", err
			}
			return c.Name, nil
		},
		"Rename": func(name string) (string, error) {
			c, err := f.svc.Rename(t.Context(), f.alex, id, name)
			if err != nil {
				return "", err
			}
			return c.Name, nil
		},
		"Duplicate": func(name string) (string, error) {
			c, err := f.svc.Duplicate(t.Context(), f.alex, id, name)
			if err != nil {
				return "", err
			}
			return c.Name, nil
		},
	}
	longest := strings.Repeat("ü", 200)
	for name, method := range methods {
		t.Run(name, func(t *testing.T) {
			if got, err := method("  " + longest + "\n"); err != nil || got != longest {
				t.Errorf("200 characters: name %q, err %v", got, err)
			}
			_, err := method(longest + "x")
			wantAPIError(t, err, http.StatusBadRequest, "collage.nameTooLong")
			_, err = method(" \t ")
			wantAPIError(t, err, http.StatusBadRequest, "collage.nameRequired")
		})
	}
}

func TestCreate(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	settings := jsoncol.JSON(`{"title":"ü"}`)
	c, err := f.svc.Create(t.Context(), f.alex, "a", settings)
	if err != nil {
		t.Fatal(err)
	}
	d := f.detail(t, f.alex, c.ID)
	if string(d.Settings) != string(settings) || d.UserID != f.alex || d.Photos == nil || d.Texts == nil || d.Shapes == nil {
		t.Errorf("collage = %+v", d)
	}
	needed := int64(len(settings)) + collage.RowBytes
	if c.SizeBytes != needed || f.used(t, f.alex) != needed {
		t.Errorf("size = %d, used storage = %d, want %d", c.SizeBytes, f.used(t, f.alex), needed)
	}

	for _, invalid := range []string{"", "null", "[]", `"x"`, "1", "{"} {
		_, err := f.svc.Create(t.Context(), f.alex, "a", jsoncol.JSON(invalid))
		wantAPIError(t, err, http.StatusBadRequest, "request.invalid")
	}

	f.setLimit(t, f.alex, 2*needed-1)
	_, err = f.svc.Create(t.Context(), f.alex, "a", settings)
	wantAPIError(t, err, http.StatusConflict, "quota.full")
	if got := f.used(t, f.alex); got != needed {
		t.Errorf("used storage = %d after the refused create, want %d", got, needed)
	}
	f.setLimit(t, f.alex, 2*needed)
	if _, err = f.svc.Create(t.Context(), f.alex, "a", settings); err != nil {
		t.Errorf("exactly at the limit: %v", err)
	}
}

func TestSaveLayout(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.addCollage(t, f.alex, "a")
	first, second := f.addPhoto(t, f.alex, id, 10), f.addPhoto(t, f.alex, id, 11)
	longID := strings.Repeat("x", 64)
	sqlID := `'); DROP TABLE collages; --`

	f.save(t, f.alex, id, collage.Layout{
		Settings: jsoncol.JSON(`{"v":1}`),
		Photos:   []collage.PhotoPropsUpdate{photoProps(first.ID, `{"p":1}`), photoProps(second.ID, `{"p":2}`)},
		Texts:    []collage.TextData{element(textID, `{"t":1}`), element(sqlID, `{"t":2}`)},
		Shapes:   []collage.ShapeData{element(textID, `{"s":1}`)},
	})
	// Not listed: the photo and the shapes (nil) stay, the text is deleted.
	f.save(t, f.alex, id, collage.Layout{
		Settings: jsoncol.JSON(`{"v":"ü"}`),
		Photos:   []collage.PhotoPropsUpdate{photoProps(first.ID, `{"p":3}`)},
		Texts:    []collage.TextData{element(textID, `{"t":"ü"}`), element(longID, emptyObject)},
	})

	d := f.detail(t, f.alex, id)
	if string(d.Settings) != `{"v":"ü"}` {
		t.Errorf("settings = %s", d.Settings)
	}
	if string(d.Photos[0].Props) != `{"p":3}` || string(d.Photos[1].Props) != `{"p":2}` {
		t.Errorf("photos = %+v", d.Photos)
	}
	if want := []collage.TextData{element(textID, `{"t":"ü"}`), element(longID, emptyObject)}; !reflect.DeepEqual(d.Texts, want) {
		t.Errorf("texts = %+v, want %+v", d.Texts, want)
	}
	if want := []collage.ShapeData{element(textID, `{"s":1}`)}; !reflect.DeepEqual(d.Shapes, want) {
		t.Errorf("shapes = %+v, want %+v", d.Shapes, want)
	}

	// The size counts bytes, not characters: 1 collage, 2 photos, 2 texts, 1
	// shape.
	want := int64(6*collage.RowBytes + len(`{"v":"ü"}`) + 2*len(`{"p":3}`) + len(`{"t":"ü"}`) + len(emptyObject) + len(`{"s":1}`))
	if d.ContentBytes != want {
		t.Errorf("content size = %d, want %d", d.ContentBytes, want)
	}

	// An empty list deletes the shapes.
	f.save(t, f.alex, id, collage.Layout{
		Settings: jsoncol.JSON(emptyObject), Photos: []collage.PhotoPropsUpdate{},
		Texts: []collage.TextData{}, Shapes: []collage.ShapeData{},
	})
	if d := f.detail(t, f.alex, id); len(d.Texts) != 0 || len(d.Shapes) != 0 || len(d.Photos) != 2 {
		t.Errorf("collage = %+v, want only the photos", d)
	}
}

// One bad part of the layout: nothing is saved.
func TestSaveLayoutIsAllOrNothing(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, other, ofSam := f.addCollage(t, f.alex, "a"), f.addCollage(t, f.alex, "b"), f.addCollage(t, f.sam, "c")
	own, foreign := f.addPhoto(t, f.alex, id, 10), f.addPhoto(t, f.alex, other, 10)
	photoOfSam := f.addPhoto(t, f.sam, ofSam, 10)
	for _, c := range []struct {
		userID, collageID uint
		elementID         string
	}{{f.alex, id, "own"}, {f.alex, other, "other"}, {f.sam, ofSam, "sam"}} {
		f.save(t, c.userID, c.collageID, collage.Layout{
			Settings: jsoncol.JSON(`{"old":1}`), Photos: []collage.PhotoPropsUpdate{},
			Texts:  []collage.TextData{element(c.elementID, `{"old":1}`)},
			Shapes: []collage.ShapeData{element(c.elementID, `{"old":1}`)},
		})
	}
	before := f.state(t)

	tests := map[string]func(l *collage.Layout){
		"settings are a list":     func(l *collage.Layout) { l.Settings = jsoncol.JSON("[]") },
		"settings missing":        func(l *collage.Layout) { l.Settings = nil },
		"photos missing":          func(l *collage.Layout) { l.Photos = nil },
		"photo twice":             func(l *collage.Layout) { l.Photos = append(l.Photos, l.Photos[0]) },
		"photo props null":        func(l *collage.Layout) { l.Photos[0].Props = nil },
		"unknown photo":           func(l *collage.Layout) { l.Photos = append(l.Photos, photoProps(999, emptyObject)) },
		"photo of other collage":  func(l *collage.Layout) { l.Photos = append(l.Photos, photoProps(foreign.ID, emptyObject)) },
		"photo of other user":     func(l *collage.Layout) { l.Photos = append(l.Photos, photoProps(photoOfSam.ID, emptyObject)) },
		"texts missing":           func(l *collage.Layout) { l.Texts = nil },
		"text without id":         func(l *collage.Layout) { l.Texts = append(l.Texts, element("", emptyObject)) },
		"text id with 65 bytes":   func(l *collage.Layout) { l.Texts = append(l.Texts, element(strings.Repeat("x", 65), emptyObject)) },
		"text twice":              func(l *collage.Layout) { l.Texts = append(l.Texts, l.Texts[0]) },
		"text props are a string": func(l *collage.Layout) { l.Texts[0].Props = jsoncol.JSON(`"x"`) },
		"text of other collage":   func(l *collage.Layout) { l.Texts = append(l.Texts, element("other", emptyObject)) },
		"text of other user":      func(l *collage.Layout) { l.Texts = append(l.Texts, element("sam", emptyObject)) },
		"shape twice":             func(l *collage.Layout) { l.Shapes = append(l.Shapes, l.Shapes[0]) },
		"shape props are no JSON": func(l *collage.Layout) { l.Shapes[0].Props = jsoncol.JSON("{") },
		"shape of other collage":  func(l *collage.Layout) { l.Shapes = append(l.Shapes, element("other", emptyObject)) },
		"shape of other user":     func(l *collage.Layout) { l.Shapes = append(l.Shapes, element("sam", emptyObject)) },
	}
	for name, change := range tests {
		t.Run(name, func(t *testing.T) {
			layout := collage.Layout{
				Settings: jsoncol.JSON(`{"new":1}`),
				Photos:   []collage.PhotoPropsUpdate{photoProps(own.ID, `{"new":1}`)},
				Texts:    []collage.TextData{element("new", `{"new":1}`)},
				Shapes:   []collage.ShapeData{element("new", `{"new":1}`)},
			}
			change(&layout)
			err := f.svc.SaveLayout(t.Context(), f.alex, id, layout)
			wantAPIError(t, err, http.StatusBadRequest, "request.invalid")
			if after := f.state(t); !reflect.DeepEqual(after, before) {
				t.Errorf("the data was changed: %v", after.rows)
			}
		})
	}
}

// The work of the user must not be lost, so a full storage does not matter.
func TestSaveLayoutIgnoresStorageLimit(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.addCollage(t, f.alex, "a")
	f.setLimit(t, f.alex, 1)
	f.save(t, f.alex, id, collage.Layout{
		Settings: jsoncol.JSON(`{"x":"` + strings.Repeat("a", 1000) + `"}`),
		Photos:   []collage.PhotoPropsUpdate{}, Texts: []collage.TextData{},
	})
	if d := f.detail(t, f.alex, id); len(d.Settings) < 1000 {
		t.Errorf("settings = %s, want the new ones", d.Settings)
	}
}

func TestDelete(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	kept := f.addCollage(t, f.alex, "kept")
	fill := func(id uint, elementID string) {
		f.addPhoto(t, f.alex, id, 10)
		setThumbnail(t, f, f.alex, id)
		f.save(t, f.alex, id, collage.Layout{
			Settings: jsoncol.JSON(emptyObject), Photos: []collage.PhotoPropsUpdate{},
			Texts:  []collage.TextData{element(elementID, emptyObject)},
			Shapes: []collage.ShapeData{element(elementID, emptyObject)},
		})
	}
	fill(kept, "1")
	before := f.state(t)
	deleted := f.addCollage(t, f.alex, "deleted")
	fill(deleted, "2")

	if err := f.svc.Delete(t.Context(), f.alex, deleted); err != nil {
		t.Fatal(err)
	}
	if after := f.state(t); !reflect.DeepEqual(after, before) {
		t.Errorf("rows or files are left, or the other collage was changed: %v", f.fileNames(t))
	}
	wantNotFound(t, f.svc.Delete(t.Context(), f.alex, deleted))
}

func setThumbnail(t *testing.T, f *fixture, userID, id uint) {
	t.Helper()
	err := f.svc.SetThumbnail(t.Context(), userID, id, "image/png", bytes.NewReader(pngBytes(t, 1024, 512)))
	if err != nil {
		t.Fatal(err)
	}
}

func TestThumbnail(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.addCollage(t, f.alex, "a")
	_, _, err := f.svc.OpenThumbnail(t.Context(), f.alex, id)
	wantNotFound(t, err)

	before := f.detail(t, f.alex, id)
	setThumbnail(t, f, f.alex, id)
	file, version, err := f.svc.OpenThumbnail(t.Context(), f.alex, id)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	img, err := jpeg.Decode(file)
	if err != nil {
		t.Fatal(err)
	}
	if size := img.Bounds().Size(); size.X != 512 || size.Y != 256 {
		t.Errorf("size = %v, want 512 x 256", size)
	}
	after := f.detail(t, f.alex, id)
	if time.Since(version) > time.Minute || !after.UpdatedAt.Equal(before.UpdatedAt) || after.ContentBytes != before.ContentBytes {
		t.Errorf("thumbnail version = %v, collage = %+v, before %+v", version, after.Collage, before.Collage)
	}

	// A bad upload keeps the old thumbnail.
	stored := f.state(t)
	tests := map[string]struct {
		contentType string
		body        io.Reader
		wantStatus  int
		wantKey     string
	}{
		"no image":        {"image/jpeg", strings.NewReader("<html>"), 400, "image.unsupported"},
		"wrong type":      {"text/html", strings.NewReader("<html>"), 400, "image.unsupported"},
		"empty":           {"image/jpeg", strings.NewReader(""), 400, "upload.empty"},
		"more than 1 MiB": {"image/jpeg", bytes.NewReader(make([]byte, collage.MaxThumbnailBytes+1)), 413, "request.tooLarge"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			err := f.svc.SetThumbnail(t.Context(), f.alex, id, tt.contentType, tt.body)
			wantAPIError(t, err, tt.wantStatus, tt.wantKey)
		})
	}
	if !reflect.DeepEqual(f.state(t), stored) {
		t.Error("a bad upload changed the thumbnail")
	}

	// A lost file is like no thumbnail.
	if err := os.RemoveAll(filepath.Join(f.dir, "thumbs", fmt.Sprintf("%d.jpg", id))); err != nil {
		t.Fatal(err)
	}
	_, _, err = f.svc.OpenThumbnail(t.Context(), f.alex, id)
	wantNotFound(t, err)
}

func TestCountsByUser(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.addCollage(t, f.alex, "a")
	f.addCollage(t, f.alex, "b")
	f.addPhoto(t, f.alex, id, 10)
	f.addPhoto(t, f.alex, id, 11)
	collages, photos, err := f.svc.CountsByUser(t.Context())
	if err != nil || collages[f.alex] != 2 || photos[f.alex] != 2 || collages[f.sam] != 0 || photos[f.sam] != 0 {
		t.Errorf("collages %v, photos %v, err %v", collages, photos, err)
	}
}

// Collages from before the column content_bytes are filled at the start.
func TestFillContentBytes(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.addCollage(t, f.alex, "a")
	f.addPhoto(t, f.alex, id, 10)
	f.save(t, f.alex, id, collage.Layout{
		Settings: jsoncol.JSON(`{"a":"ü"}`), Photos: []collage.PhotoPropsUpdate{},
		Texts: []collage.TextData{element("1", `{"b":2}`)}, Shapes: []collage.ShapeData{element("1", `{"c":3}`)},
	})
	want := f.state(t)
	if err := f.gdb.Exec("UPDATE collages SET content_bytes = 0").Error; err != nil {
		t.Fatal(err)
	}
	if err := collage.NewGormStore(f.gdb).FillContentBytes(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := f.state(t); !reflect.DeepEqual(got, want) {
		t.Errorf("collages = %v, want %v", got.rows["collages"], want.rows["collages"])
	}
}

func sortedIDs(elements []collage.ElementData) []string {
	ids := make([]string, len(elements))
	for i, e := range elements {
		ids[i] = e.ID
	}
	slices.Sort(ids)
	return ids
}

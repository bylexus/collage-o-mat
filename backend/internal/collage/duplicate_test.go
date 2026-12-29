package collage_test

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"collageomat/internal/collage"
	"collageomat/internal/connector"
	"collageomat/internal/jsoncol"
)

// addFullCollage adds a collage of alex with two photos, a text, a shape and a
// thumbnail; settings, text and shape use the photos.
func addFullCollage(t *testing.T, f *fixture) (id uint, photoIDs [2]uint) {
	t.Helper()
	id = f.addCollage(t, f.alex, "source")
	photoIDs = [2]uint{f.addPhoto(t, f.alex, id, 10).ID, f.addPhoto(t, f.alex, id, 20).ID}
	f.save(t, f.alex, id, collage.Layout{
		Settings: jsoncol.JSON(fullSettings(photoIDs[0], photoIDs[1])),
		Photos:   []collage.PhotoPropsUpdate{photoProps(photoIDs[0], `{"x":1}`), photoProps(photoIDs[1], `{"x":2}`)},
		Texts:    []collage.TextData{element("text", fullProps(photoIDs[0]))},
		Shapes:   []collage.ShapeData{element("shape", fullProps(photoIDs[1]))},
	})
	setThumbnail(t, f, f.alex, id)
	return id, photoIDs
}

// fullSettings has all photo ids that settings can have, and a value that
// looks like a photo id. The keys are sorted, because a remap sorts them.
func fullSettings(center, background any) string {
	return fmt.Sprintf(`{"background":{"image":{"photoId":%v},"type":"image"},"big":12345678901234567890,`+
		`"center":{"centerPhotoId":%v},"gap":1}`, background, center)
}

func fullProps(photoID any) string {
	return fmt.Sprintf(`{"imageFill":{"photoId":%v},"z":1}`, photoID)
}

func TestDuplicate(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, photoIDs := addFullCollage(t, f)
	setConnector(t, f, photoIDs[0])
	source := f.detail(t, f.alex, id)
	usedBefore := f.used(t, f.alex)

	res, err := f.svc.Duplicate(t.Context(), f.alex, id, "copy")
	if err != nil {
		t.Fatal(err)
	}
	if res.ID == id || res.Name != "copy" || res.PhotoCount != 2 || res.SkippedPhotos != 0 {
		t.Errorf("result = %+v", res)
	}
	if got := f.used(t, f.alex) - usedBefore; got != res.SizeBytes {
		t.Errorf("used storage grew by %d, want the size %d of the copy", got, res.SizeBytes)
	}

	d := f.detail(t, f.alex, res.ID)
	if len(d.Photos) != 2 || len(d.Texts) != 1 || len(d.Shapes) != 1 {
		t.Fatalf("copy = %+v", d)
	}
	for i, p := range d.Photos {
		src := source.Photos[i]
		if p.ID == src.ID || string(p.Props) != string(src.Props) {
			t.Errorf("photo = %+v, want a copy of %+v", p, src)
		}
		// A later import into the copy must find the same assets.
		if p.SourceAssetID != src.SourceAssetID || !reflect.DeepEqual(p.ConnectorID, src.ConnectorID) {
			t.Errorf("source of the photo = %+v, want that of %+v", p, src)
		}
	}
	// The copy must use its own photos: those of the source can be deleted.
	if want := fullSettings(d.Photos[0].ID, d.Photos[1].ID); string(d.Settings) != want {
		t.Errorf("settings = %s, want %s", d.Settings, want)
	}
	if want := fullProps(d.Photos[0].ID); string(d.Texts[0].Props) != want || d.Texts[0].ID == "text" {
		t.Errorf("text = %+v, want a new id and %s", d.Texts[0], want)
	}
	if want := fullProps(d.Photos[1].ID); string(d.Shapes[0].Props) != want || d.Shapes[0].ID == "shape" {
		t.Errorf("shape = %+v, want a new id and %s", d.Shapes[0], want)
	}
	if d.ThumbnailUpdatedAt == nil || !d.ThumbnailUpdatedAt.Equal(*source.ThumbnailUpdatedAt) {
		t.Errorf("thumbnail version = %v, want %v", d.ThumbnailUpdatedAt, source.ThumbnailUpdatedAt)
	}
	if after := f.detail(t, f.alex, id); !reflect.DeepEqual(after, source) {
		t.Errorf("the source was changed: %+v", after)
	}

	// The copy is complete without the source.
	if err := f.svc.Delete(t.Context(), f.alex, id); err != nil {
		t.Fatal(err)
	}
	if after := f.detail(t, f.alex, res.ID); !reflect.DeepEqual(after, d) {
		t.Errorf("the copy was changed: %+v", after)
	}
	if n := len(f.fileNames(t)); n != 3 {
		t.Errorf("files = %q, want 2 photos and the thumbnail", f.fileNames(t))
	}
}

// setConnector makes the photo of alex an imported one.
func setConnector(t *testing.T, f *fixture, photoID uint) {
	t.Helper()
	c := connector.Connector{UserID: f.alex, Type: "immich", Name: "a", Config: "x"}
	if err := f.gdb.Create(&c).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.gdb.Table("photos").Where("id = ?", photoID).Update("connector_id", c.ID).Error; err != nil {
		t.Fatal(err)
	}
}

func TestDuplicateSkipsPhotoWithMissingFile(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, photoIDs := addFullCollage(t, f)
	removePhotoFile(t, f, photoIDs[0])

	res, err := f.svc.Duplicate(t.Context(), f.alex, id, "copy")
	if err != nil {
		t.Fatal(err)
	}
	d := f.detail(t, f.alex, res.ID)
	if res.SkippedPhotos != 1 || len(d.Photos) != 1 {
		t.Fatalf("result = %+v, photos = %+v, want 1 photo and 1 skipped", res, d.Photos)
	}
	// No reference to the photo of the source is left.
	if want := fullSettings("null", d.Photos[0].ID); string(d.Settings) != want {
		t.Errorf("settings = %s, want %s", d.Settings, want)
	}
	if want := fullProps("null"); string(d.Texts[0].Props) != want {
		t.Errorf("text props = %s, want %s", d.Texts[0].Props, want)
	}
}

func removePhotoFile(t *testing.T, f *fixture, photoID uint) {
	t.Helper()
	var name string
	if err := f.gdb.Table("photos").Where("id = ?", photoID).Pluck("file_name", &name).Error; err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(f.dir, "photos", name)); err != nil {
		t.Fatal(err)
	}
}

func TestDuplicateChecksStorageLimit(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, _ := addFullCollage(t, f)
	used := f.used(t, f.alex)
	before := f.state(t)

	f.setLimit(t, f.alex, 2*used-1)
	_, err := f.svc.Duplicate(t.Context(), f.alex, id, "copy")
	wantAPIError(t, err, http.StatusConflict, "quota.copy")
	if !reflect.DeepEqual(f.state(t), before) {
		t.Error("the refused copy changed the data")
	}

	f.setLimit(t, f.alex, 2*used)
	if _, err := f.svc.Duplicate(t.Context(), f.alex, id, "copy"); err != nil {
		t.Errorf("exactly at the limit: %v", err)
	}
}

// The size of an old photo is unknown (0), so only the check after the copy
// finds that it does not fit. All rows and files must be removed again.
func TestDuplicateErrorAfterCopyLeavesNothing(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, _ := addFullCollage(t, f)
	if err := f.gdb.Exec("UPDATE photos SET size_bytes = 0").Error; err != nil {
		t.Fatal(err)
	}
	f.setLimit(t, f.alex, 2*f.used(t, f.alex)+10)
	before := f.state(t)

	_, err := f.svc.Duplicate(t.Context(), f.alex, id, "copy")
	wantAPIError(t, err, http.StatusConflict, "quota.copy")
	after := f.state(t)
	if !reflect.DeepEqual(after.rows, before.rows) {
		t.Errorf("rows are left: %v", after.rows)
	}
	if !reflect.DeepEqual(after.files, before.files) {
		t.Errorf("files are left: %q", f.fileNames(t))
	}
}

func TestDuplicateWithManyElementsKeepsAll(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.addCollage(t, f.alex, "a")
	texts := make([]collage.TextData, 250) // more than one batch
	for i := range texts {
		texts[i] = element(fmt.Sprint(i), fmt.Sprintf(`{"n":%d}`, i))
	}
	f.save(t, f.alex, id, collage.Layout{
		Settings: jsoncol.JSON(emptyObject), Photos: []collage.PhotoPropsUpdate{}, Texts: texts,
	})
	res, err := f.svc.Duplicate(t.Context(), f.alex, id, "copy")
	if err != nil {
		t.Fatal(err)
	}
	copies := f.detail(t, f.alex, res.ID).Texts
	if ids := sortedIDs(copies); len(slices.Compact(ids)) != len(texts) {
		t.Errorf("%d texts, want %d", len(copies), len(texts))
	}
}

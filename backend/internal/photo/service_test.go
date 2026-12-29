package photo

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"collageomat/internal/collage"
)

// rowBytes is what a photo needs in addition to its file (props {} + row).
const rowBytes = collage.RowBytes + int64(len("{}"))

func TestUpload(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	before := f.used(t, f.alex)
	data := pngBytes(t, 3000, 30)

	p, err := f.upload(t, data)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(data)
	if p.CollageID != f.alexCollage || p.ConnectorID != nil || p.SourceAssetID != "sha256:"+hex.EncodeToString(sum[:]) {
		t.Errorf("photo = %+v", p)
	}
	if p.MimeType != "image/jpeg" || p.WidthPx != 2560 || p.HeightPx != 26 || string(p.Props) != "{}" {
		t.Errorf("photo = %+v, want a JPEG of 2560 x 26", p)
	}
	f.wantConsistent(t, 1)
	if got, want := f.used(t, f.alex), before+p.SizeBytes+rowBytes; got != want {
		t.Errorf("used storage = %d, want %d", got, want)
	}

	// The same file again is a second photo.
	if _, err := f.upload(t, data); err != nil {
		t.Fatal(err)
	}
	f.wantConsistent(t, 2)
}

func TestUploadRejectsBadInput(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	tests := map[string]struct {
		contentType string
		body        io.Reader
		wantStatus  int
		wantKey     string
	}{
		"empty":             {"image/png", strings.NewReader(""), 400, "upload.empty"},
		"HTML as image":     {"image/png", strings.NewReader("<script>alert(1)</script>"), 400, "image.unsupported"},
		"HTML":              {"text/html", strings.NewReader("<p>"), 400, "image.unsupported"},
		"other image type":  {"image/jpeg", bytes.NewReader(pngBytes(t, 1, 1)), 400, "image.typeMismatch"},
		"more than 50 MiB":  {"image/png", io.LimitReader(zeros{}, MaxUploadBytes+1), 413, "request.tooLarge"},
		"SVG with a script": {"image/svg+xml", strings.NewReader("<svg/>"), 400, "image.unsupported"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			_, err := f.svc.Upload(t.Context(), f.alex, f.alexCollage, tt.contentType, tt.body)
			wantAPIError(t, err, tt.wantStatus, tt.wantKey)
		})
	}
	f.wantConsistent(t, 0)
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) {
	clear(p)
	return len(p), nil
}

func TestUploadChecksStorageLimit(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	first := f.addPhoto(t)
	needed := first.SizeBytes + rowBytes // the same image needs the same again
	limit := f.used(t, f.alex) + needed

	f.setLimit(t, f.alex, limit-1)
	_, err := f.upload(t, pngBytes(t, 20, 10))
	wantAPIError(t, err, http.StatusConflict, "quota.photo")
	f.wantConsistent(t, 1)
	if got := f.used(t, f.alex); got != limit-needed {
		t.Errorf("used storage = %d after the refused upload, want %d", got, limit-needed)
	}

	f.setLimit(t, f.alex, limit)
	f.addPhoto(t)
	f.wantConsistent(t, 2)
	if got := f.used(t, f.alex); got != limit {
		t.Errorf("used storage = %d, want exactly the limit %d", got, limit)
	}
}

// Parallel uploads must not pass the limit together.
func TestUploadChecksStorageLimitConcurrently(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	first := f.addPhoto(t)
	f.setLimit(t, f.alex, f.used(t, f.alex)+2*(first.SizeBytes+rowBytes))
	data := pngBytes(t, 20, 10)

	var succeeded atomic.Int32
	var wg sync.WaitGroup
	for range 10 {
		wg.Go(func() {
			if _, err := f.upload(t, data); err != nil {
				wantAPIError(t, err, http.StatusConflict, "quota.photo")
				return
			}
			succeeded.Add(1)
		})
	}
	wg.Wait()
	if n := succeeded.Load(); n != 2 {
		t.Errorf("%d uploads succeeded, want 2", n)
	}
	f.wantConsistent(t, 3)
}

// Every operation gives "not found" for the photos and collages of another
// user, also if the photo and the collage id do not belong together.
func TestOwnership(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	photo := f.addPhoto(t)
	otherCollage := f.addCollage(t, f.alex)
	before := f.diskFiles(t)

	callers := map[string]struct{ userID, collageID, photoID uint }{
		"other user":                        {f.sam, f.alexCollage, photo.ID},
		"photo through own collage of sam":  {f.sam, f.samCollage, photo.ID},
		"photo through other collage":       {f.alex, otherCollage, photo.ID},
		"unknown photo":                     {f.alex, f.alexCollage, photo.ID + 100},
		"unknown collage":                   {f.alex, 999, photo.ID},
		"unknown user":                      {0, f.alexCollage, photo.ID},
		"collage of sam with photo of alex": {f.alex, f.samCollage, photo.ID},
	}
	for name, c := range callers {
		t.Run(name, func(t *testing.T) {
			_, file, err := f.svc.OpenFile(t.Context(), c.userID, c.collageID, c.photoID)
			wantNotFound(t, err)
			if file != nil {
				t.Error("OpenFile returned a file")
			}
			_, file, err = f.svc.OpenThumb(t.Context(), c.userID, c.collageID, c.photoID)
			wantNotFound(t, err)
			if file != nil {
				t.Error("OpenThumb returned a file")
			}
			_, err = f.svc.Copy(t.Context(), c.userID, c.collageID, c.photoID)
			wantNotFound(t, err)
			wantNotFound(t, f.svc.Delete(t.Context(), c.userID, c.collageID, c.photoID))
		})
	}

	for name, c := range map[string]struct{ userID, collageID uint }{
		"other user": {f.sam, f.alexCollage}, "unknown collage": {f.alex, 999},
	} {
		body := strings.NewReader("image")
		_, err := f.svc.Upload(t.Context(), c.userID, c.collageID, "image/png", body)
		wantNotFound(t, err)
		if body.Len() != len("image") {
			t.Errorf("%s: the upload was read before the owner check", name)
		}
		_, err = f.svc.Import(t.Context(), c.userID, c.collageID, 1, []string{"a"}, SizePreview)
		wantNotFound(t, err)
	}

	f.wantConsistent(t, 1)
	if after := f.diskFiles(t); after[photo.FileName] != before[photo.FileName] {
		t.Error("the photo file was changed")
	}
}

func TestDelete(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	kept := f.addPhoto(t)
	usedBefore := f.used(t, f.alex)
	deleted := f.addPhoto(t)
	if _, thumb, err := f.svc.OpenThumb(t.Context(), f.alex, f.alexCollage, deleted.ID); err != nil {
		t.Fatal(err)
	} else {
		_ = thumb.Close()
	}

	if err := f.svc.Delete(t.Context(), f.alex, f.alexCollage, deleted.ID); err != nil {
		t.Fatal(err)
	}
	f.wantConsistent(t, 1) // also: no thumb is left
	if rows := f.rows(t); rows[0].ID != kept.ID {
		t.Errorf("photo %d is left, want %d", rows[0].ID, kept.ID)
	}
	if got := f.used(t, f.alex); got != usedBefore {
		t.Errorf("used storage = %d, want %d", got, usedBefore)
	}
	wantNotFound(t, f.svc.Delete(t.Context(), f.alex, f.alexCollage, deleted.ID))
}

func TestCopy(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	src := f.addPhoto(t)
	connectorID := f.addConnector(t, f.alex)
	err := f.gdb.Model(&src).Updates(map[string]any{"connector_id": connectorID, "props": `{"x":1}`}).Error
	if err != nil {
		t.Fatal(err)
	}

	got, err := f.svc.Copy(t.Context(), f.alex, f.alexCollage, src.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.ID == src.ID || got.FileName == src.FileName || got.ConnectorID != nil || string(got.Props) != "{}" {
		t.Errorf("copy = %+v", got)
	}
	if got.SourceAssetID != src.SourceAssetID || got.WidthPx != src.WidthPx || got.HeightPx != src.HeightPx {
		t.Errorf("copy = %+v, want the values of %+v", got, src)
	}
	f.wantConsistent(t, 2)
	if files := f.diskFiles(t); files[got.FileName] != files[src.FileName] {
		t.Error("the file of the copy is different")
	}
}

func TestCopyErrorLeavesNothing(t *testing.T) {
	t.Parallel()
	t.Run("storage limit", func(t *testing.T) {
		t.Parallel()
		f := newFixture(t)
		src := f.addPhoto(t)
		f.setLimit(t, f.alex, f.used(t, f.alex)+src.SizeBytes+rowBytes-1)
		_, err := f.svc.Copy(t.Context(), f.alex, f.alexCollage, src.ID)
		wantAPIError(t, err, http.StatusConflict, "quota.photo")
		f.wantConsistent(t, 1)
	})
	t.Run("missing file", func(t *testing.T) {
		t.Parallel()
		f := newFixture(t)
		src := f.addPhoto(t)
		if err := os.Remove(filepath.Join(f.dir, src.FileName)); err != nil {
			t.Fatal(err)
		}
		if _, err := f.svc.Copy(t.Context(), f.alex, f.alexCollage, src.ID); err == nil {
			t.Error("no error for a missing file")
		}
		if n, files := len(f.rows(t)), f.diskFiles(t); n != 1 || len(files) != 0 {
			t.Errorf("%d rows and files %v, want only the old row", n, files)
		}
	})
}

func TestOpenFile(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	want := f.addPhoto(t)
	got, file, err := f.svc.OpenFile(t.Context(), f.alex, f.alexCollage, want.ID)
	if err != nil {
		t.Fatal(err)
	}
	if content := readAll(t, file); got.ID != want.ID || content != f.diskFiles(t)[want.FileName] {
		t.Errorf("photo %d with %d bytes, want photo %d", got.ID, len(content), want.ID)
	}
}

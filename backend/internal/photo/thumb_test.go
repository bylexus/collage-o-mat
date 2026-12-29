package photo

import (
	"image/jpeg"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOpenThumb(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	p, err := f.upload(t, pngBytes(t, 640, 320))
	if err != nil {
		t.Fatal(err)
	}
	used := f.used(t, f.alex)
	open := func() string {
		_, thumb, err := f.svc.OpenThumb(t.Context(), f.alex, f.alexCollage, p.ID)
		if err != nil {
			t.Fatal(err)
		}
		return readAll(t, thumb)
	}

	first := open()
	img, err := jpeg.Decode(strings.NewReader(first))
	if err != nil {
		t.Fatal(err)
	}
	if size := img.Bounds().Size(); size.X != 320 || size.Y != 160 {
		t.Errorf("thumb size = %v, want 320 x 160", size)
	}
	// The second call serves the stored file and does not need the photo.
	if err := os.Remove(filepath.Join(f.dir, p.FileName)); err != nil {
		t.Fatal(err)
	}
	if second := open(); second != first {
		t.Error("the second call gives another image")
	}
	if got := f.used(t, f.alex); got != used {
		t.Errorf("used storage = %d, want %d: thumbs do not count", got, used)
	}
}

func TestOpenThumbOfBrokenPhoto(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	p := f.addPhoto(t)
	if err := os.WriteFile(filepath.Join(f.dir, p.FileName), []byte("broken"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, _, err := f.svc.OpenThumb(t.Context(), f.alex, f.alexCollage, p.ID)
	wantAPIError(t, err, http.StatusBadRequest, "image.unsupported")
	if n := len(f.diskFiles(t)); n != 1 {
		t.Errorf("%d files, want only the photo", n)
	}
}

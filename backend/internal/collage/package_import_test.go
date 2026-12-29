package collage

import (
	"archive/zip"
	"bytes"
	"io"
	"net/http"
	"testing"
)

// The limit of 2 GiB for all unpacked data is tested with a smaller value.
func TestPackageReaderCountsUnpackedBytes(t *testing.T) {
	t.Parallel()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, name := range []string{"a", "b", "c"} {
		w, err := zw.Create(name)
		if err == nil {
			_, err = w.Write(make([]byte, 1000)) // compressed to a few bytes
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}

	open := func(remaining int64) *packageReader {
		r, err := openPackage(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
		if err != nil {
			t.Fatal(err)
		}
		if r.remaining != 2<<30 {
			t.Errorf("limit = %d, want 2 GiB", r.remaining)
		}
		r.remaining = remaining
		return r
	}

	r := open(3000)
	for name := range r.files {
		if data, err := r.read(name, 1000); err != nil || len(data) != 1000 {
			t.Errorf("exactly the limit: %d bytes, err %v", len(data), err)
		}
	}

	r = open(2999)
	var last error
	for _, name := range []string{"a", "b", "c"} {
		_, last = r.read(name, 1000)
	}
	wantError(t, last, http.StatusBadRequest, "collagePackage.tooLarge")

	// Entries that are too large themselves count too.
	r = open(1500)
	for range 2 {
		_, last = r.read("a", 999)
	}
	wantError(t, last, http.StatusBadRequest, "collagePackage.tooLarge")
}

// zip.NewReader reads the complete directory into memory, so the limit must
// stop it early.
func TestLimitedReaderAt(t *testing.T) {
	t.Parallel()
	l := &limitedReaderAt{r: bytes.NewReader(make([]byte, 100)), remaining: 10}
	if n, err := l.ReadAt(make([]byte, 10), 0); n != 10 || err != nil {
		t.Errorf("exactly the limit: %d bytes, err %v", n, err)
	}
	_, err := l.ReadAt(make([]byte, 1), 0)
	wantError(t, err, http.StatusBadRequest, "collagePackage.tooLarge")
	l.unlimited = true
	if n, err := l.ReadAt(make([]byte, 100), 0); n != 100 || (err != nil && err != io.EOF) {
		t.Errorf("unlimited: %d bytes, err %v", n, err)
	}
}

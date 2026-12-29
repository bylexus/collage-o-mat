package imaging

import (
	"bytes"
	"errors"
	"io"
	"testing"
	"testing/iotest"

	"collageomat/internal/apperr"
)

func TestReadLimited(t *testing.T) {
	t.Parallel()
	const limit = 1000
	for _, size := range []int{0, 1, limit} {
		data, err := ReadLimited(bytes.NewReader(make([]byte, size)), limit)
		if err != nil || len(data) != size {
			t.Errorf("%d bytes: read %d, err %v", size, len(data), err)
		}
	}
	if _, err := ReadLimited(bytes.NewReader(make([]byte, limit+1)), limit); !errors.Is(err, apperr.ErrTooLarge) {
		t.Errorf("limit + 1: err = %v, want too large", err)
	}
	errRead := errors.New("connection lost")
	if _, err := ReadLimited(iotest.ErrReader(errRead), limit); !errors.Is(err, errRead) {
		t.Errorf("err = %v, want the read error", err)
	}
}

// Much more data than the limit must not be read into the memory.
func TestReadLimitedStopsAtLimit(t *testing.T) {
	t.Parallel()
	src := bytes.NewReader(make([]byte, 100_000))
	if _, err := ReadLimited(src, 1000); !errors.Is(err, apperr.ErrTooLarge) {
		t.Errorf("err = %v, want too large", err)
	}
	if read := 100_000 - src.Len(); read > 1001 {
		t.Errorf("%d bytes were read, want at most 1001", read)
	}
}

func TestReadUpload(t *testing.T) {
	t.Parallel()
	if data, err := ReadUpload(bytes.NewReader([]byte("abc")), 3); err != nil || string(data) != "abc" {
		t.Errorf("data = %q, err = %v", data, err)
	}
	if _, err := ReadUpload(bytes.NewReader([]byte("abcd")), 3); !errors.Is(err, apperr.ErrTooLarge) {
		t.Errorf("err = %v, want too large", err)
	}
	_, err := ReadUpload(iotest.ErrReader(io.EOF), 3)
	wantValidation(t, err, "upload.empty")
}

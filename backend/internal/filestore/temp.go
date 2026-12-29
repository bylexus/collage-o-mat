package filestore

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

// tempPattern is the name pattern of the files of a TempStore (see
// os.CreateTemp). NewTemp removes only files that match it.
const tempPattern = "collageomat-*.tmp"

// TempStore stores large request data in temporary files in one directory. It
// is safe for concurrent use. Only one app instance may use the directory
// (see NewTemp).
type TempStore struct {
	dir string
}

// NewTemp creates dir if needed, removes the temporary files that an earlier
// run left there (e.g. after a crash) and returns a store for it.
func NewTemp(dir string) (*TempStore, error) {
	if err := os.MkdirAll(dir, dirPerm); err != nil {
		return nil, fmt.Errorf("create dir %q: %w", dir, err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("read dir %q: %w", dir, err)
	}
	for _, e := range entries {
		if ok, _ := filepath.Match(tempPattern, e.Name()); !ok || e.IsDir() {
			continue
		}
		if err := os.Remove(filepath.Join(dir, e.Name())); err != nil {
			return nil, fmt.Errorf("remove old temp file: %w", err)
		}
	}
	return &TempStore{dir: dir}, nil
}

// Create makes a new empty temporary file. The caller must call remove exactly
// once, which closes and deletes the file. content is safe for concurrent use.
func (t *TempStore) Create() (content interface {
	io.ReaderAt
	io.WriterAt
}, remove func() error, err error) {
	f, err := os.CreateTemp(t.dir, tempPattern)
	if err != nil {
		return nil, nil, fmt.Errorf("create temp file: %w", err)
	}
	return f, func() error {
		return errors.Join(f.Close(), os.Remove(f.Name()))
	}, nil
}

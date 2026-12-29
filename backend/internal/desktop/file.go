package desktop

import (
	"crypto/rand"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

// savedFilePerm is the permission of a saved file (before the umask), the
// same as a file made by os.Create.
const savedFilePerm = 0o666

// writeFileAtomic writes the file path with the function write: first into a
// temp file in the same directory, then it renames the temp file to path. An existing file at
// path is replaced (the OS dialog asked the user before). On error no temp
// file is left and path is not changed.
func writeFileAtomic(path string, write func(w io.Writer) error) (err error) {
	dir, base := filepath.Split(path)
	tmp := filepath.Join(dir, "."+base+".tmp-"+rand.Text())
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, savedFilePerm)
	if err != nil {
		return fmt.Errorf("create temp file for %q: %w", path, err)
	}
	defer func() {
		if err != nil {
			_ = os.Remove(tmp)
		}
	}()
	if err := write(f); err != nil {
		_ = f.Close()
		return fmt.Errorf("write %q: %w", path, err)
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return fmt.Errorf("sync %q: %w", path, err)
	}
	if err := f.Close(); err != nil {
		return fmt.Errorf("close %q: %w", path, err)
	}
	if err := os.Rename(tmp, path); err != nil {
		return fmt.Errorf("rename temp file to %q: %w", path, err)
	}
	return nil
}

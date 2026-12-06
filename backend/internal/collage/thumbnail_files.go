package collage

import (
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"strconv"
)

const (
	thumbDirPerm  = 0o750
	thumbFilePerm = 0o640
)

// ThumbnailFiles is the file storage of the collage thumbnails (implemented
// by DiskThumbnails). A thumbnail is one JPEG file per collage id.
type ThumbnailFiles interface {
	// Save writes the thumbnail of the collage atomically (replaces an
	// existing one).
	Save(collageID uint, r io.Reader) error
	// Open opens the thumbnail of the collage. A missing file gives an error
	// that matches fs.ErrNotExist. The caller must close it.
	Open(collageID uint) (io.ReadSeekCloser, error)
	// Copy copies the thumbnail of srcID to dstID. A missing source file
	// gives an error that matches fs.ErrNotExist.
	Copy(srcID, dstID uint) error
	// Delete removes the thumbnail of the collage. A missing file is not an
	// error.
	Delete(collageID uint) error
}

// DiskThumbnails stores thumbnails as <dir>/<collageId>.jpg. All access goes
// through os.Root, so no path can leave the directory. It is safe for
// concurrent use.
type DiskThumbnails struct {
	root *os.Root
}

// NewDiskThumbnails creates dir if needed and returns a thumbnail storage
// for it. Call Close when it is no longer needed.
func NewDiskThumbnails(dir string) (*DiskThumbnails, error) {
	if err := os.MkdirAll(dir, thumbDirPerm); err != nil {
		return nil, fmt.Errorf("create thumbnail dir %q: %w", dir, err)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, fmt.Errorf("open thumbnail dir %q: %w", dir, err)
	}
	return &DiskThumbnails{root: root}, nil
}

// Close releases the directory handle.
func (d *DiskThumbnails) Close() error {
	return d.root.Close()
}

// thumbName returns the file name of the thumbnail of a collage.
func thumbName(collageID uint) string {
	return strconv.FormatUint(uint64(collageID), 10) + ".jpg"
}

// Save implements ThumbnailFiles: temp file in the same directory, then
// rename. On error no temp file is left.
func (d *DiskThumbnails) Save(collageID uint, r io.Reader) (err error) {
	name := thumbName(collageID)
	tmp := ".tmp-" + rand.Text()
	f, err := d.root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, thumbFilePerm)
	if err != nil {
		return fmt.Errorf("create temp thumbnail: %w", err)
	}
	defer func() {
		if err != nil {
			_ = d.root.Remove(tmp)
		}
	}()
	if _, err := io.Copy(f, r); err != nil {
		_ = f.Close()
		return fmt.Errorf("write thumbnail %q: %w", name, err)
	}
	if err := f.Close(); err != nil {
		return fmt.Errorf("close thumbnail %q: %w", name, err)
	}
	if err := d.root.Rename(tmp, name); err != nil {
		return fmt.Errorf("rename temp thumbnail to %q: %w", name, err)
	}
	return nil
}

// Open implements ThumbnailFiles.
func (d *DiskThumbnails) Open(collageID uint) (io.ReadSeekCloser, error) {
	name := thumbName(collageID)
	f, err := d.root.Open(name)
	if err != nil {
		return nil, fmt.Errorf("open thumbnail %q: %w", name, err)
	}
	return f, nil
}

// Copy implements ThumbnailFiles.
func (d *DiskThumbnails) Copy(srcID, dstID uint) error {
	src, err := d.Open(srcID)
	if err != nil {
		return err
	}
	defer src.Close()
	return d.Save(dstID, src)
}

// Delete implements ThumbnailFiles.
func (d *DiskThumbnails) Delete(collageID uint) error {
	name := thumbName(collageID)
	if err := d.root.Remove(name); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("remove thumbnail %q: %w", name, err)
	}
	return nil
}

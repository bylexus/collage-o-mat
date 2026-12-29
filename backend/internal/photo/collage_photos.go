package photo

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"path"

	"collageomat/internal/apperr"
	"collageomat/internal/collage"
	"collageomat/internal/jsoncol"
)

// CollagePhotos implements collage.Photos: the photo operations the collage
// service needs. The collage service checks ownership before it calls them.
// It works on the store and the files directly (not on Service), because
// Service itself depends on the collage service.
type CollagePhotos struct {
	store Store
	files FileStorage
}

var _ collage.Photos = (*CollagePhotos)(nil)

// NewCollagePhotos returns the collage.Photos adapter.
func NewCollagePhotos(store Store, files FileStorage) *CollagePhotos {
	return &CollagePhotos{store: store, files: files}
}

// StatsByCollages implements collage.Photos.
func (c *CollagePhotos) StatsByCollages(ctx context.Context, collageIDs []uint) (map[uint]collage.PhotoStats, error) {
	return c.store.StatsByCollages(ctx, collageIDs)
}

// SizeByCollage implements collage.Photos.
func (c *CollagePhotos) SizeByCollage(ctx context.Context, collageID uint) (int64, error) {
	return c.store.SizeByCollage(ctx, collageID)
}

// CountAllByCollage implements collage.Photos.
func (c *CollagePhotos) CountAllByCollage(ctx context.Context) (map[uint]int, error) {
	return c.store.CountAllByCollage(ctx)
}

// ListForCollage implements collage.Photos.
func (c *CollagePhotos) ListForCollage(ctx context.Context, collageID uint) ([]collage.PhotoView, error) {
	photos, err := c.store.ListByCollage(ctx, collageID)
	if err != nil {
		return nil, err
	}
	return views(photos), nil
}

// UpdateProps implements collage.Photos: it sets the props of each listed
// photo. A photo that is not in the collage gives an apperr validation
// error; the photos updated before stay changed unless ctx carries a
// transaction (the collage service runs it in one).
func (c *CollagePhotos) UpdateProps(ctx context.Context, collageID uint, updates []collage.PhotoPropsUpdate) error {
	for _, u := range updates {
		found, err := c.store.UpdatePropsInCollage(ctx, collageID, u.ID, u.Props)
		if err != nil {
			return err
		}
		if !found {
			return apperr.Validation(apperr.KeyInvalidRequest, nil, "unknown photo id %d", u.ID)
		}
	}
	return nil
}

// DeleteAllForCollage implements collage.Photos: it deletes the rows, then
// the collage's photo directory. Both steps are idempotent, so a failed
// call can be repeated.
func (c *CollagePhotos) DeleteAllForCollage(ctx context.Context, collageID uint) error {
	if err := c.store.DeleteByCollage(ctx, collageID); err != nil {
		return err
	}
	if err := c.files.RemoveDir(collageDir(collageID)); err != nil {
		return fmt.Errorf("remove photo files of collage %d: %w", collageID, err)
	}
	return nil
}

// CopyAllForCollage implements collage.Photos: it copies the photos of
// srcCollageID to dstCollageID, id ascending. Each copy is a new row with
// the same connector, source asset ID, MIME type, size and props, and a
// stream copy of the file with a new name (see newFileName). SizeBytes of the
// copy is the number of bytes copied. The caller updates the content size of
// dstCollageID and checks the storage limit (see Store.CreateAll).
//
// A photo whose source file does not exist (fs.ErrNotExist) is skipped with
// a warning in the log and counted. Every other error stops the copy and is
// returned together with the result so far: its Files must be removed by the
// caller (RemoveFiles).
func (c *CollagePhotos) CopyAllForCollage(ctx context.Context, srcCollageID, dstCollageID uint) (collage.PhotoCopies, error) {
	var res collage.PhotoCopies
	photos, err := c.store.ListByCollage(ctx, srcCollageID)
	if err != nil {
		return res, err
	}
	res.IDs = make(map[uint]uint, len(photos))
	for i := range photos {
		src := &photos[i]
		p, err := copyPhoto(c.files, src, dstCollageID, src.ConnectorID, src.Props, func(p *Photo) error {
			return c.store.CreateAll(ctx, []*Photo{p})
		})
		if errors.Is(err, fs.ErrNotExist) {
			slog.Warn("duplicate collage: photo file missing, photo skipped",
				"collage", src.CollageID, "photo", src.ID, "file", src.FileName)
			res.Skipped++
			continue
		}
		if err != nil {
			return res, err
		}
		res.IDs[src.ID] = p.ID
		res.Files = append(res.Files, p.FileName)
	}
	return res, nil
}

// RemoveFiles implements collage.Photos.
func (c *CollagePhotos) RemoveFiles(files []string) error {
	return removeFiles(c.files, files)
}

// removeFiles removes the files names, also if one of them fails.
func removeFiles(files FileStorage, names []string) error {
	var errs []error
	for _, name := range names {
		errs = append(errs, files.Remove(name))
	}
	return errors.Join(errs...)
}

// FilesByCollage implements collage.Photos.
func (c *CollagePhotos) FilesByCollage(ctx context.Context, collageID uint) (map[uint]string, error) {
	photos, err := c.store.ListByCollage(ctx, collageID)
	if err != nil {
		return nil, err
	}
	files := make(map[uint]string, len(photos))
	for i := range photos {
		files[photos[i].ID] = photos[i].FileName
	}
	return files, nil
}

// OpenFile implements collage.Photos.
func (c *CollagePhotos) OpenFile(name string) (io.ReadSeekCloser, error) {
	return c.files.Open(name)
}

// CheckPhoto implements collage.Photos: it reads only the image header (see
// checkImage).
func (c *CollagePhotos) CheckPhoto(data []byte, mimeType string) error {
	_, err := checkImage(data, mimeType)
	return err
}

// copyPhoto copies src (file, then row) into the collage dstCollageID (may be
// the collage of src), with the given connector ID and props, and returns the
// new photo. create stores the row. A missing source file gives an error that
// matches fs.ErrNotExist. If a step fails, neither the row nor the file is
// left.
func copyPhoto(files FileStorage, src *Photo, dstCollageID uint,
	connectorID *uint, props jsoncol.JSON, create func(p *Photo) error,
) (*Photo, error) {
	in, err := files.Open(src.FileName)
	if err != nil {
		return nil, fmt.Errorf("open file of photo %d: %w", src.ID, err)
	}
	defer func() { _ = in.Close() }()

	name := newFileName(dstCollageID, path.Ext(src.FileName))
	counter := &countingReader{r: in}
	if err := files.Save(name, counter); err != nil {
		// %v: only a missing source file may match fs.ErrNotExist.
		return nil, fmt.Errorf("copy file of photo %d: %v", src.ID, err)
	}
	p := &Photo{
		CollageID:     dstCollageID,
		ConnectorID:   connectorID,
		SourceAssetID: src.SourceAssetID,
		FileName:      name,
		SizeBytes:     counter.n,
		MimeType:      src.MimeType,
		WidthPx:       src.WidthPx,
		HeightPx:      src.HeightPx,
		Props:         props,
	}
	if err := create(p); err != nil {
		return nil, errors.Join(err, files.Remove(name))
	}
	return p, nil
}

// countingReader counts the bytes read from r.
type countingReader struct {
	r io.Reader
	n int64
}

func (c *countingReader) Read(b []byte) (int, error) {
	n, err := c.r.Read(b)
	c.n += int64(n)
	return n, err
}

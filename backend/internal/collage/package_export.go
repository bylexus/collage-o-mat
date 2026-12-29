package collage

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"path"
	"strconv"
	"time"
)

// Package is one collage that is ready to be exported (see Service.Package).
type Package struct {
	collage *Detail
	// files maps the photo ids to the names of the photo files.
	files  map[uint]string
	photos Photos
	thumbs ThumbnailFiles
}

// Package loads the collage id of the user for an export. The database rows
// are read here in one transaction; Write reads only files, so that a slow
// download does not keep a transaction open.
func (s *Service) Package(ctx context.Context, userID, id uint) (*Package, error) {
	p := &Package{photos: s.photos, thumbs: s.thumbs}
	err := s.tx.InTx(ctx, func(ctx context.Context) error {
		var err error
		if p.collage, err = s.Detail(ctx, userID, id); err != nil {
			return err
		}
		if p.files, err = s.photos.FilesByCollage(ctx, id); err != nil {
			return fmt.Errorf("list photo files of collage %d: %w", id, err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return p, nil
}

// PackageWriter is Package for callers that do not know the types of this
// package (implements desktop.Packages): it returns Package.Write.
func (s *Service) PackageWriter(ctx context.Context, userID, id uint) (func(ctx context.Context, w io.Writer) error, error) {
	p, err := s.Package(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	return p.Write, nil
}

// FileName returns the file name of the package (see PackageFileName).
func (p *Package) FileName() string {
	return PackageFileName(p.collage.Name)
}

// Write writes the package as ZIP to w. The photo files are streamed. After
// an error, the data in w is not complete and must not be used.
//
// A photo whose file does not exist (missing on the server, or deleted since
// Service.Package) is listed in collage.json without file. For this reason
// collage.json is the last entry.
func (p *Package) Write(ctx context.Context, w io.Writer) error {
	now := time.Now()
	zw := &packageWriter{zip: zip.NewWriter(w), modified: now}
	err := zw.addJSON(manifestEntry, packageManifest{
		Format:        packageFormat,
		FormatVersion: packageFormatVersion,
		ExportedAt:    now.UTC().Truncate(time.Second),
	})
	if err != nil {
		return err
	}
	if err := p.writeThumbnail(zw); err != nil {
		return err
	}
	photos, err := p.writePhotos(ctx, zw)
	if err != nil {
		return err
	}
	err = zw.addJSON(collageEntry, packageCollage{
		Name:     p.collage.Name,
		Settings: p.collage.Settings,
		Photos:   photos,
		Texts:    p.collage.Texts,
		Shapes:   p.collage.Shapes,
	})
	if err != nil {
		return err
	}
	if err := zw.zip.Close(); err != nil {
		return fmt.Errorf("finish package of collage %d: %w", p.collage.ID, err)
	}
	return nil
}

// writePhotos writes the photo files and returns the photo list of
// collage.json, never nil.
func (p *Package) writePhotos(ctx context.Context, zw *packageWriter) ([]packagePhoto, error) {
	photos := make([]packagePhoto, len(p.collage.Photos))
	for i, view := range p.collage.Photos {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		entry, err := p.writePhoto(zw, view.ID)
		if err != nil {
			return nil, fmt.Errorf("export photo %d of collage %d: %w", view.ID, p.collage.ID, err)
		}
		photos[i] = packagePhoto{ID: view.ID, File: entry, MimeType: view.MimeType, Props: view.Props}
	}
	return photos, nil
}

// writePhoto writes the file of the photo id and returns the name of its ZIP
// entry, or "" if the file does not exist.
func (p *Package) writePhoto(zw *packageWriter, id uint) (string, error) {
	file := p.files[id]
	f, err := p.photos.OpenFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		slog.Warn("export collage: photo file missing", "collage", p.collage.ID, "photo", id, "file", file)
		return "", nil
	}
	if err != nil {
		return "", err
	}
	defer f.Close()
	name := photoEntriesInDir + strconv.FormatUint(uint64(id), 10) + path.Ext(file)
	return name, zw.addFile(name, f)
}

// writeThumbnail writes the thumbnail. A collage without thumbnail, or with a
// thumbnail file that cannot be opened, gives a package without thumbnail.
func (p *Package) writeThumbnail(zw *packageWriter) error {
	if p.collage.ThumbnailUpdatedAt == nil {
		return nil
	}
	f, err := p.thumbs.Open(thumbName(p.collage.ID))
	if err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			slog.Error("export collage: open thumbnail", "collage", p.collage.ID, "err", err)
		}
		return nil
	}
	defer f.Close()
	return zw.addFile(thumbnailEntry, f)
}

// packageWriter adds the entries of a package to a ZIP file.
type packageWriter struct {
	zip      *zip.Writer
	modified time.Time
}

// addJSON adds v as compressed JSON file.
func (w *packageWriter) addJSON(name string, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return fmt.Errorf("encode %s: %w", name, err)
	}
	entry, err := w.zip.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: w.modified})
	if err == nil {
		_, err = entry.Write(data)
	}
	if err != nil {
		return fmt.Errorf("write %s: %w", name, err)
	}
	return nil
}

// addFile adds the content of r without compression (images are compressed
// already).
func (w *packageWriter) addFile(name string, r io.Reader) error {
	entry, err := w.zip.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Store, Modified: w.modified})
	if err == nil {
		_, err = io.Copy(entry, r)
	}
	if err != nil {
		return fmt.Errorf("write %s: %w", name, err)
	}
	return nil
}

package photo

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"path"
	"strings"

	"collageomat/internal/apperr"
	"collageomat/internal/imaging"
)

const (
	// thumbEdge is the maximum long edge of a photo thumb in pixels.
	thumbEdge = 320
	// thumbJPEGQuality is the JPEG quality of photo thumbs.
	thumbJPEGQuality = 80
)

// thumbName returns the path of the thumb of the photo file fileName:
// "<collageId>/<random>_thumb.jpg". It is stored beside the photo file, has no
// database entry and does not count to the storage limit.
func thumbName(fileName string) string {
	return strings.TrimSuffix(fileName, path.Ext(fileName)) + "_thumb.jpg"
}

// OpenThumb returns a photo of a collage of the user and its opened thumb (a
// JPEG). A missing thumb is created from the photo file and stored; a failure
// to store it is only logged. The caller must close the thumb.
//
// A photo file that cannot be processed gives an apperr validation error.
func (s *Service) OpenThumb(ctx context.Context, userID, collageID, photoID uint) (*Photo, io.ReadSeekCloser, error) {
	p, err := s.find(ctx, userID, collageID, photoID)
	if err != nil {
		return nil, nil, err
	}
	name := thumbName(p.FileName)
	f, err := s.files.Open(name)
	if err == nil {
		return p, f, nil
	}
	if !errors.Is(err, fs.ErrNotExist) {
		return nil, nil, fmt.Errorf("open thumb of photo %d: %w", p.ID, err)
	}

	data, err := s.createThumb(ctx, p)
	if err != nil {
		return nil, nil, fmt.Errorf("create thumb of photo %d: %w", p.ID, err)
	}
	if err := s.files.Save(name, bytes.NewReader(data)); err != nil {
		slog.Warn("save photo thumb", "file", name, "err", err)
	} else {
		s.removeOrphanThumb(context.WithoutCancel(ctx), p)
	}
	return p, nopCloser{bytes.NewReader(data)}, nil
}

// createThumb returns the thumb of p, made from its photo file. It runs when a
// decode slot of the service's limiter is free.
func (s *Service) createThumb(ctx context.Context, p *Photo) ([]byte, error) {
	format, err := imaging.Format(p.MimeType)
	if err != nil {
		return nil, err
	}
	f, err := s.files.Open(p.FileName)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(f)
	if err != nil {
		return nil, fmt.Errorf("read %q: %w", p.FileName, err)
	}
	res, err := s.decoder.Process(ctx, data, format, imaging.Options{
		MaxEdge: thumbEdge,
		Quality: thumbJPEGQuality,
	})
	if err != nil {
		return nil, err
	}
	return res.Data, nil
}

// removeOrphanThumb removes the just stored thumb of p if p was deleted while
// the thumb was created. It runs after the thumb is stored: a delete that
// removes the row later also removes the thumb (see Delete).
func (s *Service) removeOrphanThumb(ctx context.Context, p *Photo) {
	_, err := s.store.FindInCollage(ctx, p.CollageID, p.ID)
	if errors.Is(err, apperr.ErrNotFound) {
		s.removeFile(thumbName(p.FileName))
		return
	}
	if err != nil {
		slog.Warn("check photo of new thumb", "photo", p.ID, "err", err)
	}
}

// nopCloser adds a no-op Close to a bytes.Reader.
type nopCloser struct{ *bytes.Reader }

func (nopCloser) Close() error { return nil }

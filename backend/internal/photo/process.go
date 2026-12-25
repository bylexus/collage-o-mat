package photo

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io"

	"collageomat/internal/apperr"
	"collageomat/internal/imaging"
)

const (
	// MaxUploadBytes is the maximum size of one uploaded image file.
	MaxUploadBytes = 50 << 20 // 50 MiB
	// maxUploadEdge is the maximum long edge of a stored upload in pixels.
	// Larger images are downscaled, smaller ones are never upscaled.
	maxUploadEdge = 2560
	// uploadJPEGQuality is the JPEG quality of stored uploads.
	uploadJPEGQuality = 90
	// maxOriginalEdge is the maximum long edge of a stored original import.
	// It is so large that originals are never scaled in practice
	// (imaging.MaxPixels limits the input size).
	maxOriginalEdge = 1 << 16
	// originalJPEGQuality is the JPEG quality of stored original imports.
	originalJPEGQuality = 90
)

// processUpload turns the bytes of an uploaded image of the given decoder
// format (see imaging.Format) into the stored JPEG (see imaging.Process):
// long edge at most maxUploadEdge. It runs when a decode slot of the
// service's limiter is free and stops waiting when ctx is done.
func (s *Service) processUpload(ctx context.Context, data []byte, format string) (preview, error) {
	res, err := s.decoder.Process(ctx, data, format, imaging.Options{
		MaxEdge: maxUploadEdge,
		Quality: uploadJPEGQuality,
	})
	return preview(res), err
}

// processOriginal reads an original image of a source (at most
// maxPreviewBytes) and turns it into the stored JPEG (see imaging.Process)
// without scaling. Like processUpload, it runs when a decode slot of the
// service's limiter is free. An image that cannot be read or processed
// gives an apperr upstream error: it is a problem of the source image, not
// of the client's request.
func (s *Service) processOriginal(ctx context.Context, r io.Reader, contentType string) (preview, error) {
	format, err := imaging.Format(contentType)
	if err != nil {
		return preview{}, apperr.Upstream("photo.originalTypeUnsupported", apperr.Params{"contentType": contentType},
			"unsupported image type %q in original size (expected JPEG, PNG or WebP)", contentType)
	}
	data, err := readDownload(r)
	if err != nil {
		return preview{}, err
	}
	res, err := s.decoder.Process(ctx, data, format, imaging.Options{
		MaxEdge: maxOriginalEdge,
		Quality: originalJPEGQuality,
	})
	if v, ok := apperr.AsValidation(err); ok {
		return preview{}, apperr.Upstream(v.Key, v.Params, "%s", v.Message)
	}
	if err != nil {
		return preview{}, fmt.Errorf("process original image: %w", err)
	}
	return preview(res), nil
}

// readDownload reads a downloaded image (preview or original) of at most
// maxPreviewBytes. All errors are apperr upstream errors.
func readDownload(r io.Reader) ([]byte, error) {
	data, err := imaging.ReadLimited(r, maxPreviewBytes)
	if errors.Is(err, apperr.ErrTooLarge) {
		return nil, errImageTooLarge()
	}
	if err != nil {
		// The detail is the read error itself, without the added context.
		return nil, errDownloadFailed(cmp.Or(errors.Unwrap(err), err))
	}
	if len(data) == 0 {
		return nil, apperr.Upstream("photo.imageEmpty", nil, "image is empty")
	}
	return data, nil
}

// errDownloadFailed is the upstream error for a failed image download
// (param "detail" = the read error).
func errDownloadFailed(err error) error {
	return apperr.Upstream("photo.downloadFailed", apperr.Params{"detail": err.Error()}, "download failed: %w", err)
}

// errImageTooLarge is the upstream error for a source image larger than
// maxPreviewBytes (param "maxMiB").
func errImageTooLarge() error {
	return apperr.Upstream("photo.imageTooLarge", apperr.Params{"maxMiB": maxPreviewBytes >> 20},
		"image is larger than %d MiB", maxPreviewBytes>>20)
}

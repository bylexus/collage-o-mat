package imaging

import (
	"fmt"
	"io"

	"collageomat/internal/apperr"
)

// ReadLimited reads r completely. More than maxBytes gives an error that
// matches apperr.ErrTooLarge.
func ReadLimited(r io.Reader, maxBytes int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, maxBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read image: %w", err)
	}
	if int64(len(data)) > maxBytes {
		return nil, fmt.Errorf("image is larger than %d MiB: %w", maxBytes>>20, apperr.ErrTooLarge)
	}
	return data, nil
}

// ReadUpload reads an image that the client uploads (see ReadLimited). An
// empty body gives an apperr validation error.
func ReadUpload(r io.Reader, maxBytes int64) ([]byte, error) {
	data, err := ReadLimited(r, maxBytes)
	if err != nil {
		return nil, err
	}
	if len(data) == 0 {
		return nil, apperr.Validation("upload.empty", nil, "the uploaded file is empty")
	}
	return data, nil
}

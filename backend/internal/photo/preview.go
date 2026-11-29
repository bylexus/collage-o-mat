package photo

import (
	"bytes"
	"image"
	_ "image/jpeg" // registers the JPEG decoder for image.DecodeConfig
	"io"
	"mime"

	_ "golang.org/x/image/webp" // registers the WebP decoder for image.DecodeConfig

	"collageomat/internal/apperr"
	"collageomat/internal/imaging"
)

// maxPreviewBytes limits the size of one downloaded image (preview or
// original, see readOriginal). Immich previews (about 1440 px) are a few
// hundred KB.
const maxPreviewBytes = 50 << 20 // 50 MiB

// imageFormat describes an accepted preview image type.
type imageFormat struct {
	ext    string // file extension incl. dot
	decode string // format name reported by image.DecodeConfig
}

// previewFormats maps the accepted Content-Types to their format.
var previewFormats = map[string]imageFormat{
	"image/jpeg": {ext: ".jpg", decode: "jpeg"},
	"image/webp": {ext: ".webp", decode: "webp"},
}

// preview is a downloaded and checked preview image.
type preview struct {
	data     []byte
	mimeType string
	ext      string
	width    int
	height   int
}

// readPreview reads a preview image from r and checks it: the Content-Type
// must be JPEG or WebP and the data must be an image of that type. It
// returns an apperr upstream error if the source sent something else.
func readPreview(r io.Reader, contentType string) (preview, error) {
	mimeType, _, _ := mime.ParseMediaType(contentType)
	format, ok := previewFormats[mimeType]
	if !ok {
		return preview{}, apperr.Upstream("photo.previewTypeUnsupported", apperr.Params{"contentType": contentType},
			"unsupported image type %q (expected image/jpeg or image/webp)", contentType)
	}
	data, err := io.ReadAll(io.LimitReader(r, maxPreviewBytes+1))
	if err != nil {
		return preview{}, errDownloadFailed(err)
	}
	if len(data) > maxPreviewBytes {
		return preview{}, errImageTooLarge()
	}
	cfg, decoded, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return preview{}, imaging.ErrUnreadable(err, true)
	}
	if decoded != format.decode {
		return preview{}, imaging.ErrTypeMismatch(decoded, mimeType, true)
	}
	if cfg.Width <= 0 || cfg.Height <= 0 {
		return preview{}, imaging.ErrNoPixelSize(true)
	}
	return preview{data: data, mimeType: mimeType, ext: format.ext, width: cfg.Width, height: cfg.Height}, nil
}

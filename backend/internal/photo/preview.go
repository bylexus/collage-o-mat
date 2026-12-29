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
// original, see readDownload). Immich previews (about 1440 px) are a few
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

// preview is a checked image that is ready to be stored: a downloaded
// preview, or a processed upload or original.
type preview imaging.Result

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
	data, err := readDownload(r)
	if err != nil {
		return preview{}, err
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
	return preview{Data: data, MimeType: mimeType, Ext: format.ext, Width: cfg.Width, Height: cfg.Height}, nil
}

// checkImage checks an image file that is stored unchanged and does not come
// from a connector: mimeType must be JPEG or WebP and the data must be an image
// of that type with at most imaging.MaxPixels pixels. It returns an apperr
// validation error if not.
func checkImage(data []byte, mimeType string) (preview, error) {
	format, ok := previewFormats[mimeType]
	if !ok {
		return preview{}, apperr.Validation("photo.previewTypeUnsupported", apperr.Params{"contentType": mimeType},
			"unsupported image type %q (expected image/jpeg or image/webp)", mimeType)
	}
	if len(data) == 0 {
		return preview{}, apperr.Validation("photo.imageEmpty", nil, "image is empty")
	}
	cfg, err := imaging.CheckHeader(data, format.decode)
	if err != nil {
		return preview{}, err
	}
	return preview{Data: data, MimeType: mimeType, Ext: format.ext, Width: cfg.Width, Height: cfg.Height}, nil
}

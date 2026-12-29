package imaging

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"hash/crc32"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"image/png"
	"runtime"
	"slices"
	"testing"

	"collageomat/internal/apperr"
)

var (
	red   = color.NRGBA{R: 255, A: 255}
	green = color.NRGBA{G: 255, A: 255}
	blue  = color.NRGBA{B: 255, A: 255}
	black = color.NRGBA{A: 255}
	white = color.NRGBA{R: 255, G: 255, B: 255, A: 255}
)

// webp1x1 is a WebP image of 1 x 1 pixel (the libraries have no encoder).
const webp1x1 = "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA"

func filled(w, h int, c color.Color) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	draw.Draw(img, img.Rect, image.NewUniform(c), image.Point{}, draw.Src)
	return img
}

func pngBytes(t *testing.T, img image.Image) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func jpegBytes(t *testing.T, img image.Image) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 100}); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// pngHeader returns a PNG file that has only the header of a w x h image.
func pngHeader(w, h uint32) []byte {
	ihdr := []byte("IHDR")
	ihdr = binary.BigEndian.AppendUint32(ihdr, w)
	ihdr = binary.BigEndian.AppendUint32(ihdr, h)
	ihdr = append(ihdr, 8, 2, 0, 0, 0) // 8 bit RGB
	out := []byte("\x89PNG\r\n\x1a\n")
	out = binary.BigEndian.AppendUint32(out, uint32(len(ihdr)-4))
	out = append(out, ihdr...)
	return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(ihdr))
}

// withExif inserts an EXIF block after the start marker of a JPEG file.
func withExif(jpegData, tiff []byte) []byte {
	segment := append([]byte("Exif\x00\x00"), tiff...)
	out := []byte{0xff, 0xd8, 0xff, 0xe1}
	out = binary.BigEndian.AppendUint16(out, uint16(len(segment)+2))
	out = append(out, segment...)
	return append(out, jpegData[2:]...)
}

// orientationTIFF returns EXIF data with only the orientation tag.
func orientationTIFF(orientation uint16) []byte {
	b := []byte("II*\x00")
	b = binary.LittleEndian.AppendUint32(b, 8)      // offset of the directory
	b = binary.LittleEndian.AppendUint16(b, 1)      // one entry
	b = binary.LittleEndian.AppendUint16(b, 0x0112) // orientation
	b = binary.LittleEndian.AppendUint16(b, 3)      // type short
	b = binary.LittleEndian.AppendUint32(b, 1)      // one value
	b = binary.LittleEndian.AppendUint16(b, orientation)
	b = binary.LittleEndian.AppendUint16(b, 0)
	return binary.LittleEndian.AppendUint32(b, 0) // no next directory
}

// process runs Process and decodes the result, which must have the size w x h.
func process(t *testing.T, data []byte, format string, opts Options, w, h int) image.Image {
	t.Helper()
	res, err := Process(data, format, opts)
	if err != nil {
		t.Fatal(err)
	}
	if res.MimeType != "image/jpeg" || res.Ext != ".jpg" {
		t.Errorf("result type = %q %q, want JPEG", res.MimeType, res.Ext)
	}
	img, err := jpeg.Decode(bytes.NewReader(res.Data))
	if err != nil {
		t.Fatalf("the result is no JPEG: %v", err)
	}
	if res.Width != w || res.Height != h || img.Bounds().Dx() != w || img.Bounds().Dy() != h {
		t.Errorf("size = %d x %d, file %v, want %d x %d", res.Width, res.Height, img.Bounds(), w, h)
	}
	return img
}

// wantPixel compares with a tolerance for the JPEG compression.
func wantPixel(t *testing.T, img image.Image, x, y int, want color.NRGBA) {
	t.Helper()
	got := color.NRGBAModel.Convert(img.At(x, y)).(color.NRGBA)
	near := func(a, b uint8) bool { return max(a, b)-min(a, b) <= 12 }
	if !near(got.R, want.R) || !near(got.G, want.G) || !near(got.B, want.B) {
		t.Errorf("pixel (%d, %d) = %v, want about %v", x, y, got, want)
	}
}

func wantValidation(t *testing.T, err error, key string) {
	t.Helper()
	v, ok := apperr.AsValidation(err)
	if !ok || v.Key != key {
		t.Errorf("err = %v, want the validation error %q", err, key)
	}
}

func TestFormat(t *testing.T) {
	t.Parallel()
	valid := map[string]string{
		"image/jpeg":                "jpeg",
		"image/png":                 "png",
		"IMAGE/WebP; charset=utf-8": "webp",
	}
	for contentType, want := range valid {
		if got, err := Format(contentType); err != nil || got != want {
			t.Errorf("Format(%q) = %q, %v, want %q", contentType, got, err, want)
		}
	}
	for _, contentType := range []string{"", "jpeg", "image/", "image/gif", "image/svg+xml", "text/html", "application/json"} {
		_, err := Format(contentType)
		wantValidation(t, err, "image.unsupported")
	}
}

func TestProcessFormats(t *testing.T) {
	t.Parallel()
	webp, err := base64.StdEncoding.DecodeString(webp1x1)
	if err != nil {
		t.Fatal(err)
	}
	opts := Options{MaxEdge: 100}
	wantPixel(t, process(t, jpegBytes(t, filled(20, 10, red)), "jpeg", opts, 20, 10), 5, 5, color.NRGBA{R: 254, A: 255})
	wantPixel(t, process(t, pngBytes(t, filled(20, 10, blue)), "png", opts, 20, 10), 5, 5, blue)
	process(t, webp, "webp", opts, 1, 1)
}

func TestProcessRejectsBadData(t *testing.T) {
	t.Parallel()
	pngData := pngBytes(t, filled(50, 50, red))
	jpegData := jpegBytes(t, filled(50, 50, red))
	tests := map[string]struct {
		data    []byte
		format  string
		wantKey string
	}{
		"empty":              {nil, "jpeg", "image.unsupported"},
		"text":               {[]byte("no image"), "jpeg", "image.unsupported"},
		"HTML":               {[]byte("<html><script>alert(1)</script></html>"), "png", "image.unsupported"},
		"GIF":                {[]byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;"), "png", "image.unsupported"},
		"PNG as JPEG":        {pngData, "jpeg", "image.typeMismatch"},
		"JPEG as WebP":       {jpegData, "webp", "image.typeMismatch"},
		"JPEG marker only":   {jpegData[:4], "jpeg", "image.unreadable"},
		"cut off JPEG":       {jpegData[:len(jpegData)/2], "jpeg", "image.unreadable"},
		"cut off PNG":        {pngData[:len(pngData)/2], "png", "image.unreadable"},
		"PNG header only":    {pngHeader(10, 10), "png", "image.unreadable"},
		"PNG with no pixels": {pngHeader(0, 10), "png", "image.unreadable"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			_, err := Process(tt.data, tt.format, Options{MaxEdge: 100})
			wantValidation(t, err, tt.wantKey)
		})
	}
}

// The files have no pixel data: another error than tooManyPixels would show
// that the decoder (which reserves the memory) runs before the check.
func TestProcessChecksPixelLimitBeforeDecode(t *testing.T) {
	t.Parallel()
	for _, size := range [][2]uint32{{10_000, 6_001}, {60_000_001, 1}, {1 << 30, 2}} {
		_, err := Process(pngHeader(size[0], size[1]), "png", Options{MaxEdge: 100})
		wantValidation(t, err, "image.tooManyPixels")
	}
	cfg, err := CheckHeader(pngHeader(10_000, 6_000), "png")
	if err != nil || cfg.Width != 10_000 || cfg.Height != 6_000 {
		t.Errorf("60 megapixels: size %d x %d, err %v, want valid", cfg.Width, cfg.Height, err)
	}
}

func TestProcessScales(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		w, h, maxEdge int
		square        bool
		wantW, wantH  int
	}{
		"landscape":                 {w: 400, h: 200, maxEdge: 100, wantW: 100, wantH: 50},
		"portrait":                  {w: 200, h: 400, maxEdge: 100, wantW: 50, wantH: 100},
		"exactly the limit":         {w: 100, h: 60, maxEdge: 100, wantW: 100, wantH: 60},
		"one pixel more":            {w: 101, h: 60, maxEdge: 100, wantW: 100, wantH: 59},
		"small image is not scaled": {w: 30, h: 20, maxEdge: 100, wantW: 30, wantH: 20},
		"very thin":                 {w: 1000, h: 1, maxEdge: 100, wantW: 100, wantH: 1},
		"square":                    {w: 400, h: 200, maxEdge: 100, square: true, wantW: 100, wantH: 100},
		"small square":              {w: 30, h: 20, maxEdge: 100, square: true, wantW: 20, wantH: 20},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			img := process(t, pngBytes(t, filled(tt.w, tt.h, green)), "png",
				Options{MaxEdge: tt.maxEdge, Square: tt.square}, tt.wantW, tt.wantH)
			// No dark or white border from the scaling.
			wantPixel(t, img, 0, 0, green)
			wantPixel(t, img, tt.wantW-1, tt.wantH-1, green)
		})
	}
}

func TestProcessSquareTakesCenter(t *testing.T) {
	t.Parallel()
	img := filled(300, 100, red)
	draw.Draw(img, image.Rect(100, 0, 200, 100), image.NewUniform(green), image.Point{}, draw.Src)
	got := process(t, pngBytes(t, img), "png", Options{MaxEdge: 500, Square: true}, 100, 100)
	wantPixel(t, got, 2, 50, green)
	wantPixel(t, got, 97, 50, green)
}

func TestProcessAppliesOrientation(t *testing.T) {
	t.Parallel()
	// The stored image has these colours in its corners: red (top left),
	// green (top right), blue (bottom left), black (bottom right).
	const w, h = 64, 32
	img := filled(w, h, red)
	draw.Draw(img, image.Rect(w/2, 0, w, h/2), image.NewUniform(green), image.Point{}, draw.Src)
	draw.Draw(img, image.Rect(0, h/2, w/2, h), image.NewUniform(blue), image.Point{}, draw.Src)
	draw.Draw(img, image.Rect(w/2, h/2, w, h), image.NewUniform(black), image.Point{}, draw.Src)
	data := jpegBytes(t, img)

	tests := map[uint16][4]color.NRGBA{ // upright corners in the same order
		0: {red, green, blue, black}, // invalid: no change
		1: {red, green, blue, black},
		2: {green, red, black, blue},
		3: {black, blue, green, red},
		4: {blue, black, red, green},
		5: {red, blue, green, black},
		6: {blue, red, black, green},
		7: {black, green, blue, red},
		8: {green, black, red, blue},
		9: {red, green, blue, black}, // invalid: no change
	}
	for orientation, want := range tests {
		t.Run(fmt.Sprint(orientation), func(t *testing.T) {
			wantW, wantH := w, h
			if orientation >= 5 && orientation <= 8 {
				wantW, wantH = h, w
			}
			got := process(t, withExif(data, orientationTIFF(orientation)), "jpeg", Options{MaxEdge: 100}, wantW, wantH)
			wantPixel(t, got, 3, 3, want[0])
			wantPixel(t, got, wantW-4, 3, want[1])
			wantPixel(t, got, 3, wantH-4, want[2])
			wantPixel(t, got, wantW-4, wantH-4, want[3])
		})
	}
}

func TestProcessIgnoresBrokenExif(t *testing.T) {
	t.Parallel()
	data := jpegBytes(t, filled(20, 10, red))
	hugeCount := orientationTIFF(6)
	copy(hugeCount[14:], "\xff\xff\xff\xff") // number of values of the tag
	selfReference := orientationTIFF(6)
	copy(selfReference[len(selfReference)-4:], "\x08\x00\x00\x00") // next directory = this one
	for name, tiff := range map[string][]byte{
		"empty":            nil,
		"garbage":          []byte("garbage"),
		"cut off":          orientationTIFF(6)[:12],
		"wrong offset":     []byte("II*\x00\xff\xff\xff\xff"),
		"huge value count": hugeCount,
	} {
		t.Run(name, func(t *testing.T) {
			process(t, withExif(data, tiff), "jpeg", Options{MaxEdge: 100}, 20, 10)
		})
	}
	t.Run("endless directories", func(t *testing.T) {
		if _, err := Process(withExif(data, selfReference), "jpeg", Options{MaxEdge: 100}); err != nil {
			t.Error(err)
		}
	})
}

// A small image with hostile EXIF data must not use much memory or run without
// an end.
func TestProcessLimitsMemoryForExif(t *testing.T) {
	// Not parallel: other tests would change the memory statistics.
	// Two empty directories (offsets 8 and 14) that point to each other.
	cycle := []byte("II*\x00\x08\x00\x00\x00" + "\x00\x00\x0e\x00\x00\x00" + "\x00\x00\x08\x00\x00\x00")
	// 2 bytes per value: the size of the values overflows 32 bits.
	hugeCount := orientationTIFF(6)
	copy(hugeCount[14:], "\x01\x00\x00\x80")

	data := jpegBytes(t, filled(20, 10, red))
	for name, tiff := range map[string][]byte{"cycle": cycle, "huge value count": hugeCount} {
		t.Run(name, func(t *testing.T) {
			var before, after runtime.MemStats
			runtime.ReadMemStats(&before)
			process(t, withExif(data, tiff), "jpeg", Options{MaxEdge: 100}, 20, 10)
			runtime.ReadMemStats(&after)
			if used := after.TotalAlloc - before.TotalAlloc; used > 100<<20 {
				t.Errorf("%d MiB allocated for a small image", used>>20)
			}
		})
	}
}

// Photos contain private data such as the GPS position.
func TestProcessRemovesMetadata(t *testing.T) {
	t.Parallel()
	secret := []byte("47.3769N 8.5417E")
	data := withExif(jpegBytes(t, filled(20, 10, red)), slices.Concat(orientationTIFF(1), secret))
	res, err := Process(data, "jpeg", Options{MaxEdge: 100})
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(res.Data, secret) || bytes.Contains(res.Data, []byte("Exif")) {
		t.Error("the result contains the metadata")
	}
}

func TestProcessDrawsTransparencyOnWhite(t *testing.T) {
	t.Parallel()
	img := filled(60, 20, color.NRGBA{}) // transparent
	draw.Draw(img, image.Rect(40, 0, 60, 20), image.NewUniform(color.NRGBA{A: 128}), image.Point{}, draw.Src)
	data := pngBytes(t, img)
	for _, maxEdge := range []int{60, 30} { // without and with scaling
		got := process(t, data, "png", Options{MaxEdge: maxEdge}, maxEdge, maxEdge/3)
		wantPixel(t, got, 2, 2, white)
		wantPixel(t, got, maxEdge-2, 2, color.NRGBA{R: 127, G: 127, B: 127, A: 255})
	}
}

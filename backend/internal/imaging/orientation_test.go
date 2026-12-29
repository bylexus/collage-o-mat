package imaging

import (
	"bytes"
	"slices"
	"testing"
)

// bigEndianTIFF is EXIF data with orientation 6 after another tag, as many
// cameras write it.
const bigEndianTIFF = "MM\x00*\x00\x00\x00\x08" + "\x00\x02" +
	"\x01\x0f\x00\x02\x00\x00\x00\x04abc\x00" + // manufacturer
	"\x01\x12\x00\x03\x00\x00\x00\x01\x00\x06\x00\x00" +
	"\x00\x00\x00\x00"

func TestExifOrientation(t *testing.T) {
	t.Parallel()
	const (
		soi  = "\xff\xd8"
		jfif = "\xff\xe0\x00\x07JFIF\x00"
		xmp  = "\xff\xe1\x00\x08http:/"
		sos  = "\xff\xda\x00\x02"
	)
	exif := string(withExif([]byte(soi), []byte(bigEndianTIFF))[2:])
	withOrientation := func(change func(tiff []byte)) string {
		tiff := orientationTIFF(6)
		change(tiff)
		return string(withExif([]byte(soi), tiff))
	}
	tests := map[string]struct {
		data string
		want int
	}{
		"big endian":              {soi + exif, 6},
		"little endian":           {withOrientation(func([]byte) {}), 6},
		"after JFIF and XMP":      {soi + jfif + xmp + exif, 6},
		"fill bytes":              {soi + "\xff\xff" + exif, 6},
		"no EXIF":                 {soi + jfif + sos, 1},
		"in the image data":       {soi + sos + exif, 1},
		"empty":                   {"", 1},
		"no JPEG":                 {"xx" + exif, 1},
		"segment length 0":        {soi + "\xff\xe0\x00\x00" + exif, 1},
		"segment after the end":   {soi + "\xff\xe1\xff\xffExif\x00\x00", 1},
		"wrong type":              {withOrientation(func(b []byte) { b[12] = 4 }), 1},
		"two values":              {withOrientation(func(b []byte) { b[14] = 2 }), 1},
		"more entries than data":  {withOrientation(func(b []byte) { b[8], b[9], b[10] = 0xff, 0xff, 0 }), 1},
		"directory after the end": {withOrientation(func(b []byte) { b[4] = 200 }), 1},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			if got := exifOrientation([]byte(tt.data)); got != tt.want {
				t.Errorf("orientation = %d, want %d", got, tt.want)
			}
		})
	}
}

// The second directory describes the thumbnail in the EXIF data, not the
// image.
func TestExifOrientationIgnoresThumbnail(t *testing.T) {
	t.Parallel()
	first := []byte("II*\x00\x08\x00\x00\x00" + "\x00\x00" + "\x0e\x00\x00\x00") // empty, next directory at 14
	tiff := slices.Concat(first, orientationTIFF(6)[8:])
	if got := exifOrientation(withExif([]byte("\xff\xd8"), tiff)); got != 1 {
		t.Errorf("orientation = %d, want 1", got)
	}
}

// FuzzExifOrientation checks that no data causes a panic or a value that is
// not valid. Run it with: go test -fuzz FuzzExifOrientation ./internal/imaging/
func FuzzExifOrientation(f *testing.F) {
	f.Add([]byte(bigEndianTIFF))
	f.Add(orientationTIFF(6))
	f.Add([]byte("II*\x00\xff\xff\xff\xff"))
	f.Fuzz(func(t *testing.T, data []byte) {
		before := bytes.Clone(data)
		// data as EXIF block, and as complete JPEG file.
		for _, v := range []int{tiffOrientation(data), exifOrientation(data), exifOrientation(append([]byte("\xff\xd8"), data...))} {
			if v < 1 || v > 8 {
				t.Errorf("orientation = %d", v)
			}
		}
		if !bytes.Equal(data, before) {
			t.Error("the data was changed")
		}
	})
}

package imaging

import (
	"bytes"
	"encoding/binary"
)

const (
	// JPEG markers (the byte after 0xFF).
	markerSOI  = 0xD8 // start of image
	markerSOS  = 0xDA // start of scan: the image data follows
	markerAPP1 = 0xE1 // EXIF or XMP data

	// tagOrientation is the EXIF tag of the orientation.
	tagOrientation = 0x0112
	// typeShort is the EXIF value type of a 16-bit number.
	typeShort = 3
	// ifdEntrySize is the size of one entry of an EXIF directory in bytes.
	ifdEntrySize = 12
)

// exifHeader is the start of an APP1 segment with EXIF data. A TIFF structure
// follows.
var exifHeader = []byte("Exif\x00\x00")

// exifOrientation returns the EXIF orientation (1–8) of JPEG data. Missing
// or broken EXIF data gives 1 (no change).
//
// The data is untrusted. Only the first EXIF directory is read, and no memory
// is allocated, so the effort is limited by the size of data.
func exifOrientation(data []byte) int {
	return tiffOrientation(exifSegment(data))
}

// exifSegment returns the TIFF structure of the first EXIF segment of JPEG
// data, or nil if there is none before the image data.
func exifSegment(data []byte) []byte {
	if len(data) < 2 || data[0] != 0xFF || data[1] != markerSOI {
		return nil
	}
	rest := data[2:]
	for len(rest) >= 4 && rest[0] == 0xFF {
		marker := rest[1]
		if marker == 0xFF { // fill byte before a marker
			rest = rest[1:]
			continue
		}
		if marker == markerSOS {
			return nil
		}
		// The length includes its own 2 bytes, but not the marker.
		end := 2 + int(binary.BigEndian.Uint16(rest[2:]))
		if end < 4 || end > len(rest) {
			return nil
		}
		if marker == markerAPP1 {
			// Other APP1 segments (XMP) have another header.
			if tiff, ok := bytes.CutPrefix(rest[4:end], exifHeader); ok {
				return tiff
			}
		}
		rest = rest[end:]
	}
	return nil
}

// tiffOrientation returns the orientation (1–8) in the first directory of a
// TIFF structure, or 1 if it is missing or not valid. It does not follow the
// offsets to other directories.
func tiffOrientation(tiff []byte) int {
	if len(tiff) < 8 {
		return 1
	}
	var order binary.ByteOrder
	switch string(tiff[:4]) {
	case "II*\x00":
		order = binary.LittleEndian
	case "MM\x00*":
		order = binary.BigEndian
	default:
		return 1
	}
	offset := uint64(order.Uint32(tiff[4:]))
	if offset+2 > uint64(len(tiff)) {
		return 1
	}
	dir := tiff[offset:]
	count := int(order.Uint16(dir))
	entries := dir[2:]
	for range count {
		if len(entries) < ifdEntrySize {
			return 1
		}
		// Entry: tag (2 bytes), type (2), number of values (4), value (4).
		if order.Uint16(entries) == tagOrientation {
			v := int(order.Uint16(entries[8:]))
			if order.Uint16(entries[2:]) != typeShort || order.Uint32(entries[4:]) != 1 || v < 1 || v > 8 {
				return 1
			}
			return v
		}
		entries = entries[ifdEntrySize:]
	}
	return 1
}

package collage

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"collageomat/internal/apperr"
	"collageomat/internal/jsoncol"
)

// A collage package is a ZIP file with one complete collage: manifest.json,
// collage.json, the photo files (photos/<id>.<ext>) and optionally
// thumbnail.jpg. See Service.Package (export) and Service.Import.

const (
	// packageFormat identifies a collage package (packageManifest.Format).
	packageFormat = "collageomat-collage"
	// packageFormatVersion is the version of the package content. Increase it
	// for each new setting or prop of a collage, a photo, a text or a shape
	// (also if only the frontend knows it): the import then warns the user of
	// an older app that parts of the collage can be missing.
	packageFormatVersion = 1
	// packageExt is the file extension of a collage package.
	packageExt = ".collageomat"
)

// Names of the package entries.
const (
	manifestEntry     = "manifest.json"
	collageEntry      = "collage.json"
	thumbnailEntry    = "thumbnail.jpg"
	photoEntriesInDir = "photos/"
)

// Limits of an imported package (untrusted input).
const (
	// MaxPackageBytes is the maximum size of an imported package file.
	MaxPackageBytes = 2 << 30 // 2 GiB
	// maxPackageUnpackedBytes is the maximum size of all unpacked entries.
	maxPackageUnpackedBytes = 2 << 30 // 2 GiB
	// maxPackageEntries is the maximum number of ZIP entries, and of the
	// photos, the texts and the shapes in collage.json.
	maxPackageEntries = 10_000
	// maxPackageDirectoryBytes is the maximum size of the ZIP directory. It
	// limits the memory before the number of entries is known.
	maxPackageDirectoryBytes = 4 << 20 // 4 MiB
	// maxPackageJSONBytes is the maximum size of manifest.json and of
	// collage.json.
	maxPackageJSONBytes = 32 << 20 // 32 MiB
	// maxPackagePhotoBytes is the maximum size of one photo file.
	maxPackagePhotoBytes = 100 << 20 // 100 MiB
)

// packageManifest is the content of manifest.json.
type packageManifest struct {
	Format        string    `json:"format"`
	FormatVersion int       `json:"formatVersion"`
	ExportedAt    time.Time `json:"exportedAt"`
}

// packageCollage is the content of collage.json as the export writes it. The
// photo ids in the settings and props are those of the source collage.
type packageCollage struct {
	Name     string         `json:"name"`
	Settings jsoncol.JSON   `json:"settings"`
	Photos   []packagePhoto `json:"photos"`
	Texts    []TextData     `json:"texts"`
	Shapes   []ShapeData    `json:"shapes"`
}

// packagePhoto is one photo in collage.json.
type packagePhoto struct {
	ID uint `json:"id"`
	// File is the name of the ZIP entry, or "" if the source server did not
	// have the file.
	File     string       `json:"file"`
	MimeType string       `json:"mimeType"`
	Props    jsoncol.JSON `json:"props"`
}

// packageCollageInput is collage.json as the import reads it: the elements of
// the lists are decoded one by one, so that a bad element does not make the
// complete package unreadable.
type packageCollageInput struct {
	Name     string       `json:"name"`
	Settings jsoncol.JSON `json:"settings"`
	Photos   packageList  `json:"photos"`
	Texts    packageList  `json:"texts"`
	Shapes   packageList  `json:"shapes"`
}

// packageList is a JSON list with elements that are not decoded yet. More
// than maxPackageEntries elements give errPackageTooLarge.
type packageList []json.RawMessage

// UnmarshalJSON implements json.Unmarshaler. null gives an empty list.
func (l *packageList) UnmarshalJSON(data []byte) error {
	*l = nil
	dec := json.NewDecoder(bytes.NewReader(data))
	start, err := dec.Token()
	if err != nil {
		return err
	}
	if start == nil {
		return nil
	}
	if start != json.Delim('[') {
		return errors.New("not a JSON list")
	}
	for dec.More() {
		if len(*l) == maxPackageEntries {
			return errPackageTooLarge()
		}
		var element json.RawMessage
		if err := dec.Decode(&element); err != nil {
			return err
		}
		*l = append(*l, element)
	}
	return nil
}

// errPackageInvalid returns the validation error for a file that is not a
// readable collage package. The reason is only in the English message.
func errPackageInvalid(format string, args ...any) error {
	return apperr.Validation("collagePackage.invalid", nil, "not a valid collage package: %s", fmt.Sprintf(format, args...))
}

// errPackageTooLarge returns the validation error for a package with too many
// entries or too much unpacked data.
func errPackageTooLarge() error {
	return apperr.Validation("collagePackage.tooLarge", nil, "the collage package has too many entries or too much data")
}

// maxFileNameBytes is the maximum length of a file name (the limit of the
// usual file systems).
const maxFileNameBytes = 255

// PackageFileName returns the file name of the package of a collage with the
// given name: "<name>.collageomat". The rules are the same as in exportFileName
// in the frontend (shared/download.ts), change both together: the name is
// lowercased, each run of whitespace or characters that are not allowed in file
// names on common systems is replaced by one "_", and "_" at the start and end
// are removed. An empty name gives "collage". Also, a long name is shortened.
func PackageFileName(name string) string {
	var b strings.Builder
	inRun := false
	for _, c := range strings.ToLower(name) {
		invalid := invalidInFileName(c)
		switch {
		case !invalid:
			b.WriteRune(c)
		case !inRun:
			b.WriteByte('_')
		}
		inRun = invalid
	}
	base := strings.Trim(b.String(), "_")
	if limit := maxFileNameBytes - len(packageExt); len(base) > limit {
		for !utf8.RuneStart(base[limit]) {
			limit--
		}
		base = strings.TrimRight(base[:limit], "_")
	}
	if base == "" {
		base = "collage"
	}
	return base + packageExt
}

// invalidInFileName reports if c is whitespace (with U+FEFF, like \s in
// JavaScript) or not allowed in file names on common systems.
func invalidInFileName(c rune) bool {
	return unicode.IsSpace(c) || c == '\ufeff' || c < 0x20 || c == 0x7f || strings.ContainsRune(`/\:*?"<>|`, c)
}

package collage

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"strings"
	"unicode/utf8"

	"collageomat/internal/apperr"
	"collageomat/internal/jsoncol"
	"collageomat/internal/quota"
)

// fallbackName is the name of an imported collage if the package has none.
const fallbackName = "Collage"

// ImportWarning is a problem of an imported package that did not stop the
// import. Key and Params are like those of an API error (see package apperr);
// Params is never nil.
type ImportWarning struct {
	Key    string        `json:"key"`
	Params apperr.Params `json:"params"`
}

// ImportResult is the result of Service.Import: the new collage and the
// problems of the package (never nil).
type ImportResult struct {
	Summary
	Warnings []ImportWarning
}

// Import makes a new collage of the user from a collage package (see
// Service.Package). The collage gets new photo, text and shape ids; the photo
// ids in the settings and in the text and shape props are changed to the new
// ones (see remapPhotoIDs). The photos have no connector, like uploads.
//
// content is the package file with size bytes (see PackageUploads.Finish). It
// is untrusted and is checked completely before the collage is made. A part that is missing or not valid
// (photo, text, shape, thumbnail, name) is skipped or replaced and gives a
// warning. These errors stop the import:
//   - not a collage package: apperr validation error collagePackage.invalid
//   - too many entries or too much unpacked data: collagePackage.tooLarge
//   - the valid photos and the JSON data do not fit into the storage limit of
//     the user: quota.CopyError (apperr conflict). The complete collage is
//     checked again in the transaction (see checkCopyLimit).
//
// After an error, no rows and no photo files are left.
func (s *Service) Import(ctx context.Context, userID uint, content io.ReaderAt, size int64) (*ImportResult, error) {
	pkg, err := openPackage(content, size)
	if err != nil {
		return nil, err
	}
	in, err := s.readPackage(ctx, pkg)
	if err != nil {
		return nil, err
	}
	used, limit, err := s.quotas.Usage(ctx, userID)
	if err != nil {
		return nil, err
	}
	if needed := in.photoBytes + in.contentBytes(); quota.Exceeds(used, needed, limit) {
		return nil, quota.CopyError(used, limit, needed)
	}
	sum, err := s.createFromPackage(ctx, userID, pkg, in)
	if err != nil {
		return nil, err
	}

	// The thumbnail file is named by the collage id, which is safe to use
	// only after the commit (see removeCopiedFiles).
	if in.thumbnail != nil {
		if err := s.setImportedThumbnail(ctx, sum, in.thumbnail); err != nil {
			slog.Warn("import collage: thumbnail skipped", "collage", sum.ID, "err", err)
			in.warn("collagePackage.thumbnailInvalid", nil)
		}
	}
	return &ImportResult{Summary: *sum, Warnings: in.warnings}, nil
}

// createFromPackage makes the collage with the checked content in of pkg. The
// photos are read again from pkg one by one, so that only one is in memory.
// Their files are written before the transaction, so that the transaction,
// which locks the database for all writers, is short.
func (s *Service) createFromPackage(
	ctx context.Context, userID uint, pkg *packageReader, in *packageContent,
) (sum *Summary, err error) {
	staged := s.photos.StagePhotos()
	defer func() {
		if closeErr := staged.Close(err == nil); closeErr != nil {
			slog.Error("import collage: remove staged photo files", "err", closeErr)
		}
	}()
	for _, p := range in.photos {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		data, err := readEntry(pkg.files[p.File], maxPackagePhotoBytes)
		if err != nil {
			return nil, fmt.Errorf("read photo %q of package: %w", p.File, err)
		}
		if err := staged.Add(NewPhoto{Data: data, MimeType: p.MimeType, Props: p.Props}); err != nil {
			return nil, fmt.Errorf("store photo %q of package: %w", p.File, err)
		}
	}

	err = s.tx.InTx(ctx, func(ctx context.Context) error {
		c := Collage{UserID: userID, Name: in.name, Settings: in.settings}
		if err := s.store.Create(ctx, &c); err != nil {
			return err
		}
		newIDs, err := staged.Store(ctx, c.ID)
		if err != nil {
			return fmt.Errorf("store photos of package: %w", err)
		}
		ids := make(map[uint]uint, len(in.photos))
		for i, p := range in.photos {
			ids[p.ID] = newIDs[i]
		}
		if sum, err = s.fillCopy(ctx, &c, in.texts, in.shapes, ids); err != nil {
			return err
		}
		return s.checkCopyLimit(ctx, sum)
	})
	if err != nil {
		return nil, err
	}
	return sum, nil
}

// setImportedThumbnail sets the thumbnail of the new collage sum from data
// and updates its thumbnail time.
func (s *Service) setImportedThumbnail(ctx context.Context, sum *Summary, data []byte) error {
	if err := s.SetThumbnail(ctx, sum.UserID, sum.ID, "image/jpeg", bytes.NewReader(data)); err != nil {
		return err
	}
	c, err := s.store.FindForUser(ctx, sum.UserID, sum.ID)
	if err != nil {
		return err
	}
	sum.ThumbnailUpdatedAt = c.ThumbnailUpdatedAt
	return nil
}

// packageContent is the checked content of a package.
type packageContent struct {
	name     string
	settings jsoncol.JSON
	// photos are the valid photos (each with a file in the package).
	photos []packagePhoto
	// photoBytes is the size of the files of photos.
	photoBytes int64
	texts      []TextData
	shapes     []ShapeData
	// thumbnail is the unchecked thumbnail file, or nil if there is none.
	thumbnail []byte
	warnings  []ImportWarning
}

// contentBytes returns the size of the JSON data (see Collage.ContentBytes).
// The stored size can be a little different, because of the new photo ids.
func (c *packageContent) contentBytes() int64 {
	n := len(c.settings) + RowBytes
	for _, p := range c.photos {
		n += len(p.Props) + RowBytes
	}
	for _, t := range c.texts {
		n += len(t.Props) + RowBytes
	}
	for _, sh := range c.shapes {
		n += len(sh.Props) + RowBytes
	}
	return int64(n)
}

func (c *packageContent) warn(key string, params apperr.Params) {
	if params == nil {
		params = apperr.Params{}
	}
	c.warnings = append(c.warnings, ImportWarning{Key: key, Params: params})
}

// readPackage reads and checks the content of pkg (see Import).
func (s *Service) readPackage(ctx context.Context, pkg *packageReader) (*packageContent, error) {
	c := &packageContent{warnings: []ImportWarning{}}

	var manifest packageManifest
	if err := pkg.readJSON(manifestEntry, &manifest); err != nil {
		return nil, err
	}
	if manifest.Format != packageFormat || manifest.FormatVersion < 1 {
		return nil, errPackageInvalid("unknown format %q, version %d", manifest.Format, manifest.FormatVersion)
	}
	if manifest.FormatVersion > packageFormatVersion {
		c.warn("collagePackage.newerVersion", nil)
	}

	var in packageCollageInput
	if err := pkg.readJSON(collageEntry, &in); err != nil {
		return nil, err
	}
	if !in.Settings.IsObject() {
		return nil, errPackageInvalid("settings must be a JSON object")
	}
	c.settings = in.Settings
	var replaced bool
	if c.name, replaced = importedName(in.Name); replaced {
		c.warn("collagePackage.nameReplaced", nil)
	}

	if err := s.readPhotos(ctx, pkg, in.Photos, c); err != nil {
		return nil, err
	}
	c.texts = c.readElements(in.Texts, "collagePackage.textInvalid")
	c.shapes = c.readElements(in.Shapes, "collagePackage.shapeInvalid")

	if pkg.files[thumbnailEntry] != nil {
		data, err := pkg.read(thumbnailEntry, MaxThumbnailBytes)
		switch {
		case err == nil:
			c.thumbnail = data
		case isFatalReadError(err):
			return nil, err
		default:
			c.warn("collagePackage.thumbnailInvalid", nil)
		}
	}
	return c, nil
}

// readPhotos checks the photos of collage.json with their files and adds the
// valid ones to c. The files are read one by one and are not kept.
func (s *Service) readPhotos(ctx context.Context, pkg *packageReader, photos packageList, c *packageContent) error {
	seen := make(map[uint]bool, len(photos))
	for i, raw := range photos {
		if err := ctx.Err(); err != nil {
			return err
		}
		p, size, err := s.readPhoto(pkg, raw, seen)
		if errors.Is(err, errPhotoMissing) {
			c.warn("collagePackage.photoMissing", apperr.Params{"number": i + 1})
			continue
		}
		if isFatalReadError(err) {
			return err
		}
		if err != nil {
			c.warn("collagePackage.photoInvalid", invalidPhotoParams(i+1, err))
			continue
		}
		seen[p.ID] = true
		c.photos = append(c.photos, p)
		c.photoBytes += size
	}
	return nil
}

// errPhotoMissing means that the package does not contain the file of a
// photo.
var errPhotoMissing = errors.New("photo file is not in the package")

// readPhoto checks one photo of collage.json and its file and returns it with
// the size of the file. seen has the photo ids that are used already.
func (s *Service) readPhoto(pkg *packageReader, raw json.RawMessage, seen map[uint]bool) (packagePhoto, int64, error) {
	var p packagePhoto
	if err := json.Unmarshal(raw, &p); err != nil {
		return p, 0, fmt.Errorf("photo entry is not readable: %w", err)
	}
	if pkg.files[p.File] == nil {
		return p, 0, errPhotoMissing
	}
	if p.ID == 0 || seen[p.ID] {
		return p, 0, fmt.Errorf("photo id %d is not valid or is used more than once", p.ID)
	}
	if !p.Props.IsObject() {
		return p, 0, errors.New("props must be a JSON object")
	}
	data, err := pkg.read(p.File, maxPackagePhotoBytes)
	if errors.Is(err, apperr.ErrTooLarge) {
		return p, 0, apperr.Validation("photo.imageTooLarge", apperr.Params{"maxMiB": maxPackagePhotoBytes >> 20},
			"image is larger than %d MiB", maxPackagePhotoBytes>>20)
	}
	if err != nil {
		return p, 0, err
	}
	return p, int64(len(data)), s.photos.CheckPhoto(data, p.MimeType)
}

// invalidPhotoParams returns the params of the warning for the photo number
// (1-based) with the problem err: "detail" (message) and, if err has an error
// key, "reasonKey" and "reasonParams" (only if not empty).
func invalidPhotoParams(number int, err error) apperr.Params {
	params := apperr.Params{"number": number, "detail": err.Error()}
	if d, ok := apperr.DetailOf(err); ok {
		params["reasonKey"] = d.Key
		if len(d.Params) > 0 {
			params["reasonParams"] = d.Params
		}
	}
	return params
}

// readElements returns the valid texts or shapes of list. An element that is
// not valid gives a warning with warningKey. The ids are not checked, because
// each element gets a new one.
func (c *packageContent) readElements(list packageList, warningKey string) []ElementData {
	elements := make([]ElementData, 0, len(list))
	for i, raw := range list {
		var e struct {
			Props jsoncol.JSON `json:"props"`
		}
		if err := json.Unmarshal(raw, &e); err != nil || !e.Props.IsObject() {
			c.warn(warningKey, apperr.Params{"number": i + 1})
			continue
		}
		elements = append(elements, ElementData{Props: e.Props})
	}
	return elements
}

// importedName returns a valid collage name for the name of a package.
// replaced is true if name was empty (fallbackName) or too long (shortened).
func importedName(name string) (valid string, replaced bool) {
	name = strings.TrimSpace(name)
	if name == "" {
		return fallbackName, true
	}
	if utf8.RuneCountInString(name) > MaxNameLength {
		return strings.TrimSpace(string([]rune(name)[:MaxNameLength])), true
	}
	return name, false
}

// packageReader reads the entries of a package file. Entry names are only
// used to find an entry, never as a path on the disk.
type packageReader struct {
	// files are the ZIP entries by name (the first one if a name is used
	// more than once).
	files map[string]*zip.File
	// remaining is the number of bytes that read may still unpack.
	remaining int64
}

// openPackage opens the package file content with size bytes.
func openPackage(content io.ReaderAt, size int64) (*packageReader, error) {
	limited := &limitedReaderAt{r: content, remaining: maxPackageDirectoryBytes}
	zr, err := zip.NewReader(limited, size)
	if isFatalReadError(err) {
		return nil, err
	}
	if err != nil {
		return nil, errPackageInvalid("%v", err)
	}
	if len(zr.File) > maxPackageEntries {
		return nil, errPackageTooLarge()
	}
	limited.unlimited = true

	files := make(map[string]*zip.File, len(zr.File))
	for _, f := range zr.File {
		if files[f.Name] == nil {
			files[f.Name] = f
		}
	}
	return &packageReader{files: files, remaining: maxPackageUnpackedBytes}, nil
}

// readJSON reads the JSON file name into v. A missing or bad file gives
// collagePackage.invalid, a file that is too large collagePackage.tooLarge.
func (r *packageReader) readJSON(name string, v any) error {
	if r.files[name] == nil {
		return errPackageInvalid("%s is missing", name)
	}
	data, err := r.read(name, maxPackageJSONBytes)
	if errors.Is(err, apperr.ErrTooLarge) {
		return errPackageTooLarge()
	}
	if err == nil {
		err = json.Unmarshal(data, v)
	}
	if err == nil || isFatalReadError(err) {
		return err
	}
	return errPackageInvalid("%s: %v", name, err)
}

// read reads the existing entry name and counts its bytes. More than
// maxBytes gives an error that matches apperr.ErrTooLarge; more than the
// remaining bytes of the package gives errPackageTooLarge.
func (r *packageReader) read(name string, maxBytes int64) ([]byte, error) {
	data, err := readEntry(r.files[name], min(maxBytes, r.remaining))
	if errors.Is(err, apperr.ErrTooLarge) {
		if r.remaining <= maxBytes {
			return nil, errPackageTooLarge()
		}
		r.remaining -= maxBytes
		return nil, err
	}
	r.remaining -= int64(len(data))
	return data, err
}

// readEntry reads a ZIP entry of at most maxBytes (else an error that matches
// apperr.ErrTooLarge). The size in the ZIP header is not trusted. With another
// error, the data that was read before is returned too.
func readEntry(f *zip.File, maxBytes int64) ([]byte, error) {
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	data, err := io.ReadAll(io.LimitReader(rc, maxBytes+1))
	if int64(len(data)) > maxBytes {
		return nil, fmt.Errorf("package entry is larger than %d bytes: %w", maxBytes, apperr.ErrTooLarge)
	}
	return data, err
}

// isFatalReadError reports whether err must stop the import and is not a
// problem of one entry: the package is too large, or the temporary file cannot
// be read.
func isFatalReadError(err error) bool {
	if v, ok := apperr.AsValidation(err); ok {
		return v.Key == "collagePackage.tooLarge"
	}
	_, isFileError := errors.AsType[*fs.PathError](err)
	return isFileError
}

// limitedReaderAt gives errPackageTooLarge after remaining bytes, until
// unlimited is set. zip.NewReader reads the complete ZIP directory into
// memory and does not limit the number of entries.
type limitedReaderAt struct {
	r         io.ReaderAt
	remaining int64
	unlimited bool
}

// ReadAt implements io.ReaderAt. It is not safe for concurrent use while the
// limit is active.
func (l *limitedReaderAt) ReadAt(p []byte, off int64) (int, error) {
	if l.unlimited {
		return l.r.ReadAt(p, off)
	}
	if l.remaining < int64(len(p)) {
		return 0, errPackageTooLarge()
	}
	n, err := l.r.ReadAt(p, off)
	l.remaining -= int64(n)
	return n, err
}

package photo

import (
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"sync"

	"collageomat/internal/apperr"
	"collageomat/internal/collage"
	"collageomat/internal/imaging"
	"collageomat/internal/jsoncol"
	"collageomat/internal/quota"
)

const (
	// MaxImportAssets is the maximum number of assets in one import request.
	MaxImportAssets = 500
	// maxAssetIDLength is the maximum length of a source asset ID.
	maxAssetIDLength = 200
	// importWorkers is the number of parallel downloads of an import.
	importWorkers = 4
)

// Store is the persistence the Service needs (implemented by GormStore).
type Store interface {
	// Create inserts p (its file is already stored) and updates the content
	// size of the collage. If q.Limit > 0 and the used storage of the user
	// (with p) is larger than q.Limit, it rolls back and returns a
	// quota.PhotoError (apperr conflict).
	Create(ctx context.Context, p *Photo, q Quota) error
	// CreateAll inserts photos and sets their IDs. The caller runs it in a
	// transaction, then updates the content size of the collage and checks the
	// storage limit.
	CreateAll(ctx context.Context, photos []*Photo) error
	// SizeByCollage returns the sum of the photo sizes of a collage.
	SizeByCollage(ctx context.Context, collageID uint) (int64, error)
	// FindInCollage returns apperr.ErrNotFound if the photo does not exist
	// or belongs to another collage. The Props are not loaded (nil).
	FindInCollage(ctx context.Context, collageID, id uint) (*Photo, error)
	ListByCollage(ctx context.Context, collageID uint) ([]Photo, error)
	ExistingSourceAssetIDs(ctx context.Context, collageID, connectorID uint, assetIDs []string) ([]string, error)
	// StatsByCollages returns the number and the size sum of the photos per
	// collage id; collages without photos are missing in the map.
	StatsByCollages(ctx context.Context, collageIDs []uint) (map[uint]collage.PhotoStats, error)
	// CountAllByCollage returns the number of photos of every collage that
	// has photos (all users).
	CountAllByCollage(ctx context.Context) (map[uint]int, error)
	// UpdatePropsInCollage returns false if the photo does not exist or
	// belongs to another collage. The caller updates the content size of the
	// collage.
	UpdatePropsInCollage(ctx context.Context, collageID, id uint, props jsoncol.JSON) (bool, error)
	// Delete and DeleteByCollage also update the content size of the collage.
	Delete(ctx context.Context, collageID, id uint) error
	DeleteByCollage(ctx context.Context, collageID uint) error
}

// FileStorage stores the photo files (implemented by *filestore.Store). Paths
// are relative to the photo directory.
type FileStorage interface {
	// Save writes r to relPath atomically.
	Save(relPath string, r io.Reader) error
	// Move moves a file or a directory to another path. It replaces an
	// existing file; an existing directory can give an error.
	Move(fromPath, toPath string) error
	// List returns the names of the entries of a directory (empty if it does
	// not exist).
	List(relDir string) ([]string, error)
	Open(relPath string) (io.ReadSeekCloser, error)
	// Size returns the size of the file relPath in bytes; a missing file
	// gives an error that matches fs.ErrNotExist.
	Size(relPath string) (int64, error)
	// Remove and RemoveDir ignore missing files.
	Remove(relPath string) error
	RemoveDir(relDir string) error
}

// Quota is the storage limit check of Store.Create: the owner of
// the collage and the owner's effective limit in bytes (0 = unlimited).
type Quota struct {
	UserID uint
	Limit  int64
}

// Quotas gives the storage limit and usage of a user (implemented by
// *quota.Service).
type Quotas interface {
	// Limit returns the effective storage limit of the user in bytes;
	// 0 = unlimited.
	Limit(ctx context.Context, userID uint) (int64, error)
	// Usage returns the used bytes and the effective limit of the user.
	Usage(ctx context.Context, userID uint) (used, limit int64, err error)
}

// Collages checks that a collage belongs to the user (implemented by
// *collage.Service).
type Collages interface {
	// Get returns apperr.ErrNotFound if the collage does not exist or
	// belongs to another user.
	Get(ctx context.Context, userID, id uint) (*collage.Collage, error)
}

// Sources gives access to the photo source behind a connector (implemented
// per connector type by immich.Service and synology.Service, and for all
// types by SourcesByType).
type Sources interface {
	// Source returns the source of a connector of the user. It returns
	// apperr.ErrNotFound if the connector does not exist or belongs to
	// another user, and an apperr validation error if photos cannot be
	// imported from this connector type.
	Source(ctx context.Context, userID, connectorID uint) (Source, error)
}

// Source downloads images of one connector.
type Source interface {
	// Image returns the image of an asset in the given size. The caller
	// must close SourceImage.Body. Problems of the source are apperr
	// upstream errors.
	Image(ctx context.Context, assetID string, size ImageSize) (SourceImage, error)
}

// SourceImage is an image downloaded from a Source.
type SourceImage struct {
	// Body is the image data. The caller must close it.
	Body io.ReadCloser
	// ContentType is the Content-Type of the image (e.g. "image/jpeg").
	ContentType string
	// Fallback is true if SizeOriginal was requested, but the source could
	// only deliver the preview.
	Fallback bool
}

// ImageSize is the image size of an import from a Source.
type ImageSize string

// Image sizes of an import.
const (
	// SizePreview is the big preview of the source (Immich: about 1440 px,
	// Synology: short side 1280 px).
	SizePreview ImageSize = "preview"
	// SizeOriginal is the original size of the image.
	SizeOriginal ImageSize = "original"
)

// ParseImageSize returns the ImageSize of s. An empty s gives SizePreview;
// an unknown value gives an apperr validation error.
func ParseImageSize(s string) (ImageSize, error) {
	switch ImageSize(s) {
	case "", SizePreview:
		return SizePreview, nil
	case SizeOriginal:
		return SizeOriginal, nil
	}
	return "", apperr.Validation(apperr.KeyInvalidRequest, nil, "size must be %q or %q", SizePreview, SizeOriginal)
}

// ImportResult is the result of an import or upload.
type ImportResult struct {
	// Photos are the newly imported photos, id ascending.
	Photos []Photo
	// Skipped is the number of requested assets that were already in the
	// collage (same connector and asset ID). Always 0 for uploads.
	Skipped int
	// PreviewFallbacks is the number of imported photos that were requested
	// in SizeOriginal, but that the source could only deliver as preview.
	PreviewFallbacks int
}

// Service contains the business rules for photos. Every method takes the id
// of the logged-in user; photos of collages of other users give
// apperr.ErrNotFound.
type Service struct {
	store    Store
	files    FileStorage
	collages Collages
	sources  Sources
	quotas   Quotas
	// decoder limits the uploads that are decoded and processed at the
	// same time (server-wide, shared with other packages).
	decoder *imaging.DecodeLimiter
}

// NewService returns a photo service. quotas gives the storage limit of
// the users; decoder is the server-wide limiter for image decodes.
func NewService(
	store Store, files FileStorage, collages Collages, sources Sources, quotas Quotas, decoder *imaging.DecodeLimiter,
) *Service {
	return &Service{
		store:    store,
		files:    files,
		collages: collages,
		sources:  sources,
		quotas:   quotas,
		decoder:  decoder,
	}
}

// Import copies the images of the given assets of a connector into the
// collage, in the given size (see ParseImageSize). Originals are converted
// to a JPEG without scaling (see processOriginal); previews and preview
// fallbacks are stored as they are (see readPreview). Assets that are
// already in the collage are skipped; duplicate IDs in assetIDs are
// imported once. Up to importWorkers downloads run in parallel.
//
// If an asset fails, no further downloads are started and the error names
// the asset; downloads that are already running are finished. Photos that
// were imported before the error stay in the collage (a repeated request
// skips them).
//
// Storage limit: if the user is already at or over the limit, the import
// is refused before any download (quota.FullError). Each photo is checked
// when it is stored (see Store.Create); the first photo that does
// not fit stops the import like any other error (quota.PhotoError).
func (s *Service) Import(ctx context.Context, userID, collageID, connectorID uint, assetIDs []string, size ImageSize) (ImportResult, error) {
	if _, err := s.collages.Get(ctx, userID, collageID); err != nil {
		return ImportResult{}, err
	}
	used, limit, err := s.quotas.Usage(ctx, userID)
	if err != nil {
		return ImportResult{}, err
	}
	if quota.Full(used, limit) {
		return ImportResult{}, quota.FullError(used, limit)
	}
	q := Quota{UserID: userID, Limit: limit}
	if connectorID == 0 {
		return ImportResult{}, apperr.Validation(apperr.KeyInvalidRequest, nil, "connectorId is required")
	}
	if size != SizePreview && size != SizeOriginal {
		return ImportResult{}, apperr.Validation(apperr.KeyInvalidRequest, nil, "size must be %q or %q", SizePreview, SizeOriginal)
	}
	ids, err := normalizeAssetIDs(assetIDs)
	if err != nil {
		return ImportResult{}, err
	}
	src, err := s.sources.Source(ctx, userID, connectorID)
	if err != nil {
		return ImportResult{}, err
	}
	existing, err := s.store.ExistingSourceAssetIDs(ctx, collageID, connectorID, ids)
	if err != nil {
		return ImportResult{}, err
	}
	skip := make(map[string]bool, len(existing))
	for _, id := range existing {
		skip[id] = true
	}
	todo := slices.DeleteFunc(ids, func(id string) bool { return skip[id] })

	photos, fallbacks, err := s.importAll(ctx, src, q, collageID, connectorID, todo, size)
	slices.SortFunc(photos, func(a, b Photo) int { return cmp.Compare(a.ID, b.ID) })
	return ImportResult{Photos: photos, Skipped: len(existing), PreviewFallbacks: fallbacks}, err
}

// importAll imports the assets with importWorkers parallel workers, each
// photo checked against q. It returns the imported photos, the number of
// preview fallbacks among them and the first error.
func (s *Service) importAll(ctx context.Context, src Source, q Quota, collageID, connectorID uint, assetIDs []string, size ImageSize) ([]Photo, int, error) {
	var (
		mu        sync.Mutex
		photos    = make([]Photo, 0, len(assetIDs))
		fallbacks int
		firstErr  error
		wg        sync.WaitGroup
	)
	failed := make(chan struct{}) // closed on the first error
	fail := func(err error) {
		mu.Lock()
		defer mu.Unlock()
		if firstErr == nil {
			firstErr = err
			close(failed)
		}
	}

	jobs := make(chan string)
	for range min(importWorkers, len(assetIDs)) {
		wg.Go(func() {
			for assetID := range jobs {
				if isClosed(failed) {
					continue
				}
				p, fallback, err := s.importOne(ctx, src, q, collageID, connectorID, assetID, size)
				if err != nil {
					fail(assetError(assetID, err))
					continue
				}
				mu.Lock()
				photos = append(photos, p)
				if fallback {
					fallbacks++
				}
				mu.Unlock()
			}
		})
	}
feed:
	for _, assetID := range assetIDs {
		select {
		case jobs <- assetID:
		case <-failed:
			break feed
		}
	}
	close(jobs)
	wg.Wait()
	return photos, fallbacks, firstErr
}

// importOne downloads and checks the image of one asset in the given size,
// then creates the photo row and file together (checked against q).
// fallback is true if the source delivered the preview instead of the
// original.
func (s *Service) importOne(ctx context.Context, src Source, q Quota, collageID, connectorID uint, assetID string, size ImageSize) (p Photo, fallback bool, err error) {
	img, fallback, err := s.download(ctx, src, assetID, size)
	if err != nil {
		return Photo{}, false, err
	}
	p, err = s.createPhoto(ctx, q, collageID, &connectorID, assetID, img)
	return p, fallback, err
}

// createPhoto stores the file and then creates the photo row, checked
// against the storage limit q (see Store.Create). connectorID is nil for
// uploads. If a step fails, neither the row nor the file is left.
func (s *Service) createPhoto(ctx context.Context, q Quota, collageID uint, connectorID *uint, sourceAssetID string, img preview) (Photo, error) {
	p := Photo{
		CollageID:     collageID,
		ConnectorID:   connectorID,
		SourceAssetID: sourceAssetID,
		FileName:      newFileName(collageID, img.Ext),
		SizeBytes:     int64(len(img.Data)),
		MimeType:      img.MimeType,
		WidthPx:       img.Width,
		HeightPx:      img.Height,
		Props:         jsoncol.JSON("{}"),
	}
	if err := s.files.Save(p.FileName, bytes.NewReader(img.Data)); err != nil {
		return Photo{}, err
	}
	if err := s.store.Create(ctx, &p, q); err != nil {
		s.removeFile(p.FileName)
		return Photo{}, err
	}
	return p, nil
}

// Upload stores an image file uploaded by the user in the collage. The
// Content-Type must be image/jpeg, image/png or image/webp. The image is
// converted to a JPEG (see processUpload). Duplicates are allowed: each
// upload creates a new photo, also if the collage has the same file already.
//
// A body larger than MaxUploadBytes gives an error that matches
// apperr.ErrTooLarge; bad image data gives an apperr validation error. A
// photo that does not fit into the user's storage limit gives a
// quota.PhotoError (apperr conflict).
func (s *Service) Upload(ctx context.Context, userID, collageID uint, contentType string, body io.Reader) (ImportResult, error) {
	if _, err := s.collages.Get(ctx, userID, collageID); err != nil {
		return ImportResult{}, err
	}
	limit, err := s.quotas.Limit(ctx, userID)
	if err != nil {
		return ImportResult{}, err
	}
	format, err := imaging.Format(contentType)
	if err != nil {
		return ImportResult{}, err
	}
	data, err := imaging.ReadUpload(body, MaxUploadBytes)
	if err != nil {
		return ImportResult{}, err
	}
	img, err := s.processUpload(ctx, data, format)
	if err != nil {
		return ImportResult{}, err
	}
	p, err := s.createPhoto(ctx, Quota{UserID: userID, Limit: limit}, collageID, nil, uploadAssetID(data), img)
	if err != nil {
		return ImportResult{}, fmt.Errorf("store upload in collage %d: %w", collageID, err)
	}
	return ImportResult{Photos: []Photo{p}}, nil
}

// uploadAssetID returns the source asset ID of an uploaded file:
// "sha256:<hex of the SHA-256 of the original bytes>".
func uploadAssetID(data []byte) string {
	sum := sha256.Sum256(data)
	return "sha256:" + hex.EncodeToString(sum[:])
}

// download fetches the image of an asset in the given size. An original is
// converted with processOriginal; a preview or a preview fallback is
// checked with readPreview. fallback is true if the source delivered the
// preview instead of the original.
func (s *Service) download(ctx context.Context, src Source, assetID string, size ImageSize) (img preview, fallback bool, err error) {
	res, err := src.Image(ctx, assetID, size)
	if err != nil {
		return preview{}, false, err
	}
	defer res.Body.Close()
	if size == SizeOriginal && !res.Fallback {
		img, err = s.processOriginal(ctx, res.Body, res.ContentType)
		return img, false, err
	}
	img, err = readPreview(res.Body, res.ContentType)
	return img, res.Fallback, err
}

// assetError adds the asset ID to an import error. Upstream errors keep
// their kind, so the client sees the asset ID and the reason: key
// "photo.importAssetFailed", params "assetId", "detail" (message of the
// reason), "reasonKey" and "reasonParams" (key and params of the reason,
// "reasonParams" only if not empty).
func assetError(assetID string, err error) error {
	if u, ok := apperr.AsUpstream(err); ok {
		params := apperr.Params{"assetId": assetID, "detail": u.Message, "reasonKey": u.Key}
		if len(u.Params) > 0 {
			params["reasonParams"] = u.Params
		}
		return apperr.Upstream("photo.importAssetFailed", params, "import of asset %q failed: %w", assetID, err)
	}
	return fmt.Errorf("import asset %q: %w", assetID, err)
}

// Copy copies a photo of a collage of the user into the same collage (see
// copyPhoto) and returns the copy. The copy keeps the source asset ID, but has
// no connector (the unique index allows an asset only once per connector) and
// empty props.
//
// A copy that does not fit into the user's storage limit gives a
// quota.PhotoError (apperr conflict).
func (s *Service) Copy(ctx context.Context, userID, collageID, photoID uint) (*Photo, error) {
	src, err := s.find(ctx, userID, collageID, photoID)
	if err != nil {
		return nil, err
	}
	limit, err := s.quotas.Limit(ctx, userID)
	if err != nil {
		return nil, err
	}
	p, err := copyPhoto(s.files, src, collageID, nil, jsoncol.JSON("{}"), func(p *Photo) error {
		return s.store.Create(ctx, p, Quota{UserID: userID, Limit: limit})
	})
	if err != nil {
		return nil, fmt.Errorf("copy photo %d in collage %d: %w", photoID, collageID, err)
	}
	return p, nil
}

// Delete deletes a photo of a collage of the user (row, file and thumb).
func (s *Service) Delete(ctx context.Context, userID, collageID, photoID uint) error {
	p, err := s.find(ctx, userID, collageID, photoID)
	if err != nil {
		return err
	}
	if err := s.store.Delete(ctx, collageID, p.ID); err != nil {
		return err
	}
	// The row is gone, so a retry would give 404; a left-over file is
	// harmless and only logged.
	s.removeFile(p.FileName)
	s.removeFile(thumbName(p.FileName))
	return nil
}

// OpenFile returns a photo of a collage of the user and its opened file.
// The caller must close the file.
func (s *Service) OpenFile(ctx context.Context, userID, collageID, photoID uint) (*Photo, io.ReadSeekCloser, error) {
	p, err := s.find(ctx, userID, collageID, photoID)
	if err != nil {
		return nil, nil, err
	}
	f, err := s.files.Open(p.FileName)
	if err != nil {
		return nil, nil, fmt.Errorf("open file of photo %d: %w", p.ID, err)
	}
	return p, f, nil
}

// find returns a photo after checking that the collage belongs to the user.
func (s *Service) find(ctx context.Context, userID, collageID, photoID uint) (*Photo, error) {
	if _, err := s.collages.Get(ctx, userID, collageID); err != nil {
		return nil, err
	}
	return s.store.FindInCollage(ctx, collageID, photoID)
}

// removeFile deletes a photo file and logs a failure.
func (s *Service) removeFile(relPath string) {
	if err := s.files.Remove(relPath); err != nil {
		slog.Warn("remove photo file", "file", relPath, "err", err)
	}
}

// normalizeAssetIDs trims the IDs, removes duplicates (first one wins) and
// checks count and length.
func normalizeAssetIDs(assetIDs []string) ([]string, error) {
	ids := make([]string, 0, len(assetIDs))
	seen := make(map[string]bool, len(assetIDs))
	for _, id := range assetIDs {
		id = strings.TrimSpace(id)
		if id == "" {
			return nil, apperr.Validation(apperr.KeyInvalidRequest, nil, "assetIds must not contain empty values")
		}
		if len(id) > maxAssetIDLength {
			return nil, apperr.Validation(apperr.KeyInvalidRequest, nil, "asset ID is longer than %d characters", maxAssetIDLength)
		}
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil, apperr.Validation(apperr.KeyInvalidRequest, nil, "assetIds must contain at least one asset ID")
	}
	if len(ids) > MaxImportAssets {
		return nil, apperr.Validation("photo.tooManyAssets", apperr.Params{"max": MaxImportAssets},
			"at most %d assets can be imported at once", MaxImportAssets)
	}
	return ids, nil
}

// newFileName returns a new unique path of a photo file relative to the
// photo directory: "<collageId>/<random><ext>". The name does not contain the
// photo id, because SQLite gives the id of a rolled-back insert to the next
// photo: the cleanup of a failed photo could then delete the file of another
// one.
func newFileName(collageID uint, ext string) string {
	return collageDir(collageID) + "/" + rand.Text() + ext
}

// collageDir returns the directory of a collage's photo files relative to
// the photo directory.
func collageDir(collageID uint) string {
	return strconv.FormatUint(uint64(collageID), 10)
}

// isClosed reports whether ch is closed.
func isClosed(ch <-chan struct{}) bool {
	select {
	case <-ch:
		return true
	default:
		return false
	}
}

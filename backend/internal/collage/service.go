package collage

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"collageomat/internal/apperr"
	"collageomat/internal/imaging"
	"collageomat/internal/jsoncol"
	"collageomat/internal/quota"
)

const (
	// MaxThumbnailBytes is the maximum size of an uploaded thumbnail.
	MaxThumbnailBytes = 1 << 20
	// thumbnailMaxEdge is the maximum long edge of a stored thumbnail in
	// pixels.
	thumbnailMaxEdge = 512
	// thumbnailJPEGQuality is the JPEG quality of a stored thumbnail.
	thumbnailJPEGQuality = 80
)

// MaxNameLength is the maximum length of a collage name in characters.
const MaxNameLength = 200

// MaxElementIDLength is the maximum length of a text or shape id in bytes
// (the frontend sends UUIDs).
const MaxElementIDLength = 64

// Store is the persistence the service needs (implemented by GormStore).
type Store interface {
	// ListByUser returns the collages without their Settings (nil).
	ListByUser(ctx context.Context, userID uint) ([]Collage, error)
	// OwnerByCollage returns the user id of every collage (collage id ->
	// user id).
	OwnerByCollage(ctx context.Context) (map[uint]uint, error)
	// FindForUser returns apperr.ErrNotFound if the collage does not exist
	// or belongs to another user. The Settings, which can be large, are not
	// loaded (nil).
	FindForUser(ctx context.Context, userID, id uint) (*Collage, error)
	// FindWithSettingsForUser is FindForUser with the Settings.
	FindWithSettingsForUser(ctx context.Context, userID, id uint) (*Collage, error)
	// UpdateContentBytes sets Collage.ContentBytes from the stored data. Each
	// transaction that changes the settings or the props of a text, a shape or
	// a photo calls it at the end.
	UpdateContentBytes(ctx context.Context, collageID uint) error
	Create(ctx context.Context, c *Collage) error
	UpdateName(ctx context.Context, c *Collage, name string) error
	// UpdateSettingsForUser sets the settings and UpdatedAt. It returns
	// apperr.ErrNotFound if the collage does not exist or belongs to another
	// user.
	UpdateSettingsForUser(ctx context.Context, userID, id uint, settings jsoncol.JSON) error
	// SetThumbnailUpdatedAt sets the thumbnail version (nil = no thumbnail)
	// without changing UpdatedAt.
	SetThumbnailUpdatedAt(ctx context.Context, id uint, t *time.Time) error
	Delete(ctx context.Context, id uint) error
	// ListTexts returns the texts of a collage, never nil.
	ListTexts(ctx context.Context, collageID uint) ([]CollageText, error)
	// TextIDsInOtherCollages returns those of ids that belong to another
	// collage than collageID.
	TextIDsInOtherCollages(ctx context.Context, collageID uint, ids []string) ([]string, error)
	// ReplaceTexts makes texts the complete text list of the collage
	// (create, replace props, delete the texts that are not listed).
	ReplaceTexts(ctx context.Context, collageID uint, texts []CollageText) error
	// ListShapes returns the shapes of a collage, never nil.
	ListShapes(ctx context.Context, collageID uint) ([]CollageShape, error)
	// ShapeIDsInOtherCollages returns those of ids that belong to another
	// collage than collageID.
	ShapeIDsInOtherCollages(ctx context.Context, collageID uint, ids []string) ([]string, error)
	// ReplaceShapes makes shapes the complete shape list of the collage
	// (create, replace props, delete the shapes that are not listed).
	ReplaceShapes(ctx context.Context, collageID uint, shapes []CollageShape) error
}

// Photos is the part of the photo domain that the collage service needs.
// The photo package implements it (photo.CollagePhotos); the collage package
// does not import the photo package (dependency inversion).
type Photos interface {
	// StatsByCollages returns the number and the size of the photos per
	// collage id. Collages without photos may be missing in the map (zero
	// value).
	StatsByCollages(ctx context.Context, collageIDs []uint) (map[uint]PhotoStats, error)
	// SizeByCollage returns the sum of the photo sizes of a collage in
	// bytes.
	SizeByCollage(ctx context.Context, collageID uint) (int64, error)
	// CountAllByCollage returns the number of photos per collage id of all
	// collages (all users). Collages without photos may be missing.
	CountAllByCollage(ctx context.Context) (map[uint]int, error)
	// ListForCollage returns the photos of a collage in import order (id
	// ascending), never nil.
	ListForCollage(ctx context.Context, collageID uint) ([]PhotoView, error)
	// DeleteAllForCollage deletes all photos of a collage (rows and files).
	// It is called before the collage row is deleted and must be idempotent,
	// so that a failed collage delete can be retried.
	DeleteAllForCollage(ctx context.Context, collageID uint) error
	// UpdateProps sets the props of the listed photos of a collage. It
	// returns an apperr validation error ("unknown photo id N") if a listed
	// photo is not in the collage.
	UpdateProps(ctx context.Context, collageID uint, updates []PhotoPropsUpdate) error
	// CopyAllForCollage copies all photos of srcCollageID (rows with their
	// props, and their files) into dstCollageID. Photos whose source file
	// does not exist are skipped. The caller runs it in a transaction, then
	// updates the ContentBytes and checks the storage limit. Every error stops
	// the copy. The result is also valid with an error: if the copy (or the
	// transaction around it) fails, the caller removes the written files with
	// RemoveFiles.
	CopyAllForCollage(ctx context.Context, srcCollageID, dstCollageID uint) (PhotoCopies, error)
	// RemoveFiles removes photo files (PhotoCopies.Files), but no rows. A
	// missing file is not an error.
	RemoveFiles(files []string) error
	// FilesByCollage returns the names of the photo files of a collage
	// (photo id -> file name, see OpenFile). A file may be missing.
	FilesByCollage(ctx context.Context, collageID uint) (map[uint]string, error)
	// OpenFile opens a photo file. A missing file gives an error that matches
	// fs.ErrNotExist. The caller must close it.
	OpenFile(name string) (io.ReadSeekCloser, error)
	// CheckPhoto checks that data is an image of the type mimeType that can
	// be stored unchanged (JPEG or WebP). If not, it returns an apperr
	// validation error.
	CheckPhoto(data []byte, mimeType string) error
	// StagePhotos starts an empty set of new photos for one collage. The
	// caller must call Close.
	StagePhotos() StagedPhotos
}

// StagedPhotos is a set of new photos without connector for a new collage.
// The slow part (write the files) is done by Add before the transaction that
// makes the collage, so that this transaction is short.
type StagedPhotos interface {
	// Add checks p (see Photos.CheckPhoto) and writes its file to a staging
	// place on the disk.
	Add(p NewPhoto) error
	// Store makes the photos in the collage: it creates all rows and moves the
	// files to their final place. It returns the photo ids in the order of
	// Add. The caller runs it in a transaction, then updates the ContentBytes
	// and checks the storage limit.
	Store(ctx context.Context, collageID uint) (ids []uint, err error)
	// Close removes the staging place. committed tells if the transaction of
	// Store was committed; if not, the moved files are removed too.
	Close(committed bool) error
}

// NewPhoto is a photo for StagedPhotos.Add.
type NewPhoto struct {
	// Data is the content of the image file.
	Data     []byte
	MimeType string
	Props    jsoncol.JSON
}

// PhotoCopies is the result of Photos.CopyAllForCollage.
type PhotoCopies struct {
	// IDs maps the old photo ids to the new ones.
	IDs map[uint]uint
	// Skipped is the number of photos that were not copied because their
	// source file does not exist.
	Skipped int
	// Files are the names of the written files.
	Files []string
}

// Quotas gives the storage usage and limit of a user (implemented by
// *quota.Service).
type Quotas interface {
	// Usage returns the used bytes (photo files and Collage.ContentBytes) and
	// the effective storage limit of the user in bytes (0 = unlimited). It
	// joins the transaction of ctx.
	Usage(ctx context.Context, userID uint) (used, limit int64, err error)
}

// ThumbnailFiles is the file storage of the collage thumbnails (implemented
// by *filestore.Store). A thumbnail is one JPEG file per collage, see
// thumbName.
type ThumbnailFiles interface {
	// Save writes the file name atomically (replaces an existing one).
	Save(name string, r io.Reader) error
	// Open opens the file name. A missing file gives an error that matches
	// fs.ErrNotExist. The caller must close it.
	Open(name string) (io.ReadSeekCloser, error)
	// Remove removes the file name. A missing file is not an error.
	Remove(name string) error
}

// thumbName returns the file name of the thumbnail of a collage.
func thumbName(collageID uint) string {
	return strconv.FormatUint(uint64(collageID), 10) + ".jpg"
}

// Transactor runs fn in one database transaction: all store and Photos
// calls with the context passed to fn are part of it (implemented by
// db.Transactor). If fn returns an error, nothing is changed.
type Transactor interface {
	InTx(ctx context.Context, fn func(ctx context.Context) error) error
}

// PhotoPropsUpdate is the new props document of one photo (layout save).
type PhotoPropsUpdate struct {
	ID    uint         `json:"id"`
	Props jsoncol.JSON `json:"props"`
}

// PhotoView is a photo of a collage as the API shows it (collage detail and
// import result). The image URL is derived by the client:
// /api/collages/{collageId}/photos/{id}/file.
type PhotoView struct {
	ID uint `json:"id"`
	// ConnectorID is nil if the connector was deleted after the import.
	ConnectorID   *uint        `json:"connectorId"`
	SourceAssetID string       `json:"sourceAssetId"`
	WidthPx       int          `json:"widthPx"`
	HeightPx      int          `json:"heightPx"`
	MimeType      string       `json:"mimeType"`
	Props         jsoncol.JSON `json:"props"`
}

// ElementData is one canvas element with a props document (text or shape)
// as the API shows it (collage detail) and saves it (layout save).
type ElementData struct {
	ID    string       `json:"id"`
	Props jsoncol.JSON `json:"props"`
}

// TextData is one text of a collage.
type TextData = ElementData

// ShapeData is one shape of a collage.
type ShapeData = ElementData

// Layout is the editor state that a layout save replaces: the settings, the
// props of the listed photos and the complete text and shape lists. Photos
// and Texts must not be nil (empty lists are allowed). A nil Shapes keeps
// the stored shapes (a client that does not know shapes); an empty list
// deletes them.
type Layout struct {
	Settings jsoncol.JSON
	Photos   []PhotoPropsUpdate
	Texts    []TextData
	Shapes   []ShapeData
}

// PhotoStats is the number of photos of a collage and the sum of their
// sizes in bytes.
type PhotoStats struct {
	Count     int
	SizeBytes int64
}

// Summary is a collage with the number of its photos and its stored size:
// photo files and ContentBytes (list entry). The Settings can be missing.
type Summary struct {
	Collage
	PhotoCount int
	SizeBytes  int64
}

// Detail is a collage with its photos, texts and shapes (editor view).
type Detail struct {
	Collage
	Photos []PhotoView
	Texts  []TextData
	Shapes []ShapeData
}

// Service contains the business rules for collages. Every method takes the
// id of the logged-in user; collages of other users give apperr.ErrNotFound.
type Service struct {
	store  Store
	photos Photos
	quotas Quotas
	tx     Transactor
	thumbs ThumbnailFiles
	// decoder limits the concurrent image decodes of the server.
	decoder *imaging.DecodeLimiter
}

// NewService returns a collage service. quotas gives the storage limit for
// Create, Duplicate and Import; thumbs stores the thumbnail files (they do not count
// to the storage limit); decoder is the server-wide image decode limiter.
func NewService(
	store Store, photos Photos, quotas Quotas, tx Transactor, thumbs ThumbnailFiles,
	decoder *imaging.DecodeLimiter,
) *Service {
	return &Service{store: store, photos: photos, quotas: quotas, tx: tx, thumbs: thumbs, decoder: decoder}
}

// List returns the collages of the user with photo counts and sizes, most
// recently updated first.
func (s *Service) List(ctx context.Context, userID uint) ([]Summary, error) {
	collages, err := s.store.ListByUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	ids := make([]uint, len(collages))
	for i, c := range collages {
		ids[i] = c.ID
	}
	stats, err := s.photos.StatsByCollages(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("count photos of collages: %w", err)
	}
	summaries := make([]Summary, len(collages))
	for i, c := range collages {
		summaries[i] = summary(c, stats[c.ID])
	}
	return summaries, nil
}

// CountsByUser returns the number of collages and of photos per user id of
// all users (implements admin.Usage). Users without collages are missing in
// both maps (count 0). It runs two grouped queries, independent of the
// number of users.
func (s *Service) CountsByUser(ctx context.Context) (collages, photos map[uint]int, err error) {
	owners, err := s.store.OwnerByCollage(ctx)
	if err != nil {
		return nil, nil, err
	}
	perCollage, err := s.photos.CountAllByCollage(ctx)
	if err != nil {
		return nil, nil, fmt.Errorf("count photos of all collages: %w", err)
	}
	collages = make(map[uint]int)
	photos = make(map[uint]int)
	for collageID, userID := range owners {
		collages[userID]++
		photos[userID] += perCollage[collageID]
	}
	return collages, photos, nil
}

// Create validates name and settings and creates a new collage without
// photos. If the settings do not fit into the storage limit of the user, it
// returns a quota.FullError (apperr conflict).
func (s *Service) Create(ctx context.Context, userID uint, name string, settings jsoncol.JSON) (*Summary, error) {
	name, err := validName(name)
	if err != nil {
		return nil, err
	}
	if !settings.IsObject() {
		return nil, apperr.Validation(apperr.KeyInvalidRequest, nil, "settings must be a JSON object")
	}
	c := Collage{UserID: userID, Name: name, Settings: settings}
	err = s.tx.InTx(ctx, func(ctx context.Context) error {
		if err := s.store.Create(ctx, &c); err != nil {
			return err
		}
		used, limit, err := s.quotas.Usage(ctx, userID)
		if err != nil {
			return err
		}
		if quota.Exceeds(used, 0, limit) {
			return quota.FullError(used-c.ContentBytes, limit)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	sum := summary(c, PhotoStats{})
	return &sum, nil
}

// checkCopyLimit checks the storage limit of the user after the new collage
// sum is stored completely, in the same transaction. The check comes after
// the inserts on purpose: they take the SQLite write lock, so parallel
// requests cannot both pass it (see also photo.GormStore.Create). If the
// collage does not fit, it returns a quota.CopyError (apperr conflict).
func (s *Service) checkCopyLimit(ctx context.Context, sum *Summary) error {
	used, limit, err := s.quotas.Usage(ctx, sum.UserID)
	if err != nil {
		return err
	}
	if quota.Exceeds(used, 0, limit) {
		return quota.CopyError(used-sum.SizeBytes, limit, sum.SizeBytes)
	}
	return nil
}

// Get returns one collage of the user, without Settings and photos. Other
// domains use it to check that a collage belongs to the user.
func (s *Service) Get(ctx context.Context, userID, id uint) (*Collage, error) {
	return s.store.FindForUser(ctx, userID, id)
}

// Detail returns one collage of the user with its photos, texts and shapes.
func (s *Service) Detail(ctx context.Context, userID, id uint) (*Detail, error) {
	c, err := s.store.FindWithSettingsForUser(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	photos, err := s.photos.ListForCollage(ctx, c.ID)
	if err != nil {
		return nil, fmt.Errorf("list photos of collage %d: %w", c.ID, err)
	}
	texts, err := s.store.ListTexts(ctx, c.ID)
	if err != nil {
		return nil, err
	}
	shapes, err := s.store.ListShapes(ctx, c.ID)
	if err != nil {
		return nil, err
	}
	return &Detail{Collage: *c, Photos: photos, Texts: textData(texts), Shapes: shapeData(shapes)}, nil
}

// Rename validates name and sets it as the new name of the collage.
func (s *Service) Rename(ctx context.Context, userID, id uint, name string) (*Summary, error) {
	name, err := validName(name)
	if err != nil {
		return nil, err
	}
	c, err := s.store.FindForUser(ctx, userID, id)
	if err != nil {
		return nil, err
	}
	if err := s.store.UpdateName(ctx, c, name); err != nil {
		return nil, err
	}
	stats, err := s.photos.StatsByCollages(ctx, []uint{c.ID})
	if err != nil {
		return nil, fmt.Errorf("count photos of collage %d: %w", c.ID, err)
	}
	sum := summary(*c, stats[c.ID])
	return &sum, nil
}

// summary returns the list entry of collage c with the photo stats st.
func summary(c Collage, st PhotoStats) Summary {
	return Summary{Collage: c, PhotoCount: st.Count, SizeBytes: st.SizeBytes + c.ContentBytes}
}

// Delete deletes the collage with all its photos, texts and shapes (texts
// and shapes by the foreign key ON DELETE CASCADE).
func (s *Service) Delete(ctx context.Context, userID, id uint) error {
	c, err := s.store.FindForUser(ctx, userID, id)
	if err != nil {
		return err
	}
	if err := s.photos.DeleteAllForCollage(ctx, c.ID); err != nil {
		return fmt.Errorf("delete photos of collage %d: %w", c.ID, err)
	}
	if err := s.store.Delete(ctx, c.ID); err != nil {
		return err
	}
	// The collage is gone; a leftover thumbnail file is only logged.
	if err := s.thumbs.Remove(thumbName(c.ID)); err != nil {
		slog.Error("delete collage: remove thumbnail", "collage", c.ID, "err", err)
	}
	return nil
}

// SetThumbnail sets or replaces the thumbnail of the collage. body is an
// image of the given Content-Type (image/jpeg, image/png or image/webp) of
// at most MaxThumbnailBytes. It is scaled down to at most 512 pixels and
// stored as JPEG. The collage's UpdatedAt does not change.
//
// A body larger than MaxThumbnailBytes gives an error that matches
// apperr.ErrTooLarge; a wrong Content-Type or bad image data gives an
// apperr validation error.
func (s *Service) SetThumbnail(ctx context.Context, userID, id uint, contentType string, body io.Reader) error {
	c, err := s.store.FindForUser(ctx, userID, id)
	if err != nil {
		return err
	}
	format, err := imaging.Format(contentType)
	if err != nil {
		return err
	}
	data, err := imaging.ReadUpload(body, MaxThumbnailBytes)
	if err != nil {
		return err
	}
	img, err := s.decoder.Process(ctx, data, format, imaging.Options{
		MaxEdge: thumbnailMaxEdge,
		Quality: thumbnailJPEGQuality,
	})
	if err != nil {
		return err
	}
	if err := s.thumbs.Save(thumbName(c.ID), bytes.NewReader(img.Data)); err != nil {
		return fmt.Errorf("save thumbnail of collage %d: %w", c.ID, err)
	}
	now := time.Now()
	return s.store.SetThumbnailUpdatedAt(ctx, c.ID, &now)
}

// OpenThumbnail opens the thumbnail file of the collage and returns it with
// its version time. A collage without thumbnail (or with a missing file)
// gives apperr.ErrNotFound. The caller must close the file.
func (s *Service) OpenThumbnail(ctx context.Context, userID, id uint) (io.ReadSeekCloser, time.Time, error) {
	c, err := s.store.FindForUser(ctx, userID, id)
	if err != nil {
		return nil, time.Time{}, err
	}
	if c.ThumbnailUpdatedAt == nil {
		return nil, time.Time{}, apperr.ErrNotFound
	}
	f, err := s.thumbs.Open(thumbName(c.ID))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, time.Time{}, apperr.ErrNotFound
	}
	if err != nil {
		return nil, time.Time{}, fmt.Errorf("open thumbnail of collage %d: %w", c.ID, err)
	}
	return f, *c.ThumbnailUpdatedAt, nil
}

// SaveLayout saves the layout in one transaction; the collage's UpdatedAt
// changes. It replaces the settings and the props of the listed photos
// (photos that are not listed keep their props) and makes layout.Texts the
// complete text list of the collage (new texts are created, listed texts get
// the new props, texts that are not listed are deleted). layout.Shapes does
// the same for the shapes; if it is nil, the stored shapes stay unchanged.
//
// It is never refused because of the storage limit, so that no work is lost.
//
// Settings and each props must be JSON objects ({} is an unplaced photo); a
// photo id may be listed only once and must belong to the collage. A text or
// shape id must be 1–MaxElementIDLength bytes, may be listed only once (per
// list) and must not belong to another collage.
func (s *Service) SaveLayout(ctx context.Context, userID, id uint, layout Layout) error {
	if err := validLayout(layout); err != nil {
		return err
	}
	return s.tx.InTx(ctx, func(ctx context.Context) error {
		// The write comes first: it checks ownership and makes this a write
		// transaction from the start (no read-to-write lock upgrade in
		// SQLite).
		if err := s.store.UpdateSettingsForUser(ctx, userID, id, layout.Settings); err != nil {
			return err
		}
		if err := s.photos.UpdateProps(ctx, id, layout.Photos); err != nil {
			return fmt.Errorf("update photo props of collage %d: %w", id, err)
		}
		if err := s.replaceTexts(ctx, id, layout.Texts); err != nil {
			return err
		}
		if layout.Shapes != nil {
			if err := s.replaceShapes(ctx, id, layout.Shapes); err != nil {
				return err
			}
		}
		return s.store.UpdateContentBytes(ctx, id)
	})
}

// replaceTexts makes texts the text list of the collage. A text id of
// another collage gives a validation error.
func (s *Service) replaceTexts(ctx context.Context, collageID uint, texts []TextData) error {
	if err := checkOwnElements(ctx, "text", collageID, texts, s.store.TextIDsInOtherCollages); err != nil {
		return err
	}
	return s.store.ReplaceTexts(ctx, collageID, textRows(collageID, texts))
}

// replaceShapes makes shapes the shape list of the collage. A shape id of
// another collage gives a validation error.
func (s *Service) replaceShapes(ctx context.Context, collageID uint, shapes []ShapeData) error {
	if err := checkOwnElements(ctx, "shape", collageID, shapes, s.store.ShapeIDsInOtherCollages); err != nil {
		return err
	}
	return s.store.ReplaceShapes(ctx, collageID, shapeRows(collageID, shapes))
}

// checkOwnElements gives a validation error if an id of elements belongs to
// another collage (inOtherCollages). kind names the element in the error.
func checkOwnElements(
	ctx context.Context, kind string, collageID uint, elements []ElementData,
	inOtherCollages func(ctx context.Context, collageID uint, ids []string) ([]string, error),
) error {
	ids := make([]string, len(elements))
	for i, e := range elements {
		ids[i] = e.ID
	}
	foreign, err := inOtherCollages(ctx, collageID, ids)
	if err != nil {
		return err
	}
	if len(foreign) > 0 {
		return apperr.Validation(apperr.KeyInvalidRequest, nil, "%s id %q belongs to another collage", kind, foreign[0])
	}
	return nil
}

// validLayout checks the input of SaveLayout that does not need the
// database.
func validLayout(layout Layout) error {
	if !layout.Settings.IsObject() {
		return apperr.Validation(apperr.KeyInvalidRequest, nil, "settings must be a JSON object")
	}
	if err := validPhotoUpdates(layout.Photos); err != nil {
		return err
	}
	if layout.Texts == nil {
		return apperr.Validation(apperr.KeyInvalidRequest, nil, "texts must be a list")
	}
	if err := validElements("text", layout.Texts); err != nil {
		return err
	}
	// Shapes are optional (nil = unchanged).
	return validElements("shape", layout.Shapes)
}

// validPhotoUpdates checks the photo list of a layout save.
func validPhotoUpdates(photos []PhotoPropsUpdate) error {
	if photos == nil {
		return apperr.Validation(apperr.KeyInvalidRequest, nil, "photos must be a list")
	}
	seen := make(map[uint]bool, len(photos))
	for _, p := range photos {
		if seen[p.ID] {
			return apperr.Validation(apperr.KeyInvalidRequest, nil, "duplicate photo id %d", p.ID)
		}
		seen[p.ID] = true
		if !p.Props.IsObject() {
			return apperr.Validation(apperr.KeyInvalidRequest, nil, "props of photo %d must be a JSON object", p.ID)
		}
	}
	return nil
}

// validElements checks the text or shape list of a layout save. kind names
// the element in the errors.
func validElements(kind string, elements []ElementData) error {
	seen := make(map[string]bool, len(elements))
	for _, e := range elements {
		if e.ID == "" {
			return apperr.Validation(apperr.KeyInvalidRequest, nil, "%s id is required", kind)
		}
		if len(e.ID) > MaxElementIDLength {
			return apperr.Validation(apperr.KeyInvalidRequest, nil, "%s id must be at most %d characters", kind, MaxElementIDLength)
		}
		if seen[e.ID] {
			return apperr.Validation(apperr.KeyInvalidRequest, nil, "duplicate %s id %q", kind, e.ID)
		}
		seen[e.ID] = true
		if !e.Props.IsObject() {
			return apperr.Validation(apperr.KeyInvalidRequest, nil, "props of %s %q must be a JSON object", kind, e.ID)
		}
	}
	return nil
}

// textData returns the API views of texts, never nil.
func textData(texts []CollageText) []TextData {
	out := make([]TextData, len(texts))
	for i, t := range texts {
		out[i] = TextData{ID: t.ID, Props: t.Props}
	}
	return out
}

// shapeData returns the API views of shapes, never nil.
func shapeData(shapes []CollageShape) []ShapeData {
	out := make([]ShapeData, len(shapes))
	for i, sh := range shapes {
		out[i] = ShapeData{ID: sh.ID, Props: sh.Props}
	}
	return out
}

// textRows returns the rows of texts in the collage collageID.
func textRows(collageID uint, texts []TextData) []CollageText {
	rows := make([]CollageText, len(texts))
	for i, t := range texts {
		rows[i] = CollageText{ID: t.ID, CollageID: collageID, Props: t.Props}
	}
	return rows
}

// shapeRows returns the rows of shapes in the collage collageID.
func shapeRows(collageID uint, shapes []ShapeData) []CollageShape {
	rows := make([]CollageShape, len(shapes))
	for i, sh := range shapes {
		rows[i] = CollageShape{ID: sh.ID, CollageID: collageID, Props: sh.Props}
	}
	return rows
}

// validName returns the trimmed name or a validation error if it is empty
// or too long.
func validName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", apperr.Validation("collage.nameRequired", nil, "name is required")
	}
	if utf8.RuneCountInString(name) > MaxNameLength {
		return "", apperr.Validation("collage.nameTooLong", apperr.Params{"max": MaxNameLength},
			"name must be at most %d characters", MaxNameLength)
	}
	return name, nil
}

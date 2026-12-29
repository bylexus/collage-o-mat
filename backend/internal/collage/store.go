package collage

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"collageomat/internal/apperr"
	"collageomat/internal/db"
	"collageomat/internal/jsoncol"
)

// GormStore is the database repository for collages. It is the only part of
// the package that uses GORM. All methods join the transaction of ctx, if
// any (see db.Transactor).
type GormStore struct {
	db *gorm.DB
}

// NewGormStore returns a store that uses db.
func NewGormStore(db *gorm.DB) *GormStore {
	return &GormStore{db: db}
}

// RowBytes is the size that each collage, text, shape and photo row adds to
// Collage.ContentBytes, in addition to its JSON data. It covers the other
// columns and the indexes. Without it, many rows with empty props would use much
// disk space, but almost nothing of the storage limit.
const RowBytes = 256

// contentBytesSQL recalculates collages.content_bytes (see
// Collage.ContentBytes). octet_length counts bytes, not characters, and does
// not read the values. The photo props are in the table of the photo package.
var contentBytesSQL = fmt.Sprintf(`UPDATE collages SET content_bytes = octet_length(settings) + %[1]d
	+ (SELECT COALESCE(SUM(octet_length(props) + %[1]d), 0) FROM collage_texts WHERE collage_id = collages.id)
	+ (SELECT COALESCE(SUM(octet_length(props) + %[1]d), 0) FROM collage_shapes WHERE collage_id = collages.id)
	+ (SELECT COALESCE(SUM(octet_length(props) + %[1]d), 0) FROM photos WHERE collage_id = collages.id)`, RowBytes)

// UpdateContentBytes sets the ContentBytes of the collage from its stored
// data, without changing UpdatedAt. Each transaction that changes the settings
// or the props of a text, a shape or a photo must call it at the end with its
// connection conn (exported for the photo package).
func UpdateContentBytes(conn *gorm.DB, collageID uint) error {
	if err := conn.Exec(contentBytesSQL+" WHERE id = ?", collageID).Error; err != nil {
		return fmt.Errorf("update content size of collage %d: %w", collageID, err)
	}
	return nil
}

// UpdateContentBytes sets the ContentBytes of the collage (see the function
// UpdateContentBytes).
func (s *GormStore) UpdateContentBytes(ctx context.Context, collageID uint) error {
	return UpdateContentBytes(db.Conn(ctx, s.db), collageID)
}

// FillContentBytes sets the ContentBytes of the collages from before this
// column. It runs at each start: without such collages, it only reads an
// index.
func (s *GormStore) FillContentBytes(ctx context.Context) error {
	conn := db.Conn(ctx, s.db)
	var missing int64
	if err := conn.Model(&Collage{}).Where("content_bytes = 0").Count(&missing).Error; err != nil {
		return fmt.Errorf("find collages without content size: %w", err)
	}
	if missing == 0 {
		return nil
	}
	if err := conn.Exec(contentBytesSQL + " WHERE content_bytes = 0").Error; err != nil {
		return fmt.Errorf("fill content size of collages: %w", err)
	}
	return nil
}

// ListByUser returns the collages of a user without their Settings, most
// recently updated first.
func (s *GormStore) ListByUser(ctx context.Context, userID uint) ([]Collage, error) {
	var collages []Collage
	err := db.Conn(ctx, s.db).Omit("Settings").
		Where("user_id = ?", userID).
		Order("updated_at DESC, id DESC").
		Find(&collages).Error
	if err != nil {
		return nil, fmt.Errorf("list collages of user %d: %w", userID, err)
	}
	return collages, nil
}

// OwnerByCollage returns the user id of every collage (collage id -> user
// id).
func (s *GormStore) OwnerByCollage(ctx context.Context) (map[uint]uint, error) {
	var rows []struct {
		ID     uint
		UserID uint
	}
	if err := db.Conn(ctx, s.db).Model(&Collage{}).Select("id, user_id").Scan(&rows).Error; err != nil {
		return nil, fmt.Errorf("list collage owners: %w", err)
	}
	owners := make(map[uint]uint, len(rows))
	for _, r := range rows {
		owners[r.ID] = r.UserID
	}
	return owners, nil
}

// FindForUser returns the collage with the given id, without its Settings
// (nil), if it belongs to the user. Otherwise it returns apperr.ErrNotFound.
func (s *GormStore) FindForUser(ctx context.Context, userID, id uint) (*Collage, error) {
	return findForUser(db.Conn(ctx, s.db).Omit("Settings"), userID, id)
}

// FindWithSettingsForUser is FindForUser with the Settings.
func (s *GormStore) FindWithSettingsForUser(ctx context.Context, userID, id uint) (*Collage, error) {
	return findForUser(db.Conn(ctx, s.db), userID, id)
}

// findForUser implements FindForUser with the columns selected in query.
func findForUser(query *gorm.DB, userID, id uint) (*Collage, error) {
	var c Collage
	err := query.
		Where("id = ? AND user_id = ?", id, userID).
		First(&c).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, apperr.ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("load collage %d: %w", id, err)
	}
	return &c, nil
}

// Create inserts c and sets its ID, timestamps and ContentBytes (a new collage
// has only settings).
func (s *GormStore) Create(ctx context.Context, c *Collage) error {
	c.ContentBytes = int64(len(c.Settings)) + RowBytes
	if err := db.Conn(ctx, s.db).Omit("User").Create(c).Error; err != nil {
		return fmt.Errorf("create collage: %w", err)
	}
	return nil
}

// UpdateName sets the name of c in the database and in c (also UpdatedAt).
func (s *GormStore) UpdateName(ctx context.Context, c *Collage, name string) error {
	if err := db.Conn(ctx, s.db).Model(c).Update("name", name).Error; err != nil {
		return fmt.Errorf("rename collage %d: %w", c.ID, err)
	}
	return nil
}

// UpdateSettingsForUser sets the settings (and UpdatedAt) of the collage
// with the given id if it belongs to the user. Otherwise it returns
// apperr.ErrNotFound.
func (s *GormStore) UpdateSettingsForUser(ctx context.Context, userID, id uint, settings jsoncol.JSON) error {
	res := db.Conn(ctx, s.db).Model(&Collage{}).
		Where("id = ? AND user_id = ?", id, userID).
		Update("settings", settings)
	if res.Error != nil {
		return fmt.Errorf("update settings of collage %d: %w", id, res.Error)
	}
	if res.RowsAffected == 0 {
		return apperr.ErrNotFound
	}
	return nil
}

// SetThumbnailUpdatedAt sets the thumbnail version of the collage (nil =
// no thumbnail) without changing UpdatedAt.
func (s *GormStore) SetThumbnailUpdatedAt(ctx context.Context, id uint, t *time.Time) error {
	err := db.Conn(ctx, s.db).Model(&Collage{}).
		Where("id = ?", id).
		UpdateColumn("thumbnail_updated_at", t).Error
	if err != nil {
		return fmt.Errorf("set thumbnail time of collage %d: %w", id, err)
	}
	return nil
}

// Delete deletes the collage row with the given id.
func (s *GormStore) Delete(ctx context.Context, id uint) error {
	if err := db.Conn(ctx, s.db).Delete(&Collage{}, id).Error; err != nil {
		return fmt.Errorf("delete collage %d: %w", id, err)
	}
	return nil
}

// ListTexts returns the texts of a collage in creation order (created_at,
// then id), never nil.
func (s *GormStore) ListTexts(ctx context.Context, collageID uint) ([]CollageText, error) {
	return listElements[CollageText](ctx, s.db, "texts", collageID)
}

// TextIDsInOtherCollages returns those of ids that belong to a collage other
// than collageID.
func (s *GormStore) TextIDsInOtherCollages(ctx context.Context, collageID uint, ids []string) ([]string, error) {
	return elementIDsInOtherCollages[CollageText](ctx, s.db, "texts", collageID, ids)
}

// ReplaceTexts makes texts the complete text list of the collage (see
// replaceElements).
func (s *GormStore) ReplaceTexts(ctx context.Context, collageID uint, texts []CollageText) error {
	ids := make([]string, len(texts))
	for i := range texts {
		texts[i].CollageID = collageID
		ids[i] = texts[i].ID
	}
	return replaceElements(ctx, s.db, "texts", CollageText{}.TableName(), collageID, ids, texts)
}

// ListShapes returns the shapes of a collage in creation order (created_at,
// then id), never nil.
func (s *GormStore) ListShapes(ctx context.Context, collageID uint) ([]CollageShape, error) {
	return listElements[CollageShape](ctx, s.db, "shapes", collageID)
}

// ShapeIDsInOtherCollages returns those of ids that belong to a collage
// other than collageID.
func (s *GormStore) ShapeIDsInOtherCollages(ctx context.Context, collageID uint, ids []string) ([]string, error) {
	return elementIDsInOtherCollages[CollageShape](ctx, s.db, "shapes", collageID, ids)
}

// ReplaceShapes makes shapes the complete shape list of the collage (see
// replaceElements).
func (s *GormStore) ReplaceShapes(ctx context.Context, collageID uint, shapes []CollageShape) error {
	ids := make([]string, len(shapes))
	for i := range shapes {
		shapes[i].CollageID = collageID
		ids[i] = shapes[i].ID
	}
	return replaceElements(ctx, s.db, "shapes", CollageShape{}.TableName(), collageID, ids, shapes)
}

// The element helpers work on the tables of the canvas elements with a
// props document (CollageText, CollageShape). E is the model; plural is the
// element name in error messages.

// listElements returns the elements of a collage in creation order
// (created_at, then id), never nil.
func listElements[E any](ctx context.Context, gdb *gorm.DB, plural string, collageID uint) ([]E, error) {
	elements := []E{}
	err := db.Conn(ctx, gdb).
		Where("collage_id = ?", collageID).
		Order("created_at ASC, id ASC").
		Find(&elements).Error
	if err != nil {
		return nil, fmt.Errorf("list %s of collage %d: %w", plural, collageID, err)
	}
	return elements, nil
}

// elementIDsInOtherCollages returns those of ids that belong to a collage
// other than collageID.
func elementIDsInOtherCollages[E any](
	ctx context.Context, gdb *gorm.DB, plural string, collageID uint, ids []string,
) ([]string, error) {
	found := []string{}
	if len(ids) == 0 {
		return found, nil
	}
	err := db.Conn(ctx, gdb).Model(new(E)).
		Where("id IN ? AND collage_id <> ?", ids, collageID).
		Order("id ASC").
		Pluck("id", &found).Error
	if err != nil {
		return nil, fmt.Errorf("find %s of other collages: %w", plural, err)
	}
	return found, nil
}

// replaceElements makes elements (with the ids ids, all of collage
// collageID) the complete list of the collage in table: it creates the
// elements that do not exist, replaces the props of the existing ones and
// deletes the elements of the collage that are not listed. The caller must
// make sure that no id belongs to another collage; an upsert never changes a
// row of another collage. Run it in a transaction (see db.Transactor) so
// that the steps are atomic.
func replaceElements[E any](
	ctx context.Context, gdb *gorm.DB, plural, table string, collageID uint, ids []string, elements []E,
) error {
	conn := db.Conn(ctx, gdb)
	del := conn.Where("collage_id = ?", collageID)
	if len(ids) > 0 {
		del = del.Where("id NOT IN ?", ids)
	}
	if err := del.Delete(new(E)).Error; err != nil {
		return fmt.Errorf("delete removed %s of collage %d: %w", plural, collageID, err)
	}

	if len(elements) == 0 {
		return nil
	}
	upsert := clause.OnConflict{
		Columns:   []clause.Column{{Name: "id"}},
		DoUpdates: clause.AssignmentColumns([]string{"props", "updated_at"}),
		// Never take over an element of another collage.
		Where: clause.Where{Exprs: []clause.Expression{
			clause.Expr{SQL: table + ".collage_id = excluded.collage_id"},
		}},
	}
	err := conn.Omit(clause.Associations).Clauses(upsert).CreateInBatches(elements, elementBatchSize).Error
	if err != nil {
		return fmt.Errorf("save %s of collage %d: %w", plural, collageID, err)
	}
	return nil
}

// elementBatchSize is the number of rows per INSERT of replaceElements (keeps
// the number of SQL parameters small).
const elementBatchSize = 100

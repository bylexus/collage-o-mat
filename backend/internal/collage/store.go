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

// ListByUser returns the collages of a user, most recently updated first.
func (s *GormStore) ListByUser(ctx context.Context, userID uint) ([]Collage, error) {
	var collages []Collage
	err := db.Conn(ctx, s.db).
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

// FindForUser returns the collage with the given id if it belongs to the
// user. Otherwise it returns apperr.ErrNotFound.
func (s *GormStore) FindForUser(ctx context.Context, userID, id uint) (*Collage, error) {
	var c Collage
	err := db.Conn(ctx, s.db).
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

// Create inserts c and sets its ID and timestamps.
func (s *GormStore) Create(ctx context.Context, c *Collage) error {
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

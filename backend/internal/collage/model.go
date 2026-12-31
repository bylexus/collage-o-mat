// Package collage contains the Collage model and the collage CRUD API
// (list, create, get, rename, delete, duplicate, save layout, export and import
// as a package).
package collage

import (
	"time"

	"collageomat/internal/auth"
	"collageomat/internal/jsoncol"
)

// Collage is one page of a user with photos, texts and shapes. The layout settings
// (page size, background, border, arrangement mode, ...) are one JSON
// document owned by the frontend; the backend only checks that it is a JSON
// object.
type Collage struct {
	ID        uint         `gorm:"primaryKey"`
	UserID    uint         `gorm:"not null;index;index:idx_collages_content_bytes,priority:1"`
	User      auth.User    `gorm:"constraint:OnDelete:CASCADE"`
	Name      string       `gorm:"size:200;not null"`
	Settings  jsoncol.JSON `gorm:"not null"`
	CreatedAt time.Time
	UpdatedAt time.Time
	// ThumbnailUpdatedAt is the time of the stored thumbnail file, or nil if
	// the collage has no thumbnail. It is the version of the thumbnail and
	// is set without changing UpdatedAt.
	ThumbnailUpdatedAt *time.Time
	// ContentBytes is the size of the stored JSON data in bytes: Settings and
	// the props of all texts, shapes and photos, plus RowBytes for each of these
	// rows and the collage. It counts to the storage limit
	// (see package quota). UpdateContentBytes sets it at the end of each
	// transaction that changes this data, without changing UpdatedAt. It is
	// never 0 (Settings has at least "{}"); 0 is a row from before this column
	// (see GormStore.FillContentBytes). The index has all columns for the sum
	// per user, so that the sum does not read the rows with their large data.
	ContentBytes int64 `gorm:"not null;default:0;index:idx_collages_content_bytes,priority:2"`
}

// TableName sets the table name.
func (Collage) TableName() string { return "collages" }

// CollageText is one overlay text of a collage. The ID is a UUID made by the
// frontend (so a new text has a stable id before the first save). The props
// (text, font, colours, position, z, ...) are one JSON document owned by the
// frontend; the backend only checks that it is a JSON object.
type CollageText struct {
	ID        string       `gorm:"primaryKey;size:64"`
	CollageID uint         `gorm:"not null;index"`
	Collage   Collage      `gorm:"constraint:OnDelete:CASCADE"`
	Props     jsoncol.JSON `gorm:"not null"`
	CreatedAt time.Time
	UpdatedAt time.Time
}

// TableName sets the table name.
func (CollageText) TableName() string { return "collage_texts" }

// CollageShape is one geometric shape (oval, polygon, star, heart) of a collage.
// Like a CollageText, it has a UUID made by the frontend and one JSON props
// document (form, fill, border, shadow, position, z, ...) owned by the
// frontend; the backend only checks that it is a JSON object.
type CollageShape struct {
	ID        string       `gorm:"primaryKey;size:64"`
	CollageID uint         `gorm:"not null;index"`
	Collage   Collage      `gorm:"constraint:OnDelete:CASCADE"`
	Props     jsoncol.JSON `gorm:"not null"`
	CreatedAt time.Time
	UpdatedAt time.Time
}

// TableName sets the table name.
func (CollageShape) TableName() string { return "collage_shapes" }

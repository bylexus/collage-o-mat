// Package collage contains the Collage model and the collage CRUD API
// (list, create, get, rename, delete, duplicate, save layout).
package collage

import (
	"time"

	"collageomat/internal/auth"
	"collageomat/internal/jsoncol"
)

// Collage is one page of a user with photos and texts. The layout settings
// (page size, background, border, arrangement mode, ...) are one JSON
// document owned by the frontend; the backend only checks that it is a JSON
// object.
type Collage struct {
	ID        uint         `gorm:"primaryKey"`
	UserID    uint         `gorm:"not null;index"`
	User      auth.User    `gorm:"constraint:OnDelete:CASCADE"`
	Name      string       `gorm:"size:200;not null"`
	Settings  jsoncol.JSON `gorm:"not null"`
	CreatedAt time.Time
	UpdatedAt time.Time
	// ThumbnailUpdatedAt is the time of the stored thumbnail file, or nil if
	// the collage has no thumbnail. It is the version of the thumbnail and
	// is set without changing UpdatedAt.
	ThumbnailUpdatedAt *time.Time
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

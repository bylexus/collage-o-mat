package passkey

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/db"
	"collageomat/internal/jsoncol"
)

// GormStore is the database repository for the passkeys. It is the only part
// of the package that uses GORM. All methods join the transaction of ctx, if
// any (see db.Transactor).
type GormStore struct {
	db *gorm.DB
}

// NewGormStore returns a store that uses db.
func NewGormStore(db *gorm.DB) *GormStore {
	return &GormStore{db: db}
}

// ListByUser returns the passkeys of the user, oldest first.
func (s *GormStore) ListByUser(ctx context.Context, userID uint) ([]Passkey, error) {
	var passkeys []Passkey
	err := db.Conn(ctx, s.db).Where("user_id = ?", userID).Order("created_at ASC, id ASC").Find(&passkeys).Error
	if err != nil {
		return nil, fmt.Errorf("list passkeys of user %d: %w", userID, err)
	}
	return passkeys, nil
}

// CredentialIDExists reports whether a passkey with the credential ID
// (base64url) exists (of any user).
func (s *GormStore) CredentialIDExists(ctx context.Context, credentialID string) (bool, error) {
	var count int64
	err := db.Conn(ctx, s.db).Model(&Passkey{}).Where("credential_id = ?", credentialID).Count(&count).Error
	if err != nil {
		return false, fmt.Errorf("check passkey credential id: %w", err)
	}
	return count > 0, nil
}

// Create inserts p and sets its ID and CreatedAt. A duplicate credential ID
// gives an error that matches apperr.ErrConflict.
func (s *GormStore) Create(ctx context.Context, p *Passkey) error {
	err := db.Conn(ctx, s.db).Omit("User").Create(p).Error
	if err != nil && strings.Contains(err.Error(), "UNIQUE constraint failed") {
		return fmt.Errorf("create passkey: %w", apperr.ErrConflict)
	}
	if err != nil {
		return fmt.Errorf("create passkey of user %d: %w", p.UserID, err)
	}
	return nil
}

// DeleteForUser deletes the passkey id of the user. It returns
// apperr.ErrNotFound if the passkey does not exist or belongs to another
// user.
func (s *GormStore) DeleteForUser(ctx context.Context, userID, id uint) error {
	res := db.Conn(ctx, s.db).Where("id = ? AND user_id = ?", id, userID).Delete(&Passkey{})
	if res.Error != nil {
		return fmt.Errorf("delete passkey %d of user %d: %w", id, userID, res.Error)
	}
	if res.RowsAffected == 0 {
		return apperr.ErrNotFound
	}
	return nil
}

// FindByCredentialID returns the passkey with the credential ID (base64url)
// with its owner (User loaded). It returns apperr.ErrNotFound if no passkey
// has the credential ID.
func (s *GormStore) FindByCredentialID(ctx context.Context, credentialID string) (*Passkey, error) {
	var p Passkey
	err := db.Conn(ctx, s.db).Preload("User").Where("credential_id = ?", credentialID).First(&p).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, apperr.ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find passkey by credential id: %w", err)
	}
	return &p, nil
}

// UpdateAfterLogin stores the credential (sign counter and flags after a
// login) and the last use time of the passkey id.
func (s *GormStore) UpdateAfterLogin(ctx context.Context, id uint, credential jsoncol.JSON, usedAt time.Time) error {
	err := db.Conn(ctx, s.db).Model(&Passkey{}).Where("id = ?", id).
		Updates(map[string]any{"credential": credential, "last_used_at": usedAt}).Error
	if err != nil {
		return fmt.Errorf("update passkey %d after login: %w", id, err)
	}
	return nil
}

// CountByUser returns the number of passkeys of the user.
func (s *GormStore) CountByUser(ctx context.Context, userID uint) (int64, error) {
	var count int64
	err := db.Conn(ctx, s.db).Model(&Passkey{}).Where("user_id = ?", userID).Count(&count).Error
	if err != nil {
		return 0, fmt.Errorf("count passkeys of user %d: %w", userID, err)
	}
	return count, nil
}

// PasswordLoginDisabled reports whether the user is in the passkey-only mode
// (users.password_login_disabled). It returns apperr.ErrNotFound for an
// unknown user.
func (s *GormStore) PasswordLoginDisabled(ctx context.Context, userID uint) (bool, error) {
	var user auth.User
	err := db.Conn(ctx, s.db).Select("id", "password_login_disabled").First(&user, userID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, apperr.ErrNotFound
	}
	if err != nil {
		return false, fmt.Errorf("load passkey-only flag of user %d: %w", userID, err)
	}
	return user.PasswordLoginDisabled, nil
}

// DisablePasswordLogin sets users.password_login_disabled = true (passkey-only
// mode) for the user. It returns apperr.ErrNotFound for an unknown user.
// Enabling the password login again goes through auth (a new password, see
// auth.GormStore.SetPassword).
func (s *GormStore) DisablePasswordLogin(ctx context.Context, userID uint) error {
	res := db.Conn(ctx, s.db).Model(&auth.User{}).Where("id = ?", userID).
		Update("password_login_disabled", true)
	if res.Error != nil {
		return fmt.Errorf("disable password login of user %d: %w", userID, res.Error)
	}
	if res.RowsAffected == 0 {
		return apperr.ErrNotFound
	}
	return nil
}

package auth

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"

	"collageomat/internal/apperr"
	"collageomat/internal/db"
)

// GormStore is the database repository for users and sessions. It is the
// only part of the package that uses GORM. All methods join the transaction
// of ctx, if any; InTx starts one (see db.Transactor).
type GormStore struct {
	*db.Transactor
	db *gorm.DB
}

// NewGormStore returns a store that uses gdb.
func NewGormStore(gdb *gorm.DB) *GormStore {
	return &GormStore{Transactor: db.NewTransactor(gdb), db: gdb}
}

// ListUsers returns all users, ordered by username.
func (s *GormStore) ListUsers(ctx context.Context) ([]User, error) {
	var users []User
	if err := db.Conn(ctx, s.db).Order("username ASC, id ASC").Find(&users).Error; err != nil {
		return nil, fmt.Errorf("list users: %w", err)
	}
	return users, nil
}

// FindUser returns the user with the given id, or apperr.ErrNotFound.
func (s *GormStore) FindUser(ctx context.Context, id uint) (*User, error) {
	return s.takeUser(ctx, "id = ?", id)
}

// FindUserByName returns the user with the username, or apperr.ErrNotFound.
func (s *GormStore) FindUserByName(ctx context.Context, username string) (*User, error) {
	return s.takeUser(ctx, "username = ?", username)
}

func (s *GormStore) takeUser(ctx context.Context, where string, arg any) (*User, error) {
	var u User
	err := db.Conn(ctx, s.db).Where(where, arg).Take(&u).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, apperr.ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("load user (%s, %v): %w", where, arg, err)
	}
	return &u, nil
}

// insertUser inserts u and sets its ID and timestamps (see CreateUser).
func (s *GormStore) insertUser(ctx context.Context, u *User) error {
	if err := db.Conn(ctx, s.db).Create(u).Error; err != nil {
		return fmt.Errorf("create user: %w", err)
	}
	return nil
}

// UserUpdate is the new state of a user (admin edit dialog).
type UserUpdate struct {
	IsAdmin  bool
	IsActive bool
	// MaxStorageBytes is the own storage limit in bytes (0 = unlimited);
	// nil sets the server default (NULL).
	MaxStorageBytes *int64
	// Language is the UI language (one of SupportedLanguages); nil sets the
	// browser language preference (NULL).
	Language *string
}

// UpdateUser stores upd for the user id. It returns apperr.ErrNotFound if
// the user does not exist.
func (s *GormStore) UpdateUser(ctx context.Context, id uint, upd UserUpdate) error {
	return s.updateUser(ctx, id, map[string]any{
		"is_admin": upd.IsAdmin, "is_active": upd.IsActive,
		"max_storage_bytes": upd.MaxStorageBytes, "language": upd.Language,
	})
}

// SetPassword stores a new password hash (see HashPassword) and deletes all
// sessions of the user except keepSessionID (0 = delete all), in one
// transaction. It always enables the password login again (ends the
// passkey-only mode). Every path that sets a password of an existing user
// uses it. It returns apperr.ErrNotFound if the user does not exist.
func (s *GormStore) SetPassword(ctx context.Context, userID, keepSessionID uint, hash string) error {
	return s.InTx(ctx, func(ctx context.Context) error {
		err := s.updateUser(ctx, userID, map[string]any{"password_hash": hash, "password_login_disabled": false})
		if err != nil {
			return err
		}
		return s.DeleteSessions(ctx, userID, keepSessionID)
	})
}

// updateUser sets columns and UpdatedAt of the user id. It takes a map, so
// that false and NULL values are written.
func (s *GormStore) updateUser(ctx context.Context, id uint, columns map[string]any) error {
	res := db.Conn(ctx, s.db).Model(&User{}).Where("id = ?", id).Updates(columns)
	if res.Error != nil {
		return fmt.Errorf("update user %d: %w", id, res.Error)
	}
	if res.RowsAffected == 0 {
		return apperr.ErrNotFound
	}
	return nil
}

// touchActivity sets users.last_active_at of userID to now. It uses
// UpdateColumn, so that users.updated_at does not change.
func (s *GormStore) touchActivity(ctx context.Context, userID uint, now time.Time) error {
	err := db.Conn(ctx, s.db).Model(&User{}).Where("id = ?", userID).UpdateColumn("last_active_at", now).Error
	if err != nil {
		return fmt.Errorf("update last activity of user %d: %w", userID, err)
	}
	return nil
}

// DeleteUser deletes the users row; the foreign keys ON DELETE CASCADE
// remove the rows of the other tables. It returns apperr.ErrNotFound if
// the user does not exist.
func (s *GormStore) DeleteUser(ctx context.Context, id uint) error {
	res := db.Conn(ctx, s.db).Delete(&User{}, id)
	if res.Error != nil {
		return fmt.Errorf("delete user %d: %w", id, res.Error)
	}
	if res.RowsAffected == 0 {
		return apperr.ErrNotFound
	}
	return nil
}

// CountActiveAdmins returns the number of users that are admin and active.
func (s *GormStore) CountActiveAdmins(ctx context.Context) (int64, error) {
	var count int64
	err := db.Conn(ctx, s.db).Model(&User{}).
		Where("is_admin = ? AND is_active = ?", true, true).
		Count(&count).Error
	if err != nil {
		return 0, fmt.Errorf("count active admins: %w", err)
	}
	return count, nil
}

// DeleteSessions deletes all sessions of the user except keepID (0 = delete
// all).
func (s *GormStore) DeleteSessions(ctx context.Context, userID, keepID uint) error {
	err := db.Conn(ctx, s.db).Where("user_id = ? AND id <> ?", userID, keepID).Delete(&Session{}).Error
	if err != nil {
		return fmt.Errorf("delete sessions of user %d: %w", userID, err)
	}
	return nil
}

func (s *GormStore) insertSession(ctx context.Context, sess *Session) error {
	if err := db.Conn(ctx, s.db).Create(sess).Error; err != nil {
		return fmt.Errorf("create session: %w", err)
	}
	return nil
}

// findSession returns the session with the token hash with its user, or
// apperr.ErrNotFound.
func (s *GormStore) findSession(ctx context.Context, tokenHash string) (*Session, error) {
	var sess Session
	err := db.Conn(ctx, s.db).Preload("User").Where("token_hash = ?", tokenHash).Take(&sess).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, apperr.ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("load session: %w", err)
	}
	return &sess, nil
}

func (s *GormStore) extendSession(ctx context.Context, id uint, expires time.Time) error {
	err := db.Conn(ctx, s.db).Model(&Session{}).Where("id = ?", id).Update("expires_at", expires).Error
	if err != nil {
		return fmt.Errorf("extend session: %w", err)
	}
	return nil
}

// deleteSession deletes the session with the token hash (if any).
func (s *GormStore) deleteSession(ctx context.Context, tokenHash string) error {
	if err := db.Conn(ctx, s.db).Where("token_hash = ?", tokenHash).Delete(&Session{}).Error; err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	return nil
}

// deleteExpiredSessions deletes the expired sessions of all users.
func (s *GormStore) deleteExpiredSessions(ctx context.Context) error {
	err := db.Conn(ctx, s.db).Where("expires_at <= ?", time.Now().UTC()).Delete(&Session{}).Error
	if err != nil {
		return fmt.Errorf("delete expired sessions: %w", err)
	}
	return nil
}

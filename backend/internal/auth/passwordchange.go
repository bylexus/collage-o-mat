package auth

import (
	"context"
	"fmt"

	"gorm.io/gorm"

	"collageomat/internal/apperr"
)

// errWrongCurrentPassword returns the validation error for a wrong current
// password.
func errWrongCurrentPassword() error {
	return apperr.Validation("auth.wrongCurrentPassword", nil, "current password is wrong")
}

// PasswordChanger changes the password of a logged-in user (implements
// profile.Passwords). Wrong current passwords count in the same
// LoginLimiter as failed logins.
type PasswordChanger struct {
	db      *gorm.DB
	limiter *LoginLimiter
}

// NewPasswordChanger returns a PasswordChanger. limiter must be the same
// instance that the auth Handler uses.
func NewPasswordChanger(db *gorm.DB, limiter *LoginLimiter) *PasswordChanger {
	return &PasswordChanger{db: db, limiter: limiter}
}

// errPasswordLoginDisabled returns the conflict error of a password change
// of a passkey-only user.
func errPasswordLoginDisabled() error {
	return apperr.Conflict("auth.passwordLoginDisabled", nil,
		"the password login is disabled (passkey only); leave the passkey-only mode to set a password")
}

// errPasswordLoginEnabled returns the conflict error of leaving the
// passkey-only mode for a user that is not in it.
func errPasswordLoginEnabled() error {
	return apperr.Conflict("auth.passwordLoginEnabled", nil, "the password login is already enabled")
}

// ChangePassword checks currentPassword of the user, sets newPassword and
// deletes all sessions of the user except sessionID. clientIP is part of
// the limiter key (see LoginKey). Errors:
//   - apperr.Conflict (auth.passwordLoginDisabled) for a passkey-only user,
//   - apperr.TooManyRequests if the key is blocked,
//   - apperr validation error if the current password is wrong (status 400,
//     not 401: the client must not treat it as a lost session) or the new
//     password breaks the rules of ValidatePassword.
func (c *PasswordChanger) ChangePassword(
	ctx context.Context, userID, sessionID uint, clientIP, currentPassword, newPassword string,
) error {
	// Reject an oversized new password before the limiter, the DB and
	// bcrypt; no limiter entry is stored for it.
	if len(newPassword) > maxPasswordLen && len(currentPassword) <= maxPasswordLen {
		return ValidatePassword(newPassword)
	}
	user, err := c.verify(ctx, userID, clientIP, currentPassword, true)
	if err != nil {
		return err
	}
	if err := ValidatePassword(newPassword); err != nil {
		return err
	}
	return c.setPassword(ctx, user.ID, sessionID, newPassword)
}

// VerifyPassword checks the current password of a logged-in user (re-
// authentication, for example to enable the passkey-only mode). A wrong
// password counts in the LoginLimiter like a failed login; clientIP is part
// of the limiter key. Errors: apperr.TooManyRequests if the key is blocked,
// apperr validation error auth.wrongCurrentPassword (status 400) for a
// wrong password.
func (c *PasswordChanger) VerifyPassword(ctx context.Context, userID uint, clientIP, password string) error {
	_, err := c.verify(ctx, userID, clientIP, password, false)
	return err
}

// EnablePasswordLogin ends the passkey-only mode of the user: it sets
// newPassword (rules of ValidatePassword), enables the password login and
// deletes all sessions of the user except sessionID (like ChangePassword).
// No current password is needed: the user has none that works. Errors:
// apperr.Conflict (auth.passwordLoginEnabled) if the user is not in the
// passkey-only mode, apperr validation error for an invalid password.
func (c *PasswordChanger) EnablePasswordLogin(ctx context.Context, userID, sessionID uint, newPassword string) error {
	if err := ValidatePassword(newPassword); err != nil {
		return err
	}
	var user User
	if err := c.db.WithContext(ctx).First(&user, userID).Error; err != nil {
		return fmt.Errorf("enable password login: load user: %w", err)
	}
	if !user.PasswordLoginDisabled {
		return errPasswordLoginEnabled()
	}
	return c.setPassword(ctx, user.ID, sessionID, newPassword)
}

// verify loads the user and checks password with the limiter (see
// VerifyPassword). rejectPasskeyOnly rejects a passkey-only user with
// errPasswordLoginDisabled before the password check.
func (c *PasswordChanger) verify(
	ctx context.Context, userID uint, clientIP, password string, rejectPasskeyOnly bool,
) (*User, error) {
	// Reject oversized input before the limiter, the DB and bcrypt; no
	// limiter entry is stored for it.
	if len(password) > maxPasswordLen {
		return nil, errWrongCurrentPassword()
	}

	var user User
	if err := c.db.WithContext(ctx).First(&user, userID).Error; err != nil {
		return nil, fmt.Errorf("verify password: load user: %w", err)
	}
	if rejectPasskeyOnly && user.PasswordLoginDisabled {
		return nil, errPasswordLoginDisabled()
	}

	key := LoginKey(user.Username, clientIP)
	if remaining, blocked := c.limiter.Blocked(key); blocked {
		return nil, BlockedLoginError(remaining)
	}
	if !checkPassword(user.PasswordHash, password) {
		c.limiter.Fail(key)
		return nil, errWrongCurrentPassword()
	}
	c.limiter.Reset(key)
	return &user, nil
}

// setPassword hashes newPassword (rules already checked), stores it with the
// password login enabled (PasswordColumns) and deletes all sessions of the
// user except sessionID, in one transaction.
func (c *PasswordChanger) setPassword(ctx context.Context, userID, sessionID uint, newPassword string) error {
	hash, err := HashPassword(newPassword)
	if err != nil {
		return err
	}
	return c.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&User{}).Where("id = ?", userID).Updates(PasswordColumns(hash)).Error; err != nil {
			return fmt.Errorf("set password: update hash: %w", err)
		}
		if err := tx.Where("user_id = ? AND id <> ?", userID, sessionID).Delete(&Session{}).Error; err != nil {
			return fmt.Errorf("set password: delete other sessions: %w", err)
		}
		return nil
	})
}

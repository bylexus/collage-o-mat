package auth

import (
	"context"
	"errors"

	"collageomat/internal/apperr"
)

// CreateUser creates u as a new active user with the password; it sets
// u.PasswordHash, u.IsActive, the ID and the timestamps and trims
// u.Username. All paths that create a user use it (CLI, admin, local user).
// An invalid username, storage limit, language or password gives an apperr
// validation error, an existing username apperr.Conflict.
func CreateUser(ctx context.Context, store *GormStore, u *User, password string) error {
	var err error
	if u.Username, err = NormalizeUsername(u.Username); err != nil {
		return err
	}
	if err := ValidateMaxStorage(u.MaxStorageBytes); err != nil {
		return err
	}
	if err := ValidateLanguage(u.Language); err != nil {
		return err
	}
	if u.PasswordHash, err = HashPassword(password); err != nil {
		return err
	}
	u.IsActive = true
	return store.InTx(ctx, func(ctx context.Context) error {
		_, err := store.FindUserByName(ctx, u.Username)
		if err == nil {
			return apperr.Conflict("admin.usernameTaken", apperr.Params{"username": u.Username},
				"username %q is already taken", u.Username)
		}
		if !errors.Is(err, apperr.ErrNotFound) {
			return err
		}
		return store.insertUser(ctx, u)
	})
}

// ValidateMaxStorage returns an apperr validation error for a negative own
// storage limit; nil (server default) is valid.
func ValidateMaxStorage(maxStorageBytes *int64) error {
	if maxStorageBytes != nil && *maxStorageBytes < 0 {
		return apperr.Validation("admin.maxStorageNegative", nil, "maxStorageBytes must be 0 (unlimited) or more")
	}
	return nil
}

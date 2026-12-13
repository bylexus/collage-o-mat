package auth

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"gorm.io/gorm"

	"collageomat/internal/apperr"
	"collageomat/internal/httpapi"
)

// Mode is the auth mode of the app. Its value is the appMode field of the
// user DTO. The app package maps its app.Mode to it (auth does not import
// app).
type Mode string

const (
	// ModeServer is the web app: password and passkey login, cookie
	// sessions (RequireAuth).
	ModeServer Mode = "server"
	// ModeDesktop is the desktop app: one local user (EnsureLocalUser), no
	// login, no logout, no session (RequireLocalUser).
	ModeDesktop Mode = "desktop"
)

// LocalUsername is the username of the local user of the desktop mode.
const LocalUsername = "local"

// EnsureLocalUser makes sure that the local user of the desktop mode
// exists and is active, and returns its ID. A missing user is created with
// a random unusable password hash, password_login_disabled = true and no
// admin role. An existing user is set active again.
func EnsureLocalUser(ctx context.Context, db *gorm.DB) (uint, error) {
	db = db.WithContext(ctx)
	var user User
	err := db.Where("username = ?", LocalUsername).First(&user).Error
	if err == nil {
		if err := db.Model(&user).Update("is_active", true).Error; err != nil {
			return 0, fmt.Errorf("activate local user: %w", err)
		}
		return user.ID, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, fmt.Errorf("load local user: %w", err)
	}

	// Nobody knows this password; the password login is also disabled.
	hash, err := HashPassword(rand.Text())
	if err != nil {
		return 0, err
	}
	// PasswordLoginDisabled true is not a zero value, so GORM writes it on
	// Create (only a false value is skipped because of the DB default).
	user = User{Username: LocalUsername, PasswordHash: hash, IsActive: true, PasswordLoginDisabled: true}
	if err := db.Create(&user).Error; err != nil {
		return 0, fmt.Errorf("create local user: %w", err)
	}
	return user.ID, nil
}

// RequireLocalUser is the auth middleware of the desktop mode. It loads the
// user userID (the local user, see EnsureLocalUser) for each request, so
// that changes (language, avatar) are always fresh, and puts it into the
// request context like RequireAuth (see UserFromContext). It sets no
// session ID (SessionID gives 0): the routes that use it (password change,
// passkey-only mode) are not registered in the desktop mode. It does not
// update the last activity of the user. If the user is missing or inactive
// (this must not occur), it answers 500.
//
// It trusts every request: use it only for a handler that is not reachable
// over the network (desktop app, in-process asset server).
func RequireLocalUser(db *gorm.DB, userID uint) httpapi.Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var user User
			err := db.WithContext(r.Context()).First(&user, userID).Error
			if err == nil && !user.IsActive {
				err = errors.New("local user is inactive")
			}
			if err != nil {
				slog.Error("load local user", "userID", userID, "err", err)
				httpapi.WriteError(w, http.StatusInternalServerError, apperr.KeyInternal, "internal server error")
				return
			}
			next.ServeHTTP(w, r.WithContext(withUser(r.Context(), &user)))
		})
	}
}

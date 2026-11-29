package auth

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"

	"collageomat/internal/apperr"
)

const (
	maxUsernameLen = 64
	minPasswordLen = 8
	maxPasswordLen = 72 // bcrypt uses only the first 72 bytes
)

// NormalizeUsername trims the username and checks that it is not empty and
// at most 64 characters long (else an apperr validation error).
func NormalizeUsername(username string) (string, error) {
	u := strings.TrimSpace(username)
	if u == "" {
		return "", apperr.Validation("auth.usernameEmpty", nil, "username must not be empty")
	}
	if utf8.RuneCountInString(u) > maxUsernameLen {
		return "", apperr.Validation("auth.usernameTooLong", apperr.Params{"max": maxUsernameLen},
			"username must be at most %d characters", maxUsernameLen)
	}
	return u, nil
}

// ValidatePassword checks the password length rules. It returns an apperr
// validation error if a rule is broken.
func ValidatePassword(password string) error {
	if utf8.RuneCountInString(password) < minPasswordLen {
		return apperr.Validation("auth.passwordTooShort", apperr.Params{"min": minPasswordLen},
			"password must be at least %d characters", minPasswordLen)
	}
	if len(password) > maxPasswordLen {
		return apperr.Validation("auth.passwordTooLong", apperr.Params{"max": maxPasswordLen},
			"password must be at most %d bytes", maxPasswordLen)
	}
	return nil
}

// loginInputTooLong tells if the login username or password is longer than
// the rules of NormalizeUsername and ValidatePassword allow.
func loginInputTooLong(username, password string) bool {
	return LoginUsernameTooLong(username) || len(password) > maxPasswordLen
}

// LoginUsernameTooLong tells if the typed login username (trimmed) is longer
// than NormalizeUsername allows. Such a username cannot exist; logins reject
// it before the limiter and the DB.
func LoginUsernameTooLong(username string) bool {
	return utf8.RuneCountInString(strings.TrimSpace(username)) > maxUsernameLen
}

// HashPassword returns the bcrypt hash of password. The caller checks the
// rules first (ValidatePassword).
func HashPassword(password string) (string, error) {
	h, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return "", fmt.Errorf("hash password: %w", err)
	}
	return string(h), nil
}

// PasswordColumns returns the users columns for a new password hash: the
// hash and password_login_disabled = false. Every path that sets a password
// (password change, leaving the passkey-only mode, CLI "user passwd", admin
// new password) uses it, so that a new password always enables the password
// login again.
func PasswordColumns(hash string) map[string]any {
	return map[string]any{"password_hash": hash, "password_login_disabled": false}
}

func checkPassword(hash, password string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}

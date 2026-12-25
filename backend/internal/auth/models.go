// Package auth contains users, sessions, password hashing, the session
// middleware, the login/logout/me handlers, the password change of a
// logged-in user (PasswordChanger) and the store of users and sessions.
package auth

import "time"

// User is a login account. Users are created with the CLI or the admin API.
type User struct {
	ID           uint   `gorm:"primaryKey"`
	Username     string `gorm:"size:64;uniqueIndex;not null"`
	PasswordHash string `gorm:"not null"`
	IsAdmin      bool   `gorm:"not null;default:false"`
	// IsActive is false for a deactivated user: no login, no valid session.
	// The DB default true keeps the users of existing databases active.
	// GORM skips a false zero value on Create because of the default: set it
	// to true on Create and set false only with Update("is_active", false).
	IsActive bool `gorm:"not null;default:true"`
	// PasswordLoginDisabled is true if the user logs in with a passkey only
	// ("passkey only" mode). The DB default false keeps the password login
	// of existing users. Set true only with Update (GORM skips a false zero
	// value on Create because of the default, which is the wanted value).
	PasswordLoginDisabled bool `gorm:"not null;default:false"`
	// LastActiveAt is the time of the last login or authenticated request
	// (column last_active_at, nullable). RequireAuth updates it at most once
	// per activityInterval. NULL: no activity recorded yet.
	LastActiveAt *time.Time
	// MaxStorageBytes is the own photo storage limit of the user in bytes
	// (column max_storage_bytes, nullable); 0 = unlimited. NULL: the user
	// has the server default (settings.Settings.MaxUserStorageBytes). See
	// the quota package.
	MaxStorageBytes *int64
	// Language is the UI language of the user (column language, nullable):
	// one of SupportedLanguages. NULL: the browser language preference.
	Language  *string `gorm:"size:8"`
	CreatedAt time.Time
	UpdatedAt time.Time
}

// TableName sets the table name.
func (User) TableName() string { return "users" }

// Session is a server-side login session. Only the SHA-256 hash of the
// cookie token is stored.
type Session struct {
	ID        uint      `gorm:"primaryKey"`
	TokenHash string    `gorm:"size:64;uniqueIndex;not null"` // hex SHA-256 of the raw token
	UserID    uint      `gorm:"not null;index"`
	User      User      `gorm:"constraint:OnDelete:CASCADE"`
	ExpiresAt time.Time `gorm:"not null"`
	CreatedAt time.Time
	UpdatedAt time.Time
}

// TableName sets the table name.
func (Session) TableName() string { return "sessions" }

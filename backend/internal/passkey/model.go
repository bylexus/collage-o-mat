package passkey

import (
	"time"

	"collageomat/internal/auth"
	"collageomat/internal/jsoncol"
)

// Passkey is a WebAuthn credential (discoverable) of a user. The user
// handle of the credential is the user ID (8 bytes, big-endian).
type Passkey struct {
	ID     uint      `gorm:"primaryKey"`
	UserID uint      `gorm:"not null;index"`
	User   auth.User `gorm:"constraint:OnDelete:CASCADE"`
	// CredentialID is the WebAuthn credential ID (base64url, no padding).
	// The discoverable login looks the passkey up by it.
	CredentialID string `gorm:"uniqueIndex;not null"`
	// Credential is the JSON of the webauthn.Credential (public key, sign
	// counter, flags, transports).
	Credential jsoncol.JSON `gorm:"not null"`
	// Name is the name the user gave the passkey (max. 64 characters).
	Name      string `gorm:"size:64;not null"`
	CreatedAt time.Time
	// LastUsedAt is the time of the last login with the passkey (nullable).
	// NULL: never used for a login.
	LastUsedAt *time.Time
}

// TableName sets the table name.
func (Passkey) TableName() string { return "passkeys" }

package passkey

import (
	"encoding/binary"
	"fmt"

	"github.com/go-webauthn/webauthn/webauthn"
)

// userHandleBytes is the length of a user handle: the user ID as uint64.
const userHandleBytes = 8

// UserHandle returns the WebAuthn user handle of the user: the user ID as
// 8-byte big-endian number. The authenticator stores it in the passkey and
// returns it on a discoverable login.
func UserHandle(userID uint) []byte {
	b := make([]byte, userHandleBytes)
	binary.BigEndian.PutUint64(b, uint64(userID))
	return b
}

// UserIDFromHandle returns the user ID of a user handle made by UserHandle.
// ok is false if the handle has the wrong length or is zero.
func UserIDFromHandle(handle []byte) (userID uint, ok bool) {
	if len(handle) != userHandleBytes {
		return 0, false
	}
	id := binary.BigEndian.Uint64(handle)
	if id == 0 || uint64(uint(id)) != id {
		return 0, false
	}
	return uint(id), true
}

// webAuthnUser is a user with its passkeys for the WebAuthn library. It
// implements webauthn.User.
type webAuthnUser struct {
	id          uint
	username    string
	credentials []webauthn.Credential
}

// newWebAuthnUser returns the WebAuthn user of the user with the stored
// passkeys (their credentials are decoded).
func newWebAuthnUser(userID uint, username string, passkeys []Passkey) (*webAuthnUser, error) {
	creds := make([]webauthn.Credential, 0, len(passkeys))
	for _, p := range passkeys {
		c, err := p.decodeCredential()
		if err != nil {
			return nil, err
		}
		creds = append(creds, c)
	}
	return &webAuthnUser{id: userID, username: username, credentials: creds}, nil
}

// WebAuthnID implements webauthn.User (see UserHandle).
func (u *webAuthnUser) WebAuthnID() []byte { return UserHandle(u.id) }

// WebAuthnName implements webauthn.User: the username.
func (u *webAuthnUser) WebAuthnName() string { return u.username }

// WebAuthnDisplayName implements webauthn.User: the username.
func (u *webAuthnUser) WebAuthnDisplayName() string { return u.username }

// WebAuthnCredentials implements webauthn.User.
func (u *webAuthnUser) WebAuthnCredentials() []webauthn.Credential { return u.credentials }

// decodeCredential returns the stored WebAuthn credential of the passkey.
func (p Passkey) decodeCredential() (webauthn.Credential, error) {
	var c webauthn.Credential
	if err := p.Credential.Decode(&c); err != nil {
		return webauthn.Credential{}, fmt.Errorf("passkey %d: %w", p.ID, err)
	}
	return c, nil
}

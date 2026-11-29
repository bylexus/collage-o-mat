// Package passkey contains the WebAuthn passkeys of the users: the Passkey
// model, the in-memory ceremony store, the service (registration, login,
// delete) and the passkey-only mode (users.password_login_disabled). It depends on auth
// (one direction only). All WebAuthn parsing and verification is done by
// github.com/go-webauthn/webauthn.
package passkey

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/jsoncol"
)

// rpDisplayName is the relying party name that the browser shows.
const rpDisplayName = "Collage-o-mat"

// MaxNameLength is the maximum length of a passkey name in characters (code
// points).
const MaxNameLength = 64

// NewWebAuthn returns the WebAuthn relying party for the RP ID (host name)
// and the allowed origins (scheme://host[:port]). Defaults: no attestation,
// discoverable credentials and user verification required, ceremony timeout
// = ceremonyTTL (also checked by the server).
func NewWebAuthn(rpID string, origins []string) (*webauthn.WebAuthn, error) {
	requireResidentKey := true
	timeout := webauthn.TimeoutConfig{Enforce: true, Timeout: ceremonyTTL, TimeoutUVD: ceremonyTTL}
	wa, err := webauthn.New(&webauthn.Config{
		RPID:                  rpID,
		RPDisplayName:         rpDisplayName,
		RPOrigins:             origins,
		AttestationPreference: protocol.PreferNoAttestation,
		AuthenticatorSelection: protocol.AuthenticatorSelection{
			RequireResidentKey: &requireResidentKey,
			ResidentKey:        protocol.ResidentKeyRequirementRequired,
			UserVerification:   protocol.VerificationRequired,
		},
		Timeouts: webauthn.TimeoutsConfig{Login: timeout, Registration: timeout},
	})
	if err != nil {
		return nil, fmt.Errorf("webauthn config: %w", err)
	}
	return wa, nil
}

// Store is the persistence the service needs (implemented by GormStore).
type Store interface {
	// ListByUser returns the passkeys of the user, oldest first.
	ListByUser(ctx context.Context, userID uint) ([]Passkey, error)
	// CredentialIDExists reports whether a passkey with the credential ID
	// (base64url) exists (of any user).
	CredentialIDExists(ctx context.Context, credentialID string) (bool, error)
	// Create inserts the passkey; a duplicate credential ID gives an error
	// that matches apperr.ErrConflict.
	Create(ctx context.Context, p *Passkey) error
	// DeleteForUser deletes the passkey of the user, or returns
	// apperr.ErrNotFound (also for a passkey of another user).
	DeleteForUser(ctx context.Context, userID, id uint) error
	// FindByCredentialID returns the passkey with the credential ID
	// (base64url) and its owner (User loaded), or apperr.ErrNotFound.
	FindByCredentialID(ctx context.Context, credentialID string) (*Passkey, error)
	// UpdateAfterLogin stores the credential (sign counter, flags) and the
	// last use time of the passkey.
	UpdateAfterLogin(ctx context.Context, id uint, credential jsoncol.JSON, usedAt time.Time) error
	// CountByUser returns the number of passkeys of the user.
	CountByUser(ctx context.Context, userID uint) (int64, error)
	// PasswordLoginDisabled reports whether the user is in the passkey-only
	// mode, or returns apperr.ErrNotFound.
	PasswordLoginDisabled(ctx context.Context, userID uint) (bool, error)
	// DisablePasswordLogin switches the user to the passkey-only mode, or
	// returns apperr.ErrNotFound.
	DisablePasswordLogin(ctx context.Context, userID uint) error
}

// Transactor runs fn in one database transaction: all store calls with the
// context passed to fn are part of it (implemented by db.Transactor).
type Transactor interface {
	InTx(ctx context.Context, fn func(ctx context.Context) error) error
}

// Passwords is the part of the auth domain that the passkey-only mode
// needs. auth.PasswordChanger implements it, main.go wires it.
type Passwords interface {
	// VerifyPassword checks the current password of the user (counts in
	// the login limiter; clientIP is part of the limiter key). It returns
	// apperr.TooManyRequests if blocked and an apperr validation error
	// (auth.wrongCurrentPassword) for a wrong password.
	VerifyPassword(ctx context.Context, userID uint, clientIP, password string) error
	// EnablePasswordLogin sets newPassword, ends the passkey-only mode and
	// deletes all sessions of the user except sessionID. It returns an
	// apperr validation error for an invalid password and apperr.Conflict
	// if the user is not in the passkey-only mode.
	EnablePasswordLogin(ctx context.Context, userID, sessionID uint, newPassword string) error
}

// ErrLoginFailed is the error of every failed passkey login: unknown or
// expired ceremony, invalid response, unknown passkey, wrong user handle,
// inactive owner or an owner that is not the typed username. The client
// gets one answer for all cases (401 auth.passkeyFailed); the reason is
// logged.
var ErrLoginFailed = errors.New("passkey sign-in failed")

// Service holds the passkey use cases: list, registration (begin/finish)
// and delete of the passkeys of a logged-in user, and the passkey login
// (begin/finish).
type Service struct {
	store      Store
	passwords  Passwords
	tx         Transactor
	webAuthn   *webauthn.WebAuthn
	ceremonies *ceremonyStore
	now        func() time.Time
}

// NewService returns the passkey service. passwords checks and sets the
// password for the passkey-only mode; webAuthn is the relying party
// (NewWebAuthn); now is the clock of the ceremony store and of the last use
// time (time.Now in production).
func NewService(
	store Store, passwords Passwords, tx Transactor, webAuthn *webauthn.WebAuthn, now func() time.Time,
) *Service {
	return &Service{
		store: store, passwords: passwords, tx: tx, webAuthn: webAuthn, ceremonies: newCeremonyStore(now),
		now: now,
	}
}

// List returns the passkeys of the user, oldest first.
func (s *Service) List(ctx context.Context, userID uint) ([]Passkey, error) {
	return s.store.ListByUser(ctx, userID)
}

// BeginRegistration starts the registration of a new passkey with the name
// for the user. It returns the ceremony ID and the creation options for
// navigator.credentials.create() (the "publicKey" member). The options
// require a discoverable credential and user verification, ask for no
// attestation and exclude the passkeys of the user. An invalid name gives
// an apperr validation error (passkey.nameInvalid).
func (s *Service) BeginRegistration(
	ctx context.Context, user *auth.User, name string,
) (ceremonyID string, options protocol.PublicKeyCredentialCreationOptions, err error) {
	name, err = normalizeName(name)
	if err != nil {
		return "", options, err
	}
	waUser, err := s.webAuthnUser(ctx, user)
	if err != nil {
		return "", options, err
	}
	exclusions := make([]protocol.CredentialDescriptor, 0, len(waUser.credentials))
	for _, c := range waUser.credentials {
		exclusions = append(exclusions, c.Descriptor())
	}
	requireResidentKey := true
	creation, session, err := s.webAuthn.BeginRegistration(waUser,
		webauthn.WithAuthenticatorSelection(protocol.AuthenticatorSelection{
			RequireResidentKey: &requireResidentKey,
			ResidentKey:        protocol.ResidentKeyRequirementRequired,
			UserVerification:   protocol.VerificationRequired,
		}),
		webauthn.WithConveyancePreference(protocol.PreferNoAttestation),
		webauthn.WithExclusions(exclusions),
	)
	if err != nil {
		return "", options, fmt.Errorf("begin passkey registration of user %d: %w", user.ID, err)
	}
	ceremonyID, err = s.ceremonies.put(ceremony{
		kind: kindRegistration, userID: user.ID, name: name, session: *session,
	})
	if err != nil {
		return "", options, err
	}
	return ceremonyID, creation.Response, nil
}

// FinishRegistration verifies the response of navigator.credentials.create()
// (credential: the JSON of PublicKeyCredential.toJSON()) for the ceremony
// and stores the new passkey of the user. The ceremony is used up, also on
// failure.
//
// Errors: unknown or expired ceremony, or a ceremony of another user →
// validation error passkey.ceremonyExpired; an invalid response → validation
// error passkey.registrationFailed; the credential is already stored →
// conflict passkey.duplicate.
func (s *Service) FinishRegistration(
	ctx context.Context, user *auth.User, ceremonyID string, credential []byte,
) (*Passkey, error) {
	c, ok := s.ceremonies.take(ceremonyID, kindRegistration)
	if !ok || c.userID != user.ID {
		return nil, errCeremonyExpired()
	}
	parsed, err := protocol.ParseCredentialCreationResponseBytes(credential)
	if err != nil {
		return nil, errRegistrationFailed(err)
	}
	waUser, err := s.webAuthnUser(ctx, user)
	if err != nil {
		return nil, err
	}
	cred, err := s.webAuthn.CreateCredential(waUser, c.session, parsed)
	if err != nil {
		return nil, errRegistrationFailed(err)
	}

	credentialID := base64.RawURLEncoding.EncodeToString(cred.ID)
	exists, err := s.store.CredentialIDExists(ctx, credentialID)
	if err != nil {
		return nil, err
	}
	if exists {
		return nil, errDuplicate()
	}
	data, err := jsoncol.From(cred)
	if err != nil {
		return nil, err
	}
	p := &Passkey{UserID: user.ID, CredentialID: credentialID, Credential: data, Name: c.name}
	if err := s.store.Create(ctx, p); err != nil {
		if errors.Is(err, apperr.ErrConflict) {
			return nil, errDuplicate()
		}
		return nil, err
	}
	return p, nil
}

// Delete deletes the passkey id of the user. It returns apperr.ErrNotFound
// if the passkey does not exist or belongs to another user, and
// apperr.Conflict (passkey.lastPasskey) if it is the last passkey of a
// passkey-only user. The check and the delete run in one transaction.
func (s *Service) Delete(ctx context.Context, userID, id uint) error {
	return s.tx.InTx(ctx, func(ctx context.Context) error {
		if err := s.store.DeleteForUser(ctx, userID, id); err != nil {
			return err
		}
		disabled, err := s.store.PasswordLoginDisabled(ctx, userID)
		if err != nil || !disabled {
			return err
		}
		count, err := s.store.CountByUser(ctx, userID)
		if err != nil {
			return err
		}
		if count == 0 {
			// Rolls the delete back.
			return apperr.Conflict("passkey.lastPasskey", nil,
				"the last passkey cannot be deleted while the password login is disabled")
		}
		return nil
	})
}

// EnablePasskeyOnly switches the user to the passkey-only mode (password
// login disabled). password is the current password (re-authentication; a
// wrong password counts in the login limiter, see Passwords.VerifyPassword).
// The user needs at least one passkey, else apperr.Conflict
// (passkey.noPasskey); the check and the switch run in one transaction.
// Other sessions are kept. A user already in the mode stays in it.
func (s *Service) EnablePasskeyOnly(ctx context.Context, userID uint, clientIP, password string) error {
	if err := s.passwords.VerifyPassword(ctx, userID, clientIP, password); err != nil {
		return err
	}
	return s.tx.InTx(ctx, func(ctx context.Context) error {
		count, err := s.store.CountByUser(ctx, userID)
		if err != nil {
			return err
		}
		if count == 0 {
			return apperr.Conflict("passkey.noPasskey", nil,
				"add a passkey before you disable the password login")
		}
		return s.store.DisablePasswordLogin(ctx, userID)
	})
}

// DisablePasskeyOnly ends the passkey-only mode of the user with
// newPassword (rules of auth.ValidatePassword) and deletes the other
// sessions of the user (all except sessionID, like a password change). See
// Passwords.EnablePasswordLogin for the errors.
func (s *Service) DisablePasskeyOnly(ctx context.Context, userID, sessionID uint, newPassword string) error {
	return s.passwords.EnablePasswordLogin(ctx, userID, sessionID, newPassword)
}

// BeginLogin starts a discoverable passkey login (no user known yet). It
// returns the ceremony ID and the request options for
// navigator.credentials.get() (the "publicKey" member): no allowCredentials,
// user verification required. If too many ceremonies are open, it returns
// an error that matches apperr.ErrTooManyRequests.
func (s *Service) BeginLogin() (ceremonyID string, options protocol.PublicKeyCredentialRequestOptions, err error) {
	assertion, session, err := s.webAuthn.BeginDiscoverableLogin(
		webauthn.WithUserVerification(protocol.VerificationRequired),
	)
	if err != nil {
		return "", options, fmt.Errorf("begin passkey login: %w", err)
	}
	ceremonyID, err = s.ceremonies.put(ceremony{kind: kindLogin, session: *session})
	if err != nil {
		return "", options, err
	}
	return ceremonyID, assertion.Response, nil
}

// FinishLogin verifies the response of navigator.credentials.get()
// (credential: the JSON of PublicKeyCredential.toJSON()) for the login
// ceremony and returns the owner of the passkey. username is the typed
// username or empty (usernameless login); if it is set (trimmed), the owner
// must have this username. The ceremony is used up, also on failure. On
// success the sign counter, the flags and the last use time of the passkey
// are stored; a sign counter that did not increase is only logged.
//
// All login failures return ErrLoginFailed (the reason is logged); other
// errors are internal (for example the database).
func (s *Service) FinishLogin(
	ctx context.Context, ceremonyID, username string, credential []byte,
) (*auth.User, error) {
	c, ok := s.ceremonies.take(ceremonyID, kindLogin)
	if !ok {
		return nil, loginFailed("ceremony unknown or expired", nil)
	}
	parsed, err := protocol.ParseCredentialRequestResponseBytes(credential)
	if err != nil {
		return nil, loginFailed("invalid response", err)
	}

	// The handler loads the passkey by its credential ID and checks that
	// the user handle is its owner. A database error is kept apart, so that
	// it gives a 500 and not a failed login.
	var (
		found     *Passkey
		lookupErr error
	)
	handler := func(rawID, userHandle []byte) (webauthn.User, error) {
		p, err := s.store.FindByCredentialID(ctx, base64.RawURLEncoding.EncodeToString(rawID))
		if errors.Is(err, apperr.ErrNotFound) {
			return nil, errors.New("unknown passkey")
		}
		if err != nil {
			lookupErr = err
			return nil, err
		}
		if userID, ok := UserIDFromHandle(userHandle); !ok || userID != p.UserID {
			return nil, fmt.Errorf("user handle does not match the owner of passkey %d", p.ID)
		}
		waUser, err := newWebAuthnUser(p.UserID, p.User.Username, []Passkey{*p})
		if err != nil {
			lookupErr = err
			return nil, err
		}
		found = p
		return waUser, nil
	}
	_, cred, err := s.webAuthn.ValidatePasskeyLogin(handler, c.session, parsed)
	if lookupErr != nil {
		return nil, lookupErr
	}
	if err != nil {
		return nil, loginFailed("verification failed", err)
	}

	user := found.User
	if !user.IsActive {
		return nil, loginFailed(fmt.Sprintf("user %d is inactive", user.ID), nil)
	}
	if typed := strings.TrimSpace(username); typed != "" && typed != user.Username {
		return nil, loginFailed(fmt.Sprintf("passkey %d does not belong to the typed username", found.ID), nil)
	}

	if cred.Authenticator.CloneWarning {
		// Synced passkeys can report a counter that does not increase; the
		// login is not rejected. The stored counter stays unchanged, the
		// flag is not stored (it is logged on each such login).
		slog.Warn("passkey login: sign counter did not increase (possibly cloned authenticator)",
			"passkey", found.ID, "user", user.ID, "storedCount", cred.Authenticator.SignCount)
		cred.Authenticator.CloneWarning = false
	}
	data, err := jsoncol.From(cred)
	if err != nil {
		return nil, err
	}
	if err := s.store.UpdateAfterLogin(ctx, found.ID, data, s.now().UTC()); err != nil {
		return nil, err
	}
	return &user, nil
}

// webAuthnUser returns the WebAuthn user of the user with its stored
// passkeys.
func (s *Service) webAuthnUser(ctx context.Context, user *auth.User) (*webAuthnUser, error) {
	passkeys, err := s.store.ListByUser(ctx, user.ID)
	if err != nil {
		return nil, err
	}
	return newWebAuthnUser(user.ID, user.Username, passkeys)
}

// normalizeName trims the passkey name and checks that it is not empty and
// has at most MaxNameLength characters.
func normalizeName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > MaxNameLength {
		return "", apperr.Validation("passkey.nameInvalid", apperr.Params{"max": MaxNameLength},
			"the passkey name must have 1 to %d characters", MaxNameLength)
	}
	return name, nil
}

func errCeremonyExpired() error {
	return apperr.Validation("passkey.ceremonyExpired", nil,
		"the passkey request is unknown or expired, please try again")
}

// errRegistrationFailed returns the client error of a rejected
// registration response and logs the details of the library.
func errRegistrationFailed(err error) error {
	var pe *protocol.Error
	if errors.As(err, &pe) {
		slog.Warn("passkey registration rejected", "type", pe.Type, "details", pe.Details, "debug", pe.DevInfo)
	} else {
		slog.Warn("passkey registration rejected", "err", err)
	}
	return apperr.Validation("passkey.registrationFailed", nil, "passkey registration failed: %s", err)
}

// loginFailed logs the reason of a failed passkey login (with the details
// of the library error err, if any) and returns ErrLoginFailed.
func loginFailed(reason string, err error) error {
	var pe *protocol.Error
	switch {
	case errors.As(err, &pe):
		slog.Warn("passkey login rejected", "reason", reason, "type", pe.Type, "details", pe.Details,
			"debug", pe.DevInfo)
	case err != nil:
		slog.Warn("passkey login rejected", "reason", reason, "err", err)
	default:
		slog.Warn("passkey login rejected", "reason", reason)
	}
	return ErrLoginFailed
}

func errDuplicate() error {
	return apperr.Conflict("passkey.duplicate", nil, "this passkey is already registered")
}

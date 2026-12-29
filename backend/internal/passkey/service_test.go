package passkey

import (
	"bytes"
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-webauthn/webauthn/protocol"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
)

func TestRegisterAndLogin(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.addPasskey(t, f.sam, "key of sam")
	a, p := f.addPasskey(t, f.alex, "  laptop ")
	if p.Name != "laptop" || p.UserID != f.alex.ID || p.LastUsedAt != nil {
		t.Errorf("passkey = %+v", p)
	}

	a.signCount = 5
	user, err := f.login(t, a)
	if err != nil || user.ID != f.alex.ID {
		t.Fatalf("user = %+v, %v, want alex", user, err)
	}
	list := f.passkeys(t, f.alex)
	if len(list) != 1 || list[0].LastUsedAt == nil || time.Since(*list[0].LastUsedAt).Abs() > time.Minute {
		t.Errorf("passkeys = %+v, want the time of the login", list)
	}
	cred, err := list[0].decodeCredential()
	if err != nil || cred.Authenticator.SignCount != 5 {
		t.Errorf("stored counter = %d, %v, want 5", cred.Authenticator.SignCount, err)
	}
	if other := f.passkeys(t, f.sam); len(other) != 1 || other[0].LastUsedAt != nil {
		t.Errorf("passkeys of sam = %+v, want no change", other)
	}

	// A synced passkey can have a counter that does not increase.
	a.signCount = 3
	if _, err := f.login(t, a); err != nil {
		t.Errorf("lower counter: %v", err)
	}
	cred, err = f.passkeys(t, f.alex)[0].decodeCredential()
	if err != nil || cred.Authenticator.SignCount != 5 || cred.Authenticator.CloneWarning {
		t.Errorf("authenticator = %+v, %v, want the counter 5 and no warning", cred.Authenticator, err)
	}
}

func TestOptions(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.addPasskey(t, f.sam, "key of sam")
	a, _ := f.addPasskey(t, f.alex, "a")
	_, options, err := f.svc.BeginRegistration(t.Context(), f.alex, "b")
	if err != nil {
		t.Fatal(err)
	}
	selection := options.AuthenticatorSelection
	if selection.UserVerification != protocol.VerificationRequired || selection.ResidentKey != protocol.ResidentKeyRequirementRequired {
		t.Errorf("selection = %+v, want a verified user and a discoverable passkey", selection)
	}
	if ex := options.CredentialExcludeList; len(ex) != 1 || !bytes.Equal(ex[0].CredentialID, a.id) {
		t.Errorf("excluded passkeys = %+v, want only the one of alex", ex)
	}

	_, login := f.beginLogin(t)
	if login.UserVerification != protocol.VerificationRequired || len(login.AllowedCredentials) != 0 {
		t.Errorf("login options = %+v, want a verified user and no list of passkeys", login)
	}
	if _, second := f.beginLogin(t); bytes.Equal(login.Challenge, second.Challenge) || len(login.Challenge) < 16 {
		t.Error("want a new random challenge for each login")
	}
}

func TestPasskeyName(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	for _, name := range []string{"", "  ", strings.Repeat("ü", 65)} {
		_, _, err := f.svc.BeginRegistration(t.Context(), f.alex, name)
		wantAPIError(t, err, http.StatusBadRequest, "passkey.nameInvalid")
	}
	if _, _, err := f.svc.BeginRegistration(t.Context(), f.alex, strings.Repeat("ü", 64)); err != nil {
		t.Errorf("64 characters: %v", err)
	}
}

func TestRegistrationRejectsInvalidResponse(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	for name, change := range map[string]func(a *authenticator){
		"other website":        func(a *authenticator) { a.origin = "https://evil.example" },
		"http":                 func(a *authenticator) { a.origin = "http://collages.example.com" },
		"other relying party":  func(a *authenticator) { a.rpID = "evil.example" },
		"other challenge":      func(a *authenticator) { a.challenge = make([]byte, 32) },
		"user is not verified": func(a *authenticator) { a.flags = userPresent },
		"answer of a login":    func(a *authenticator) { a.clientType = "webauthn.get" },
	} {
		id, options, err := f.svc.BeginRegistration(t.Context(), f.alex, name)
		if err != nil {
			t.Fatal(err)
		}
		a := newAuthenticator(t)
		valid := a.create(t, options)
		change(a)
		_, err = f.svc.FinishRegistration(t.Context(), f.alex, id, a.create(t, options))
		t.Run(name, func(t *testing.T) {
			wantAPIError(t, err, http.StatusBadRequest, "passkey.registrationFailed")
			_, err = f.svc.FinishRegistration(t.Context(), f.alex, id, valid)
			wantAPIError(t, err, http.StatusBadRequest, "passkey.ceremonyExpired") // used up
		})
	}
	for _, credential := range []string{"", "null", "{}", "[]", `{"id":"a"}`, strings.Repeat("[", 10_000)} {
		id, _, err := f.svc.BeginRegistration(t.Context(), f.alex, "a")
		if err != nil {
			t.Fatal(err)
		}
		_, err = f.svc.FinishRegistration(t.Context(), f.alex, id, []byte(credential))
		wantAPIError(t, err, http.StatusBadRequest, "passkey.registrationFailed")
	}
	if n := len(f.passkeys(t, f.alex)); n != 0 {
		t.Errorf("%d passkeys were stored", n)
	}
}

func TestRegistrationChecksCeremony(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	begin := func() (string, protocol.PublicKeyCredentialCreationOptions) {
		t.Helper()
		id, options, err := f.svc.BeginRegistration(t.Context(), f.alex, "a")
		if err != nil {
			t.Fatal(err)
		}
		return id, options
	}
	wantExpired := func(user *auth.User, id string, credential []byte) {
		t.Helper()
		_, err := f.svc.FinishRegistration(t.Context(), user, id, credential)
		wantAPIError(t, err, http.StatusBadRequest, "passkey.ceremonyExpired")
	}
	a := newAuthenticator(t)

	id, options := begin()
	wantExpired(f.sam, id, a.create(t, options)) // else alex could log in as sam
	id, options = begin()
	f.clock.advance(5 * time.Minute)
	wantExpired(f.alex, id, a.create(t, options))
	loginID, _ := f.beginLogin(t)
	wantExpired(f.alex, loginID, a.create(t, options))
	wantExpired(f.alex, "unknown", a.create(t, options))

	id, options = begin()
	if _, err := f.svc.FinishRegistration(t.Context(), f.alex, id, a.create(t, options)); err != nil {
		t.Fatal(err)
	}
	wantExpired(f.alex, id, a.create(t, options))
	if len(f.passkeys(t, f.alex)) != 1 || len(f.passkeys(t, f.sam)) != 0 {
		t.Error("want exactly one passkey, for alex")
	}
}

func TestSamePasskeyCannotBeRegisteredTwice(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	a, _ := f.addPasskey(t, f.alex, "a")
	for _, user := range []*auth.User{f.alex, f.sam} {
		id, options, err := f.svc.BeginRegistration(t.Context(), user, "b")
		if err != nil {
			t.Fatal(err)
		}
		_, err = f.svc.FinishRegistration(t.Context(), user, id, a.create(t, options))
		wantAPIError(t, err, http.StatusConflict, "passkey.duplicate")
	}
}

func TestLoginRejectsInvalidResponse(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.addPasskey(t, f.sam, "key of sam")
	registered, _ := f.addPasskey(t, f.alex, "a")
	otherKey := newAuthenticator(t).key
	for name, change := range map[string]func(a *authenticator){
		"wrong signature":      func(a *authenticator) { a.key = otherKey },
		"other website":        func(a *authenticator) { a.origin = "https://evil.example" },
		"other relying party":  func(a *authenticator) { a.rpID = "evil.example" },
		"other challenge":      func(a *authenticator) { a.challenge = make([]byte, 32) },
		"user is not verified": func(a *authenticator) { a.flags = userPresent },
		"answer of a creation": func(a *authenticator) { a.clientType = "webauthn.create" },
		"unknown passkey":      func(a *authenticator) { a.id = []byte("unknown credential") },
		"other user":           func(a *authenticator) { a.userHandle = UserHandle(f.sam.ID) },
		"no user":              func(a *authenticator) { a.userHandle = nil },
	} {
		id, options := f.beginLogin(t)
		a := *registered
		valid := a.get(t, options)
		change(&a)
		if _, err := f.svc.FinishLogin(t.Context(), id, "", a.get(t, options)); !errors.Is(err, ErrLoginFailed) {
			t.Errorf("%s: err = %v, want a failed login", name, err)
		}
		if _, err := f.svc.FinishLogin(t.Context(), id, "", valid); !errors.Is(err, ErrLoginFailed) {
			t.Errorf("%s: the ceremony can be used after the failure: %v", name, err)
		}
	}
	for _, credential := range []string{"", "null", "{}", "[]"} {
		id, _ := f.beginLogin(t)
		if _, err := f.svc.FinishLogin(t.Context(), id, "", []byte(credential)); !errors.Is(err, ErrLoginFailed) {
			t.Errorf("%q: err = %v, want a failed login", credential, err)
		}
	}
	if p := f.passkeys(t, f.alex)[0]; p.LastUsedAt != nil {
		t.Error("a failed login changed the passkey")
	}
}

func TestLoginChecksCeremony(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	a, _ := f.addPasskey(t, f.alex, "a")
	finish := func(id string, credential []byte) error {
		_, err := f.svc.FinishLogin(t.Context(), id, "", credential)
		return err
	}
	id, options := f.beginLogin(t)
	credential := a.get(t, options)
	if err := finish(id, credential); err != nil {
		t.Fatal(err)
	}
	if err := finish(id, credential); !errors.Is(err, ErrLoginFailed) {
		t.Errorf("used twice: %v", err)
	}
	id, options = f.beginLogin(t)
	f.clock.advance(5 * time.Minute)
	if err := finish(id, a.get(t, options)); !errors.Is(err, ErrLoginFailed) {
		t.Errorf("expired: %v", err)
	}
	id, creation, err := f.svc.BeginRegistration(t.Context(), f.alex, "b")
	if err != nil {
		t.Fatal(err)
	}
	a.challenge = creation.Challenge
	if err := finish(id, a.get(t, options)); !errors.Is(err, ErrLoginFailed) {
		t.Errorf("ceremony of a registration: %v", err)
	}
}

func TestLoginChecksUser(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	a, _ := f.addPasskey(t, f.alex, "a")
	login := func(username string) error {
		id, options := f.beginLogin(t)
		_, err := f.svc.FinishLogin(t.Context(), id, username, a.get(t, options))
		return err
	}
	for _, username := range []string{"", " alex "} {
		if err := login(username); err != nil {
			t.Errorf("username %q: %v", username, err)
		}
	}
	for _, username := range []string{"sam", "Alex", "unknown"} {
		if err := login(username); !errors.Is(err, ErrLoginFailed) {
			t.Errorf("username %q: err = %v, want a failed login", username, err)
		}
	}
	if err := f.gdb.Model(f.alex).Update("is_active", false).Error; err != nil {
		t.Fatal(err)
	}
	if err := login(""); !errors.Is(err, ErrLoginFailed) {
		t.Errorf("inactive user: err = %v, want a failed login", err)
	}
}

func TestDeletePasskey(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	a, p := f.addPasskey(t, f.alex, "a")
	if err := f.svc.Delete(t.Context(), f.sam.ID, p.ID); !errors.Is(err, apperr.ErrNotFound) {
		t.Errorf("other user: err = %v, want not found", err)
	}
	if len(f.passkeys(t, f.alex)) != 1 {
		t.Fatal("sam deleted the passkey of alex")
	}
	if err := f.svc.Delete(t.Context(), f.alex.ID, p.ID); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.Delete(t.Context(), f.alex.ID, p.ID); !errors.Is(err, apperr.ErrNotFound) {
		t.Errorf("deleted twice: err = %v, want not found", err)
	}
	if _, err := f.login(t, a); !errors.Is(err, ErrLoginFailed) {
		t.Errorf("login with the deleted passkey: %v", err)
	}
}

// A passkey-only user without a passkey could not log in any more.
func TestLastPasskeyStays(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	_, first := f.addPasskey(t, f.alex, "a")
	_, second := f.addPasskey(t, f.alex, "b")
	f.addPasskey(t, f.sam, "key of sam")
	f.enablePasskeyOnly(t, f.alex)
	if err := f.svc.Delete(t.Context(), f.alex.ID, first.ID); err != nil {
		t.Errorf("one of two: %v", err)
	}
	wantAPIError(t, f.svc.Delete(t.Context(), f.alex.ID, second.ID), http.StatusConflict, "passkey.lastPasskey")
	if list := f.passkeys(t, f.alex); len(list) != 1 || list[0].ID != second.ID {
		t.Errorf("passkeys = %+v, want the last one", list)
	}
}

func TestParallelChangesKeepOnePasskey(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	for range 10 {
		_, a := f.addPasskey(t, f.alex, "a")
		_, b := f.addPasskey(t, f.alex, "b")
		var wg sync.WaitGroup
		// Some calls fail; only the result is important.
		wg.Go(func() { _ = f.svc.EnablePasskeyOnly(t.Context(), f.alex.ID, "ip", password) })
		wg.Go(func() { _ = f.svc.Delete(t.Context(), f.alex.ID, a.ID) })
		wg.Go(func() { _ = f.svc.Delete(t.Context(), f.alex.ID, b.ID) })
		wg.Wait()
		if f.passkeyOnly(t, f.alex) && len(f.passkeys(t, f.alex)) == 0 {
			t.Fatal("the user has no password login and no passkey")
		}
		if err := f.gdb.Exec("UPDATE users SET password_login_disabled = false").Error; err != nil {
			t.Fatal(err)
		}
		if err := f.gdb.Exec("DELETE FROM passkeys").Error; err != nil {
			t.Fatal(err)
		}
	}
}

func TestPasskeyOnlyMode(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	enable := func(password string) error {
		return f.svc.EnablePasskeyOnly(t.Context(), f.alex.ID, "ip", password)
	}
	f.addPasskey(t, f.sam, "key of sam")
	wantAPIError(t, enable(password), http.StatusConflict, "passkey.noPasskey")
	a, _ := f.addPasskey(t, f.alex, "a")
	wantAPIError(t, enable("wrong password"), http.StatusBadRequest, "auth.wrongCurrentPassword")
	if f.passkeyOnly(t, f.alex) {
		t.Fatal("a refused call enabled the mode")
	}
	for range 2 { // the second call changes nothing
		if err := enable(password); err != nil {
			t.Fatal(err)
		}
	}
	if !f.passkeyOnly(t, f.alex) || f.passkeyOnly(t, f.sam) {
		t.Error("want the mode only for alex")
	}
	if _, err := f.login(t, a); err != nil {
		t.Errorf("login with the passkey: %v", err)
	}

	var sessions []uint
	for i, user := range []*auth.User{f.alex, f.alex, f.sam} {
		s := auth.Session{TokenHash: string(rune('a' + i)), UserID: user.ID, ExpiresAt: time.Now().Add(time.Hour)}
		if err := f.gdb.Create(&s).Error; err != nil {
			t.Fatal(err)
		}
		sessions = append(sessions, s.ID)
	}
	err := f.svc.DisablePasskeyOnly(t.Context(), f.alex.ID, sessions[0], "short")
	wantAPIError(t, err, http.StatusBadRequest, "auth.passwordTooShort")
	if !f.passkeyOnly(t, f.alex) {
		t.Error("a refused password ended the mode")
	}
	if err := f.svc.DisablePasskeyOnly(t.Context(), f.alex.ID, sessions[0], "a new password"); err != nil {
		t.Fatal(err)
	}
	var left []uint
	if err := f.gdb.Model(&auth.Session{}).Order("id").Pluck("id", &left).Error; err != nil {
		t.Fatal(err)
	}
	if want := []uint{sessions[0], sessions[2]}; f.passkeyOnly(t, f.alex) || !slices.Equal(left, want) {
		t.Errorf("sessions = %v, want %v (own session and sam)", left, want)
	}
	wantAPIError(t, f.svc.DisablePasskeyOnly(t.Context(), f.alex.ID, sessions[0], "another password"),
		http.StatusConflict, "auth.passwordLoginEnabled")
	wantAPIError(t, enable(password), http.StatusBadRequest, "auth.wrongCurrentPassword") // the old one
}

func TestUserHandle(t *testing.T) {
	t.Parallel()
	for _, id := range []uint{1, 256, 1<<63 + 5} {
		if got, ok := UserIDFromHandle(UserHandle(id)); !ok || got != id {
			t.Errorf("%d: %d, %v", id, got, ok)
		}
	}
	for _, handle := range [][]byte{nil, {}, {1}, make([]byte, 8), make([]byte, 9), []byte("123456789")} {
		if id, ok := UserIDFromHandle(handle); ok {
			t.Errorf("%v: user %d, want invalid", handle, id)
		}
	}
}

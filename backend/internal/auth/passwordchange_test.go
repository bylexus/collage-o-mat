package auth

import (
	"errors"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"collageomat/internal/apperr"
)

const (
	testIP      = "192.0.2.1" // the client address of httptest.NewRequest
	newPassword = "new password"
)

// passwordFixture has the user alex with the sessions own and other, and the
// user sam with one session.
type passwordFixture struct {
	*authApp
	changer    *PasswordChanger
	alex, sam  *User
	own, other *Session
	samSession *Session
}

func newPasswordFixture(t *testing.T) *passwordFixture {
	t.Helper()
	app := newAuthApp(t)
	f := &passwordFixture{authApp: app, changer: NewPasswordChanger(app.store, app.limiter)}
	f.alex, f.sam = addUser(t, app.store, "alex"), addUser(t, app.store, "sam")
	_, f.own = addSession(t, app.store, f.alex.ID, time.Hour)
	_, f.other = addSession(t, app.store, f.alex.ID, time.Hour)
	_, f.samSession = addSession(t, app.store, f.sam.ID, time.Hour)
	return f
}

func (f *passwordFixture) change(t *testing.T, current, new string) error {
	t.Helper()
	return f.changer.ChangePassword(t.Context(), f.alex.ID, f.own.ID, testIP, current, new)
}

// wantUnchanged checks that alex has the old password and all sessions.
func (f *passwordFixture) wantUnchanged(t *testing.T) {
	t.Helper()
	if loadUser(t, f.store, f.alex.ID).PasswordHash != f.alex.PasswordHash {
		t.Error("the password was changed")
	}
	wantSessions(t, f.gdb, f.own.ID, f.other.ID, f.samSession.ID)
}

// wantNewPassword checks that alex has newPassword and only the own session,
// and that sam is untouched.
func (f *passwordFixture) wantNewPassword(t *testing.T) {
	t.Helper()
	alex := loadUser(t, f.store, f.alex.ID)
	if !checkPassword(alex.PasswordHash, newPassword) || checkPassword(alex.PasswordHash, testPassword) {
		t.Error("the new password is not active")
	}
	if alex.PasswordLoginDisabled {
		t.Error("the password login is disabled")
	}
	if loadUser(t, f.store, f.sam.ID).PasswordHash != f.sam.PasswordHash {
		t.Error("the password of another user was changed")
	}
	wantSessions(t, f.gdb, f.own.ID, f.samSession.ID)
}

func TestChangePassword(t *testing.T) {
	t.Parallel()
	f := newPasswordFixture(t)
	if err := f.change(t, testPassword, newPassword); err != nil {
		t.Fatal(err)
	}
	f.wantNewPassword(t)
}

func TestChangePasswordRejects(t *testing.T) {
	t.Parallel()
	tooLong := strings.Repeat("a", 73)
	tests := map[string]struct {
		current, new string
		wantKey      string
		wantCounted  bool // the failure counts in the login limiter
	}{
		"wrong current password":     {"wrong password", newPassword, "auth.wrongCurrentPassword", true},
		"empty current password":     {"", newPassword, "auth.wrongCurrentPassword", true},
		"oversized current password": {tooLong, newPassword, "auth.wrongCurrentPassword", false},
		"new password too short":     {testPassword, "short", "auth.passwordTooShort", false},
		"new password too long":      {testPassword, tooLong, "auth.passwordTooLong", false},
		"wrong and too long":         {"wrong password", tooLong, "auth.passwordTooLong", false},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newPasswordFixture(t)
			wantAPIError(t, f.change(t, tt.current, tt.new), http.StatusBadRequest, tt.wantKey)
			f.wantUnchanged(t)
			if counted := len(f.limiter.entries) != 0; counted != tt.wantCounted {
				t.Errorf("failure counted = %v, want %v", counted, tt.wantCounted)
			}
		})
	}
}

// A stolen session must not allow to guess the password without limit: wrong
// current passwords and failed logins have one counter.
func TestChangePasswordSharesCounterWithLogin(t *testing.T) {
	t.Parallel()
	f := newPasswordFixture(t)
	wantStatus(t, f.postLogin("alex", "wrong password", ""), http.StatusUnauthorized)
	wantAPIError(t, f.change(t, "wrong password", newPassword), http.StatusBadRequest, "auth.wrongCurrentPassword")
	err := f.changer.VerifyPassword(t.Context(), f.alex.ID, testIP, "wrong password")
	wantAPIError(t, err, http.StatusBadRequest, "auth.wrongCurrentPassword")

	wantAPIError(t, f.change(t, testPassword, newPassword), http.StatusTooManyRequests, "auth.loginBlocked")
	err = f.changer.VerifyPassword(t.Context(), f.alex.ID, testIP, testPassword)
	wantAPIError(t, err, http.StatusTooManyRequests, "auth.loginBlocked")
	wantStatus(t, f.postLogin("alex", testPassword, ""), http.StatusTooManyRequests)
	f.wantUnchanged(t)
}

func TestChangePasswordOfPasskeyOnlyUser(t *testing.T) {
	t.Parallel()
	f := newPasswordFixture(t)
	setUserColumn(t, f.store, f.alex.ID, "password_login_disabled", true)

	for _, current := range []string{testPassword, "wrong password"} {
		wantAPIError(t, f.change(t, current, newPassword), http.StatusConflict, "auth.passwordLoginDisabled")
	}
	f.wantUnchanged(t)
	if len(f.limiter.entries) != 0 {
		t.Error("the refused change counts as a failed login")
	}
}

func TestVerifyPassword(t *testing.T) {
	t.Parallel()
	f := newPasswordFixture(t)
	if err := f.changer.VerifyPassword(t.Context(), f.alex.ID, testIP, testPassword); err != nil {
		t.Errorf("correct password: %v", err)
	}
	err := f.changer.VerifyPassword(t.Context(), f.alex.ID+100, testIP, testPassword)
	if !errors.Is(err, apperr.ErrNotFound) {
		t.Errorf("unknown user: err = %v, want not found", err)
	}
	// Unlike a password change, the check is allowed in the passkey-only mode.
	setUserColumn(t, f.store, f.alex.ID, "password_login_disabled", true)
	if err := f.changer.VerifyPassword(t.Context(), f.alex.ID, testIP, testPassword); err != nil {
		t.Errorf("passkey-only user: %v", err)
	}
	f.wantUnchanged(t)
}

func TestVerifyPasswordResetsFailures(t *testing.T) {
	t.Parallel()
	f := newPasswordFixture(t)
	verify := func(password string) error {
		return f.changer.VerifyPassword(t.Context(), f.alex.ID, testIP, password)
	}
	for range 2 {
		for range 2 {
			wantAPIError(t, verify("wrong password"), http.StatusBadRequest, "auth.wrongCurrentPassword")
		}
		if err := verify(testPassword); err != nil {
			t.Error(err)
		}
	}
}

func TestEnablePasswordLogin(t *testing.T) {
	t.Parallel()
	f := newPasswordFixture(t)
	enable := func(password string) error {
		return f.changer.EnablePasswordLogin(t.Context(), f.alex.ID, f.own.ID, password)
	}

	// Without the passkey-only mode it would be a password change without the
	// current password.
	wantAPIError(t, enable(newPassword), http.StatusConflict, "auth.passwordLoginEnabled")
	f.wantUnchanged(t)

	setUserColumn(t, f.store, f.alex.ID, "password_login_disabled", true)
	wantAPIError(t, enable("short"), http.StatusBadRequest, "auth.passwordTooShort")
	f.wantUnchanged(t)
	if !loadUser(t, f.store, f.alex.ID).PasswordLoginDisabled {
		t.Error("an invalid password ended the passkey-only mode")
	}

	if err := enable(newPassword); err != nil {
		t.Fatal(err)
	}
	f.wantNewPassword(t)
}

func TestSetPasswordDeletesAllSessionsWithoutKeepID(t *testing.T) {
	t.Parallel()
	f := newPasswordFixture(t)
	if err := f.store.SetPassword(t.Context(), f.alex.ID, 0, "new hash"); err != nil {
		t.Fatal(err)
	}
	wantSessions(t, f.gdb, f.samSession.ID)
	if err := f.store.SetPassword(t.Context(), f.alex.ID+100, 0, "x"); !errors.Is(err, apperr.ErrNotFound) {
		t.Errorf("unknown user: err = %v, want not found", err)
	}
}

func TestVerifyPasswordBlocksParallelRequests(t *testing.T) {
	t.Parallel()
	f := newPasswordFixture(t)
	var checked atomic.Int32
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() {
			err := f.changer.VerifyPassword(t.Context(), f.alex.ID, testIP, "wrong password")
			if !errors.Is(err, apperr.ErrTooManyRequests) {
				checked.Add(1)
			}
		})
	}
	wg.Wait()
	if n := checked.Load(); n != maxLoginFailures {
		t.Errorf("%d passwords were checked, want %d", n, maxLoginFailures)
	}
}

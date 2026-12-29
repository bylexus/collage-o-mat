package admin

import (
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"

	"golang.org/x/crypto/bcrypt"

	"collageomat/internal/auth"
	"collageomat/internal/settings"
)

const newPassword = "a new password"

// unknownUser is an id without a user.
const unknownUser = 4711

func TestUpdateUserProtectsOwnAccount(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.addUser(t, "kim", true) // so that alex is not the last admin
	before := f.state(t)
	tests := map[string]struct {
		upd      auth.UserUpdate
		password string
		wantKey  string
	}{
		"own admin role":  {auth.UserUpdate{IsAdmin: false, IsActive: true}, "", "admin.selfAdmin"},
		"own active flag": {auth.UserUpdate{IsAdmin: true, IsActive: false}, "", "admin.selfActive"},
		"own password":    {auth.UserUpdate{IsAdmin: true, IsActive: true}, newPassword, "admin.selfPassword"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			_, err := f.svc.UpdateUser(t.Context(), f.alex, f.alex, tt.upd, tt.password)
			wantAPIError(t, err, http.StatusConflict, tt.wantKey)
			f.wantState(t, before)
		})
	}
	t.Run("delete", func(t *testing.T) {
		wantAPIError(t, f.svc.DeleteUser(t.Context(), f.alex, f.alex), http.StatusConflict, "admin.selfDelete")
		f.wantState(t, before)
	})
}

func TestUpdateOwnLimitAndLanguage(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.addSession(t, f.alex, "own")
	got, err := f.svc.UpdateUser(t.Context(), f.alex, f.alex, auth.UserUpdate{
		IsAdmin: true, IsActive: true, MaxStorageBytes: new(int64(500)), Language: new("de"),
	}, "")
	if err != nil {
		t.Fatal(err)
	}
	if got.EffectiveMaxStorageBytes != 500 {
		t.Errorf("effective limit = %d, want 500", got.EffectiveMaxStorageBytes)
	}
	u := f.user(t, f.alex)
	if u.MaxStorageBytes == nil || *u.MaxStorageBytes != 500 || u.Language == nil || *u.Language != "de" {
		t.Errorf("user = %+v, want the limit 500 and the language de", u)
	}
	if len(f.sessions(t)) != 1 {
		t.Error("the own session was deleted")
	}
}

// The acting admin can lose the role while the request runs (another admin
// changes the role at the same time).
func TestLastActiveAdminStays(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	inactive := f.addUser(t, "kim", true)
	f.setColumn(t, inactive, "is_active", false)
	f.addData(t, f.alex, "alex") // a refused delete must not remove data
	before := f.state(t)

	for _, upd := range []auth.UserUpdate{{IsActive: true}, {IsAdmin: true}, {}} {
		_, err := f.svc.UpdateUser(t.Context(), inactive, f.alex, upd, "")
		wantAPIError(t, err, http.StatusConflict, "admin.lastAdmin")
	}
	wantAPIError(t, f.svc.DeleteUser(t.Context(), inactive, f.alex), http.StatusConflict, "admin.lastAdmin")
	f.wantState(t, before)

	// With a second active admin it is possible.
	f.setColumn(t, inactive, "is_active", true)
	if _, err := f.svc.UpdateUser(t.Context(), inactive, f.alex, auth.UserUpdate{IsActive: true}, ""); err != nil {
		t.Error(err)
	}
}

func TestAdminsDemoteEachOtherAtTheSameTime(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	kim := f.addUser(t, "kim", true)
	for range 20 {
		var wg sync.WaitGroup
		for actor, other := range map[uint]uint{f.alex: kim, kim: f.alex} {
			// One of the two calls fails; the error does not matter here.
			wg.Go(func() { _, _ = f.svc.UpdateUser(t.Context(), actor, other, auth.UserUpdate{IsActive: true}, "") })
		}
		wg.Wait()
		n, err := f.users.CountActiveAdmins(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if n == 0 {
			t.Fatal("no active admin is left")
		}
		f.setColumn(t, f.alex, "is_admin", true)
		f.setColumn(t, kim, "is_admin", true)
	}
}

func TestUpdateUserEndsSessions(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		upd        auth.UserUpdate
		password   string
		wantLogout bool
	}{
		"deactivate":              {auth.UserUpdate{}, "", true},
		"new password":            {auth.UserUpdate{IsActive: true}, newPassword, true},
		"both":                    {auth.UserUpdate{}, newPassword, true},
		"only role and limit":     {auth.UserUpdate{IsActive: true, IsAdmin: true, MaxStorageBytes: new(int64(1))}, "", false},
		"nothing (repeated call)": {auth.UserUpdate{IsActive: true}, "", false},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newFixture(t)
			f.addSession(t, f.alex, "alex")
			f.addSession(t, f.sam, "sam 1")
			f.addSession(t, f.sam, "sam 2")
			got, err := f.svc.UpdateUser(t.Context(), f.alex, f.sam, tt.upd, tt.password)
			if err != nil {
				t.Fatal(err)
			}
			u := f.user(t, f.sam)
			if u.IsAdmin != tt.upd.IsAdmin || u.IsActive != tt.upd.IsActive || got.IsActive != u.IsActive {
				t.Errorf("user = %+v, result = %+v, want %+v", u, got, tt.upd)
			}
			want := []string{"alex", "sam 1", "sam 2"}
			if tt.wantLogout {
				want = want[:1]
			}
			if sessions := f.sessions(t); !slices.Equal(sessions, want) {
				t.Errorf("sessions = %q, want %q", sessions, want)
			}
		})
	}
}

// The new password is the way back for a user who lost the passkey.
func TestNewPasswordEndsPasskeyOnlyMode(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.setColumn(t, f.sam, "password_login_disabled", true)
	update := func(password string) *auth.User {
		t.Helper()
		if _, err := f.svc.UpdateUser(t.Context(), f.alex, f.sam, auth.UserUpdate{IsActive: true}, password); err != nil {
			t.Fatal(err)
		}
		return f.user(t, f.sam)
	}
	if u := update(""); !u.PasswordLoginDisabled || u.PasswordHash != "old hash" {
		t.Errorf("without a new password: user = %+v, want no change", u)
	}
	u := update(newPassword)
	if u.PasswordLoginDisabled {
		t.Error("the password login is still disabled")
	}
	if err := bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(newPassword)); err != nil {
		t.Errorf("the new password does not match: %v", err)
	}
}

func TestUpdateUserRejectsInvalidValues(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.addSession(t, f.sam, "sam")
	before := f.state(t)
	tests := map[string]struct {
		upd      auth.UserUpdate
		password string
		wantKey  string
	}{
		"short password": {auth.UserUpdate{}, "short", "auth.passwordTooShort"},
		"long password":  {auth.UserUpdate{}, strings.Repeat("a", 73), "auth.passwordTooLong"},
		"negative limit": {auth.UserUpdate{MaxStorageBytes: new(int64(-1))}, "", "admin.maxStorageNegative"},
		"language":       {auth.UserUpdate{Language: new("fr")}, "", "auth.languageInvalid"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			_, err := f.svc.UpdateUser(t.Context(), f.alex, f.sam, tt.upd, tt.password)
			wantAPIError(t, err, http.StatusBadRequest, tt.wantKey)
			f.wantState(t, before)
		})
	}
	_, err := f.svc.UpdateUser(t.Context(), f.alex, unknownUser, auth.UserUpdate{IsActive: true}, "")
	wantNotFound(t, err)
	f.wantState(t, before)
}

func TestCreateUser(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	if _, err := f.settings.Update(t.Context(), settings.Settings{MaxUserStorageBytes: 1000}); err != nil {
		t.Fatal(err)
	}
	got, err := f.svc.CreateUser(t.Context(), auth.User{Username: " kim ", IsAdmin: true, Language: new("de")}, newPassword)
	if err != nil {
		t.Fatal(err)
	}
	if got.Username != "kim" || got.EffectiveMaxStorageBytes != 1000 || got.CollageCount != 0 || got.AvatarVersion != nil {
		t.Errorf("result = %+v", got)
	}
	if u := f.user(t, got.ID); !u.IsActive || !u.IsAdmin || u.MaxStorageBytes != nil || *u.Language != "de" {
		t.Errorf("user = %+v, want an active admin with the default limit", u)
	}

	before := f.state(t)
	_, err = f.svc.CreateUser(t.Context(), auth.User{Username: "kim"}, newPassword)
	wantAPIError(t, err, http.StatusConflict, "admin.usernameTaken")
	f.wantState(t, before)
}

func TestListUsers(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	if _, err := f.settings.Update(t.Context(), settings.Settings{MaxUserStorageBytes: 1 << 20}); err != nil {
		t.Fatal(err)
	}
	f.addData(t, f.sam, "sam")
	f.setColumn(t, f.alex, "max_storage_bytes", 0) // unlimited

	users, err := f.svc.ListUsers(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(users) != 2 || users[0].Username != "alex" || users[1].Username != "sam" {
		t.Fatalf("users = %+v, want alex and sam", users)
	}
	alex, sam := users[0], users[1]
	if alex.CollageCount != 0 || alex.PhotoCount != 0 || alex.UsedStorageBytes != 0 || alex.AvatarVersion != nil ||
		alex.EffectiveMaxStorageBytes != 0 {
		t.Errorf("alex = %+v, want no usage and no limit", alex)
	}
	if sam.CollageCount != 2 || sam.PhotoCount != 2 || sam.AvatarVersion == nil || sam.EffectiveMaxStorageBytes != 1<<20 {
		t.Errorf("sam = %+v, want 2 collages with 2 photos, an avatar and the default limit", sam)
	}

	// The edit dialog shows the same values as the list.
	updated, err := f.svc.UpdateUser(t.Context(), f.alex, f.sam, auth.UserUpdate{IsActive: true}, "")
	if err != nil {
		t.Fatal(err)
	}
	if updated.UsedStorageBytes != sam.UsedStorageBytes || sam.UsedStorageBytes == 0 ||
		updated.CollageCount != 2 || updated.PhotoCount != 2 || *updated.AvatarVersion != *sam.AvatarVersion {
		t.Errorf("after an update = %+v, want the values of the list %+v", updated, sam)
	}
}

func TestDeleteUserRemovesOnlyTheirData(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.addData(t, f.alex, "alex")
	f.addData(t, f.sam, "sam")
	before := f.state(t)

	kim := f.addUser(t, "kim", true)
	f.addData(t, kim, "kim")
	for table, rows := range f.state(t).rows {
		if table != "system_settings" && len(rows) <= len(before.rows[table]) {
			t.Fatalf("test data: kim has no row in %s", table)
		}
	}

	if err := f.svc.DeleteUser(t.Context(), f.alex, kim); err != nil {
		t.Fatal(err)
	}
	f.wantState(t, before)
	wantNotFound(t, f.svc.DeleteUser(t.Context(), f.alex, kim))
}

func TestDeleteUserCanBeRepeatedAfterError(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	before := f.state(t)
	kim := f.addUser(t, "kim", false)
	f.addData(t, kim, "kim")
	exec := func(sql string) {
		t.Helper()
		if err := f.gdb.Exec(sql).Error; err != nil {
			t.Fatal(err)
		}
	}
	exec(`CREATE TRIGGER fail BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT, 'test'); END`)
	if err := f.svc.DeleteUser(t.Context(), f.alex, kim); err == nil {
		t.Fatal("no error")
	}
	// No new collages can appear before the second call.
	if s := f.sessions(t); len(s) != 0 {
		t.Errorf("sessions = %q, want none", s)
	}
	exec(`DROP TRIGGER fail`)
	if err := f.svc.DeleteUser(t.Context(), f.alex, kim); err != nil {
		t.Fatal(err)
	}
	f.wantState(t, before)
}

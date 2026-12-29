package auth

import (
	"errors"
	"net/http"
	"strings"
	"testing"

	"collageomat/internal/apperr"
)

func countUsers(t *testing.T, store *GormStore) int {
	t.Helper()
	users, err := store.ListUsers(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return len(users)
}

func TestCreateUser(t *testing.T) {
	t.Parallel()
	store, _ := newTestStore(t)
	u := &User{Username: "  alex ", IsAdmin: true, MaxStorageBytes: new(int64(0)), Language: new("de")}
	if err := CreateUser(t.Context(), store, u, "secret-password"); err != nil {
		t.Fatal(err)
	}

	got, err := store.FindUserByName(t.Context(), "alex")
	if err != nil {
		t.Fatal(err)
	}
	if got.ID != u.ID || !got.IsAdmin || !got.IsActive || got.PasswordLoginDisabled {
		t.Errorf("stored user = %+v", got)
	}
	// 0 (unlimited) is not the same as NULL (server default).
	if got.MaxStorageBytes == nil || *got.MaxStorageBytes != 0 {
		t.Errorf("storage limit = %v, want 0", got.MaxStorageBytes)
	}
	if got.Language == nil || *got.Language != "de" {
		t.Errorf("language = %v, want de", got.Language)
	}
	if !checkPassword(got.PasswordHash, "secret-password") {
		t.Error("the stored hash does not match the password")
	}
}

func TestCreateUserRejectsDuplicate(t *testing.T) {
	t.Parallel()
	store, _ := newTestStore(t)
	first := addUser(t, store, "alex")

	for _, username := range []string{"alex", "  alex  "} {
		err := CreateUser(t.Context(), store, &User{Username: username, IsAdmin: true}, "other-password")
		wantAPIError(t, err, http.StatusConflict, "admin.usernameTaken")
	}

	if n := countUsers(t, store); n != 1 {
		t.Errorf("%d users, want 1", n)
	}
	got := loadUser(t, store, first.ID)
	if got.IsAdmin || got.PasswordHash != first.PasswordHash {
		t.Error("the existing user was changed")
	}
}

func TestCreateUserRejectsInvalidInput(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		user     User
		password string
		wantKey  string
	}{
		"username":      {User{Username: " "}, testPassword, "auth.usernameEmpty"},
		"password":      {User{Username: "alex"}, "short", "auth.passwordTooShort"},
		"storage limit": {User{Username: "alex", MaxStorageBytes: new(int64(-1))}, testPassword, "admin.maxStorageNegative"},
		"language":      {User{Username: "alex", Language: new("fr")}, testPassword, "auth.languageInvalid"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			store, _ := newTestStore(t)
			err := CreateUser(t.Context(), store, &tt.user, tt.password)
			wantAPIError(t, err, http.StatusBadRequest, tt.wantKey)
			if n := countUsers(t, store); n != 0 {
				t.Errorf("%d users, want none", n)
			}
		})
	}
}

// SQL in a username is plain text: it finds only the user with exactly this
// name and changes nothing.
func TestUsernameIsNotInterpretedAsSQL(t *testing.T) {
	t.Parallel()
	fragments := []string{`' OR '1'='1`, `alex' --`, `"; DROP TABLE users; --`, `%`, `al_x`}
	store, _ := newTestStore(t)
	addUser(t, store, "alex")

	for _, name := range fragments {
		if _, err := store.FindUserByName(t.Context(), name); !errors.Is(err, apperr.ErrNotFound) {
			t.Errorf("find %q: err = %v, want not found", name, err)
		}
	}
	for _, name := range fragments {
		added := addUser(t, store, name)
		got, err := store.FindUserByName(t.Context(), name)
		if err != nil || got.ID != added.ID {
			t.Errorf("find %q after insert: user %v, err %v", name, got, err)
		}
	}
	if n := countUsers(t, store); n != 1+len(fragments) {
		t.Errorf("%d users, want %d", n, 1+len(fragments))
	}
}

func TestValidateMaxStorage(t *testing.T) {
	t.Parallel()
	for _, valid := range []*int64{nil, new(int64(0)), new(int64(1))} {
		if err := ValidateMaxStorage(valid); err != nil {
			t.Errorf("err = %v, want valid", err)
		}
	}
	wantAPIError(t, ValidateMaxStorage(new(int64(-1))), http.StatusBadRequest, "admin.maxStorageNegative")
}

func TestValidateLanguage(t *testing.T) {
	t.Parallel()
	for _, valid := range []*string{nil, new("en"), new("de")} {
		if err := ValidateLanguage(valid); err != nil {
			t.Errorf("err = %v, want valid", err)
		}
	}
	for _, invalid := range []string{"", "EN", "fr", "en,de", "en\x00", strings.Repeat("en", 1000)} {
		wantAPIError(t, ValidateLanguage(&invalid), http.StatusBadRequest, "auth.languageInvalid")
	}
}

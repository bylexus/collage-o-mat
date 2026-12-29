package auth

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"collageomat/internal/httpapi"
	"collageomat/internal/testdb"
)

// testPassword is the password of the users of addUser.
const testPassword = "correct horse"

func newTestStore(t *testing.T) (*GormStore, *gorm.DB) {
	t.Helper()
	gdb := testdb.Open(t, &User{}, &Session{})
	return NewGormStore(gdb), gdb
}

// addUser inserts an active user with testPassword. It uses the minimum
// bcrypt cost, because the production cost is slow with the race detector.
func addUser(t *testing.T, store *GormStore, username string) *User {
	t.Helper()
	hash, err := bcrypt.GenerateFromPassword([]byte(testPassword), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	u := &User{Username: username, PasswordHash: string(hash), IsActive: true}
	if err := store.insertUser(t.Context(), u); err != nil {
		t.Fatal(err)
	}
	return u
}

// setUserColumn changes one column of the user directly.
func setUserColumn(t *testing.T, store *GormStore, id uint, column string, value any) {
	t.Helper()
	if err := store.updateUser(t.Context(), id, map[string]any{column: value}); err != nil {
		t.Fatal(err)
	}
}

func loadUser(t *testing.T, store *GormStore, id uint) *User {
	t.Helper()
	u, err := store.FindUser(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

// addSession inserts a session of the user that expires after validFor and
// returns the raw cookie token and the row.
func addSession(t *testing.T, store *GormStore, userID uint, validFor time.Duration) (string, *Session) {
	t.Helper()
	raw, hash, err := newToken()
	if err != nil {
		t.Fatal(err)
	}
	sess := &Session{TokenHash: hash, UserID: userID, ExpiresAt: time.Now().UTC().Add(validFor)}
	if err := store.insertSession(t.Context(), sess); err != nil {
		t.Fatal(err)
	}
	return raw, sess
}

// sessionIDs returns the ids of all stored sessions, oldest first.
func sessionIDs(t *testing.T, gdb *gorm.DB) []uint {
	t.Helper()
	var ids []uint
	if err := gdb.Model(&Session{}).Order("id").Pluck("id", &ids).Error; err != nil {
		t.Fatal(err)
	}
	return ids
}

// wantAPIError checks the HTTP status and the error key that the client gets
// for err.
func wantAPIError(t *testing.T, err error, status int, key string) {
	t.Helper()
	if err == nil {
		t.Errorf("no error, want %d %s", status, key)
		return
	}
	rec := httptest.NewRecorder()
	httpapi.WriteServiceError(rec, err)
	wantErrorResponse(t, rec, status, key)
}

func wantErrorResponse(t *testing.T, rec *httptest.ResponseRecorder, status int, key string) {
	t.Helper()
	var body httpapi.ErrorResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Errorf("body %q is no JSON: %v", rec.Body, err)
	}
	if rec.Code != status || body.ErrorKey != key {
		t.Errorf("response = %d %q, want %d %q", rec.Code, body.ErrorKey, status, key)
	}
}

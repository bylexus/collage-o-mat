package auth

import (
	"net/http"
	"strings"
	"testing"

	"golang.org/x/crypto/bcrypt"
)

// The minimum counts characters, the maximum counts bytes (limit of bcrypt).
func TestValidatePassword(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		password string
		wantKey  string // "" = valid
	}{
		"empty":                     {"", "auth.passwordTooShort"},
		"7 characters":              {"1234567", "auth.passwordTooShort"},
		"7 characters with 2 bytes": {strings.Repeat("ä", 7), "auth.passwordTooShort"},
		"8 characters":              {"12345678", ""},
		"72 bytes":                  {strings.Repeat("a", 72), ""},
		"73 bytes":                  {strings.Repeat("a", 73), "auth.passwordTooLong"},
		"36 characters, 72 bytes":   {strings.Repeat("ä", 36), ""},
		"37 characters, 74 bytes":   {strings.Repeat("ä", 37), "auth.passwordTooLong"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			err := ValidatePassword(tt.password)
			if tt.wantKey != "" {
				wantAPIError(t, err, http.StatusBadRequest, tt.wantKey)
			} else if err != nil {
				t.Errorf("err = %v, want valid", err)
			}
		})
	}
}

func TestHashPassword(t *testing.T) {
	t.Parallel()
	// Everything after a NUL byte must count too.
	const password = "pass\x00word-A"
	hash, err := HashPassword(password)
	if err != nil {
		t.Fatal(err)
	}
	second, err := HashPassword(password)
	if err != nil {
		t.Fatal(err)
	}

	if hash == second {
		t.Error("two hashes of the same password are equal, want a random salt")
	}
	if cost, err := bcrypt.Cost([]byte(hash)); err != nil || cost < bcrypt.DefaultCost {
		t.Errorf("bcrypt cost = %d (err %v), want at least %d", cost, err, bcrypt.DefaultCost)
	}
	if !checkPassword(hash, password) || !checkPassword(second, password) {
		t.Error("the correct password is rejected")
	}
	for _, wrong := range []string{"", "pass", "pass\x00word-B", "PASS\x00WORD-A", password + " "} {
		if checkPassword(hash, wrong) {
			t.Errorf("password %q is accepted", wrong)
		}
	}
}

func TestHashPasswordRejectsInvalidPassword(t *testing.T) {
	t.Parallel()
	hash, err := HashPassword("short")
	wantAPIError(t, err, http.StatusBadRequest, "auth.passwordTooShort")
	if hash != "" {
		t.Errorf("hash = %q, want none", hash)
	}
}

func TestCheckPasswordRejectsUnusableHash(t *testing.T) {
	t.Parallel()
	for _, hash := range []string{"", "plain text", "$2a$10$"} {
		if checkPassword(hash, "") || checkPassword(hash, hash) {
			t.Errorf("hash %q accepts a password", hash)
		}
	}
}

func TestNormalizeUsername(t *testing.T) {
	t.Parallel()
	max := strings.Repeat("ü", 64)
	tests := map[string]struct {
		in, want string
		wantKey  string // "" = valid
	}{
		"trimmed":                   {in: " \talex\n", want: "alex"},
		"64 characters":             {in: max, want: max},
		"64 characters and spaces":  {in: "  " + max + "  ", want: max},
		"65 characters":             {in: max + "x", wantKey: "auth.usernameTooLong"},
		"empty":                     {in: "", wantKey: "auth.usernameEmpty"},
		"only white space":          {in: " \t\u00a0\n", wantKey: "auth.usernameEmpty"},
		"inner spaces are not lost": {in: "a  b", want: "a  b"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			got, err := NormalizeUsername(tt.in)
			if got != tt.want {
				t.Errorf("username = %q, want %q", got, tt.want)
			}
			if tt.wantKey != "" {
				wantAPIError(t, err, http.StatusBadRequest, tt.wantKey)
			} else if err != nil {
				t.Errorf("err = %v, want valid", err)
			}
		})
	}
}

package config

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// fromEnv calls FromEnv with only the given COLLAGEOMAT_* variables (names
// without the prefix). The tests are not parallel, because the environment
// is global.
func fromEnv(t *testing.T, env map[string]string) (Config, error) {
	t.Helper()
	const prefix = "COLLAGEOMAT_"
	for _, entry := range os.Environ() {
		if name, _, _ := strings.Cut(entry, "="); strings.HasPrefix(name, prefix) {
			t.Setenv(name, "")
		}
	}
	for name, value := range env {
		t.Setenv(prefix+name, value)
	}
	return FromEnv()
}

func TestFromEnvDefaults(t *testing.T) {
	cfg, err := fromEnv(t, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := Config{
		Listen: ":8080", DataDir: "./data", CookieSecure: true, CookieName: "collageomat_session", ImportChunkMB: 2,
	}
	if cfg != want {
		t.Errorf("config = %+v, want %+v", cfg, want)
	}
	rp := cfg.RelyingParty()
	if !rp.DevDefault || rp.ID != "localhost" ||
		!slices.Equal(rp.Origins, []string{"http://localhost:4200", "http://localhost:8080"}) {
		t.Errorf("relying party = %+v, want localhost", rp)
	}
}

func TestFromEnvValues(t *testing.T) {
	cfg, err := fromEnv(t, map[string]string{
		"LISTEN": "127.0.0.1:9000", "DATA_DIR": "/srv/data", "SECRET": "s3cret", "COOKIE_SECURE": "false",
		"COOKIE_NAME": "other", "PUBLIC_URL": " HTTPS://Photos.Example.com:8443/ ", "WEBAUTHN_RP_ID": "Example.com",
		"IMPORT_CHUNK_MB": "100",
	})
	if err != nil {
		t.Fatal(err)
	}
	want := Config{
		Listen: "127.0.0.1:9000", DataDir: "/srv/data", Secret: "s3cret", CookieSecure: false, CookieName: "other",
		PublicURL: "https://photos.example.com:8443", WebAuthnRPID: "example.com", ImportChunkMB: 100,
	}
	if cfg != want {
		t.Errorf("config = %+v, want %+v", cfg, want)
	}
}

func TestFromEnvRejectsInvalidValue(t *testing.T) {
	tests := map[string][]string{
		"COOKIE_SECURE":   {"yes", "2", "false "},
		"COOKIE_NAME":     {"a b", "a;b", "a=b", "a\nb", "ä"},
		"IMPORT_CHUNK_MB": {"0", "-1", "101", "1.5", "2MB", "99999999999999999999"},
		"PUBLIC_URL": {
			"photos.example.com", "//photos.example.com", "ftp://photos.example.com", "javascript:alert(1)",
			"https://", "https://:443", "https://user:pw@example.com", "https://example.com/app",
			"https://example.com?", "https://example.com?a=b", "https://example.com#", "https://exa mple.com",
		},
	}
	for name, values := range tests {
		for _, value := range values {
			t.Run(name+" "+value, func(t *testing.T) {
				if cfg, err := fromEnv(t, map[string]string{name: value}); err == nil {
					t.Errorf("no error, config = %+v", cfg)
				}
			})
		}
	}
}

// The RP ID decides which sites can use the passkeys: only the own host or a
// real parent domain of it is allowed.
func TestRelyingPartyID(t *testing.T) {
	tests := []struct {
		name, publicURL, rpID string
		want                  string // "" = invalid
	}{
		{"default is the host", "https://photos.example.com:8443", "", "photos.example.com"},
		{"host", "https://photos.example.com", "photos.example.com", "photos.example.com"},
		{"parent domain", "https://photos.example.com", "example.com", "example.com"},
		{"upper case", "https://photos.example.com", "EXAMPLE.com", "example.com"},
		{"single label host", "http://nas:8080", "nas", "nas"},
		{"IP equal to the host", "http://192.0.2.1", "192.0.2.1", "192.0.2.1"},

		{"no public URL", "", "example.com", ""},
		{"other domain", "https://photos.example.com", "example.org", ""},
		{"subdomain", "https://example.com", "photos.example.com", ""},
		{"top level domain", "https://photos.example.com", "com", ""},
		{"suffix without dot", "https://photos.badexample.com", "example.com", ""},
		{"part of an IP", "http://192.0.2.1", "2.1", ""},
		{"other IP", "http://192.0.2.1", "192.0.2.2", ""},
		{"leading dot", "https://photos.example.com", ".example.com", ""},
		{"trailing dot", "https://photos.example.com", "example.com.", ""},
		{"scheme", "https://photos.example.com", "https://example.com", ""},
		{"port", "https://photos.example.com:8443", "example.com:8443", ""},
		{"line break", "https://photos.example.com", "example.com\nexample.com", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg, err := fromEnv(t, map[string]string{"PUBLIC_URL": tt.publicURL, "WEBAUTHN_RP_ID": tt.rpID})
			if tt.want == "" {
				if err == nil {
					t.Errorf("no error, relying party = %+v", cfg.RelyingParty())
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			rp := cfg.RelyingParty()
			if rp.ID != tt.want || rp.DevDefault || !slices.Equal(rp.Origins, []string{tt.publicURL}) {
				t.Errorf("relying party = %+v, want ID %q and origin %q", rp, tt.want, tt.publicURL)
			}
		})
	}
}

func TestRequireSecret(t *testing.T) {
	cfg, err := fromEnv(t, nil)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.RequireSecret() == nil {
		t.Error("no error for a missing secret")
	}
	cfg.Secret = "x"
	if err := cfg.RequireSecret(); err != nil {
		t.Error(err)
	}
}

func TestEnsureDataDir(t *testing.T) {
	cfg := Config{DataDir: filepath.Join(t.TempDir(), "a", "b")}
	for range 2 { // the second call finds the directory
		if err := cfg.EnsureDataDir(); err != nil {
			t.Fatal(err)
		}
	}
	info, err := os.Stat(cfg.DataDir)
	if err != nil {
		t.Fatal(err)
	}
	if perm := info.Mode().Perm(); perm&0o007 != 0 {
		t.Errorf("mode = %v, want no access for others", perm)
	}
}

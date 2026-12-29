// Package config reads the COLLAGEOMAT_* environment variables.
package config

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

const (
	// dbFileName is the name of the SQLite file inside the data directory.
	dbFileName = "collageomat.db"
	// photosDirName is the name of the photo directory inside the data
	// directory.
	photosDirName = "photos"
	// thumbnailsDirName is the name of the collage thumbnail directory
	// inside the data directory.
	thumbnailsDirName = "thumbs"
	// tempDirName is the name of the directory of temporary files inside the
	// data directory.
	tempDirName = "tmp"
	// DefaultCookieName is the session cookie name if COLLAGEOMAT_COOKIE_NAME is not set.
	DefaultCookieName = "collageomat_session"
	// DefaultImportChunkMB is the chunk size of the package import in MiB if
	// COLLAGEOMAT_IMPORT_CHUNK_MB is not set.
	DefaultImportChunkMB = 2
	// maxImportChunkMB is the maximum of COLLAGEOMAT_IMPORT_CHUNK_MB.
	maxImportChunkMB = 100
)

// Config holds the runtime configuration of the server.
type Config struct {
	Listen       string // COLLAGEOMAT_LISTEN
	DataDir      string // COLLAGEOMAT_DATA_DIR
	Secret       string // COLLAGEOMAT_SECRET
	CookieSecure bool   // COLLAGEOMAT_COOKIE_SECURE
	CookieName   string // COLLAGEOMAT_COOKIE_NAME
	// PublicURL is the normalized public URL of the server
	// (scheme://host[:port], lower case, no trailing slash), or "" if
	// COLLAGEOMAT_PUBLIC_URL is not set. See RelyingParty.
	PublicURL string // COLLAGEOMAT_PUBLIC_URL
	// WebAuthnRPID is the validated RP ID of the passkeys (lower case): the
	// host of PublicURL or a parent domain of it, or "" if
	// COLLAGEOMAT_WEBAUTHN_RP_ID is not set. See RelyingParty.
	WebAuthnRPID string // COLLAGEOMAT_WEBAUTHN_RP_ID
	// ImportChunkMB is the size of the chunks in MiB (1 to 100) in which the
	// browser uploads a collage package.
	ImportChunkMB int // COLLAGEOMAT_IMPORT_CHUNK_MB
}

// devRPID and devOrigins are the WebAuthn relying party values if
// COLLAGEOMAT_PUBLIC_URL is not set: the Angular dev server and the Go
// server on localhost.
var (
	devRPID    = "localhost"
	devOrigins = []string{"http://localhost:4200", "http://localhost:8080"}
)

// RelyingParty holds the WebAuthn relying party values (passkeys).
type RelyingParty struct {
	// ID is the RP ID: the host name the passkeys are bound to.
	ID string
	// Origins are the allowed origins (scheme://host[:port]) of the
	// WebAuthn ceremonies.
	Origins []string
	// DevDefault is true if COLLAGEOMAT_PUBLIC_URL is not set and the dev
	// default (localhost) applies.
	DevDefault bool
}

// FromEnv reads the configuration from the environment and applies defaults.
// It does not require COLLAGEOMAT_SECRET; commands that need it call
// RequireSecret.
func FromEnv() (Config, error) {
	cfg := Config{
		Listen:       envOr("COLLAGEOMAT_LISTEN", ":8080"),
		DataDir:      envOr("COLLAGEOMAT_DATA_DIR", "./data"),
		Secret:       os.Getenv("COLLAGEOMAT_SECRET"),
		CookieSecure: true,
		CookieName:   envOr("COLLAGEOMAT_COOKIE_NAME", DefaultCookieName),

		ImportChunkMB: DefaultImportChunkMB,
	}
	if err := validCookieName(cfg.CookieName); err != nil {
		return Config{}, err
	}
	if v := os.Getenv("COLLAGEOMAT_COOKIE_SECURE"); v != "" {
		b, err := strconv.ParseBool(v)
		if err != nil {
			return Config{}, fmt.Errorf("COLLAGEOMAT_COOKIE_SECURE: invalid boolean %q", v)
		}
		cfg.CookieSecure = b
	}
	if v := strings.TrimSpace(os.Getenv("COLLAGEOMAT_PUBLIC_URL")); v != "" {
		publicURL, err := normalizePublicURL(v)
		if err != nil {
			return Config{}, fmt.Errorf("COLLAGEOMAT_PUBLIC_URL: %w", err)
		}
		cfg.PublicURL = publicURL
	}
	if v := strings.TrimSpace(os.Getenv("COLLAGEOMAT_WEBAUTHN_RP_ID")); v != "" {
		rpID := strings.ToLower(v)
		if err := validRPID(rpID, cfg.PublicURL); err != nil {
			return Config{}, fmt.Errorf("COLLAGEOMAT_WEBAUTHN_RP_ID: %w", err)
		}
		cfg.WebAuthnRPID = rpID
	}
	if v := os.Getenv("COLLAGEOMAT_IMPORT_CHUNK_MB"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > maxImportChunkMB {
			return Config{}, fmt.Errorf("COLLAGEOMAT_IMPORT_CHUNK_MB: %q must be a whole number from 1 to %d", v, maxImportChunkMB)
		}
		cfg.ImportChunkMB = n
	}
	return cfg, nil
}

// RelyingParty returns the WebAuthn relying party values: RP ID =
// WebAuthnRPID (default: host name of PublicURL) and origin = PublicURL, or
// the dev default (RP ID localhost, origins http://localhost:4200 and
// http://localhost:8080) if PublicURL is empty.
func (c Config) RelyingParty() RelyingParty {
	if c.PublicURL == "" {
		return RelyingParty{ID: devRPID, Origins: append([]string(nil), devOrigins...), DevDefault: true}
	}
	// PublicURL was validated by FromEnv.
	u, err := url.Parse(c.PublicURL)
	if err != nil {
		return RelyingParty{}
	}
	id := c.WebAuthnRPID
	if id == "" {
		id = u.Hostname()
	}
	return RelyingParty{ID: id, Origins: []string{c.PublicURL}}
}

// hostNamePattern matches a plain host name in lower case: labels without
// scheme, port, path or leading and trailing dot.
var hostNamePattern = regexp.MustCompile(`^[a-z0-9_-]+(\.[a-z0-9_-]+)*$`)

// validRPID checks that rpID (lower case) is the host of publicURL or a parent
// domain of it. A parent domain must have at least 2 labels, so that a top
// level domain such as "com" is not accepted.
func validRPID(rpID, publicURL string) error {
	if publicURL == "" {
		return errors.New("needs COLLAGEOMAT_PUBLIC_URL")
	}
	u, err := url.Parse(publicURL)
	if err != nil {
		return fmt.Errorf("invalid public URL %q", publicURL)
	}
	host := u.Hostname()
	if rpID == host {
		return nil
	}
	if !hostNamePattern.MatchString(rpID) {
		return fmt.Errorf("%q: must be a plain host name (no scheme, port, path, leading or trailing dot)", rpID)
	}
	if net.ParseIP(rpID) != nil || net.ParseIP(host) != nil {
		return fmt.Errorf("%q: an IP address is only allowed if it is equal to the host of COLLAGEOMAT_PUBLIC_URL (%q)", rpID, host)
	}
	if !strings.Contains(rpID, ".") {
		return fmt.Errorf("%q: a single label is only allowed if it is equal to the host of COLLAGEOMAT_PUBLIC_URL (%q)", rpID, host)
	}
	if !strings.HasSuffix(host, "."+rpID) {
		return fmt.Errorf("%q: must be the host of COLLAGEOMAT_PUBLIC_URL (%q) or a parent domain of it", rpID, host)
	}
	return nil
}

// normalizePublicURL checks that raw is an absolute http or https URL with a
// host and without user info, path (other than "/"), query or fragment. It
// returns scheme://host[:port] in lower case.
func normalizePublicURL(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return "", fmt.Errorf("invalid URL %q", raw)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", fmt.Errorf("%q: scheme must be http or https", raw)
	}
	if u.Hostname() == "" {
		return "", fmt.Errorf("%q: host is missing", raw)
	}
	if u.User != nil {
		return "", fmt.Errorf("%q: user info is not allowed", raw)
	}
	if u.Path != "" && u.Path != "/" {
		return "", fmt.Errorf("%q: path is not allowed (use scheme://host[:port])", raw)
	}
	if u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || strings.Contains(raw, "#") {
		return "", fmt.Errorf("%q: query and fragment are not allowed", raw)
	}
	return scheme + "://" + strings.ToLower(u.Host), nil
}

// RequireSecret returns an error if COLLAGEOMAT_SECRET is not set.
func (c Config) RequireSecret() error {
	if c.Secret == "" {
		return errors.New("COLLAGEOMAT_SECRET is not set: the server needs a secret to encrypt connector API keys " +
			"(set it to any long random string and keep it; changing it makes stored API keys unreadable)")
	}
	return nil
}

// EnsureDataDir creates the data directory if it does not exist.
func (c Config) EnsureDataDir() error {
	if err := os.MkdirAll(c.DataDir, 0o750); err != nil {
		return fmt.Errorf("create data dir %q: %w", c.DataDir, err)
	}
	return nil
}

// DBPath returns the path of the SQLite database file.
func (c Config) DBPath() string {
	return filepath.Join(c.DataDir, dbFileName)
}

// PhotosDir returns the directory of the imported photo files.
func (c Config) PhotosDir() string {
	return filepath.Join(c.DataDir, photosDirName)
}

// ThumbnailsDir returns the directory of the collage thumbnail files.
func (c Config) ThumbnailsDir() string {
	return filepath.Join(c.DataDir, thumbnailsDirName)
}

// TempDir returns the directory of temporary files (uploaded collage
// packages).
func (c Config) TempDir() string {
	return filepath.Join(c.DataDir, tempDirName)
}

// validCookieName checks that name is a valid cookie name (an RFC 6265 token).
func validCookieName(name string) error {
	if err := (&http.Cookie{Name: name}).Valid(); err != nil {
		return fmt.Errorf("COLLAGEOMAT_COOKIE_NAME: invalid cookie name %q", name)
	}
	return nil
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

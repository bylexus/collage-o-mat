//go:build desktop

package main

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

const (
	// appDirName is the name of the data dir inside the OS config dir.
	appDirName = "Collage-o-mat"
	// secretFileName is the name of the secret file inside the data dir.
	secretFileName = "secret"
	// secretBytes is the number of random bytes of a new secret.
	secretBytes = 32
)

// dataDir returns the data dir and creates it if needed:
// COLLAGEOMAT_DATA_DIR if set, else <os.UserConfigDir()>/Collage-o-mat.
func dataDir() (string, error) {
	dir := os.Getenv("COLLAGEOMAT_DATA_DIR")
	if dir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			return "", fmt.Errorf("find user config dir: %w", err)
		}
		dir = filepath.Join(base, appDirName)
	}
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return "", fmt.Errorf("create data dir %q: %w", dir, err)
	}
	return dir, nil
}

// loadOrCreateSecret returns the secret from <dataDir>/secret. If the file
// does not exist, it creates it (mode 0600) with 32 random bytes
// (base64url). An empty file is an error.
func loadOrCreateSecret(dataDir string) (string, error) {
	path := filepath.Join(dataDir, secretFileName)
	secret, err := readSecret(path)
	if !errors.Is(err, fs.ErrNotExist) {
		return secret, err
	}

	b := make([]byte, secretBytes)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("generate secret: %w", err)
	}
	secret = base64.RawURLEncoding.EncodeToString(b)

	// O_EXCL: if another process created the file in the meantime, use its
	// secret.
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, fs.ErrExist) {
		return readSecret(path)
	}
	if err != nil {
		return "", fmt.Errorf("create secret file %q: %w", path, err)
	}
	_, werr := f.WriteString(secret + "\n")
	cerr := f.Close()
	if err := errors.Join(werr, cerr); err != nil {
		_ = os.Remove(path)
		return "", fmt.Errorf("write secret file %q: %w", path, err)
	}
	return secret, nil
}

// readSecret reads and trims the secret file. A missing file gives an
// error that wraps fs.ErrNotExist.
func readSecret(path string) (string, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
		return "", fmt.Errorf("read secret file %q: %w", path, err)
	}
	secret := strings.TrimSpace(string(b))
	if secret == "" {
		return "", fmt.Errorf("secret file %q is empty (delete it to create a new secret; "+
			"stored connector API keys then become unreadable)", path)
	}
	return secret, nil
}

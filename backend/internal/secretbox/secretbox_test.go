package secretbox

import (
	"bytes"
	"encoding/base64"
	"strings"
	"testing"
)

func newBox(t *testing.T, secret string) *Box {
	t.Helper()
	box, err := New(secret)
	if err != nil {
		t.Fatal(err)
	}
	return box
}

func encrypt(t *testing.T, box *Box, plaintext []byte) string {
	t.Helper()
	encoded, err := box.Encrypt(plaintext)
	if err != nil {
		t.Fatal(err)
	}
	return encoded
}

func TestRoundTrip(t *testing.T) {
	t.Parallel()
	tests := map[string][]byte{
		"text":   []byte(`{"apiKey":"geheim-äöü"}`),
		"empty":  {},
		"binary": {0, 0xff, 0, 0x80},
		"large":  bytes.Repeat([]byte("x"), 1<<20),
	}
	for name, plaintext := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			encoded := encrypt(t, newBox(t, "secret"), plaintext)
			// A new Box: the data must be readable after a restart.
			got, err := newBox(t, "secret").Decrypt(encoded)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(got, plaintext) {
				t.Error("the decrypted data is different")
			}
		})
	}
}

func TestEncryptHidesPlaintext(t *testing.T) {
	t.Parallel()
	box := newBox(t, "secret")
	plaintext := []byte("my api key")
	first, second := encrypt(t, box, plaintext), encrypt(t, box, plaintext)

	if first == second {
		t.Error("the same text gives the same data twice, want a random nonce")
	}
	sealed, err := base64.StdEncoding.DecodeString(first)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed, plaintext) {
		t.Error("the data contains the plain text")
	}
}

func TestDecryptRejectsWrongSecret(t *testing.T) {
	t.Parallel()
	encoded := encrypt(t, newBox(t, "secret"), []byte("data"))
	for _, secret := range []string{"Secret", "secret ", "x"} {
		if got, err := newBox(t, secret).Decrypt(encoded); err == nil {
			t.Errorf("secret %q: decrypted to %q, want an error", secret, got)
		}
	}
}

// A change of any byte (nonce, ciphertext or authentication tag) is detected.
func TestDecryptRejectsChangedData(t *testing.T) {
	t.Parallel()
	box := newBox(t, "secret")
	sealed, err := base64.StdEncoding.DecodeString(encrypt(t, box, []byte("data")))
	if err != nil {
		t.Fatal(err)
	}
	for i := range sealed {
		changed := bytes.Clone(sealed)
		changed[i] ^= 1
		if _, err := box.Decrypt(base64.StdEncoding.EncodeToString(changed)); err == nil {
			t.Errorf("change of byte %d is not detected", i)
		}
	}
}

func TestDecryptRejectsInvalidData(t *testing.T) {
	t.Parallel()
	box := newBox(t, "secret")
	sealed, err := base64.StdEncoding.DecodeString(encrypt(t, box, nil))
	if err != nil {
		t.Fatal(err)
	}
	encode := base64.StdEncoding.EncodeToString
	tests := map[string]string{
		"empty":            "",
		"no base64":        "not base64!",
		"plain JSON":       `{"apiKey":"x"}`,
		"only a nonce":     encode(sealed[:12]),
		"one byte missing": encode(sealed[:len(sealed)-1]),
		"one byte more":    encode(append(bytes.Clone(sealed), 0)),
		"NUL bytes":        strings.Repeat("\x00", 64),
	}
	for name, encoded := range tests {
		if _, err := box.Decrypt(encoded); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

func TestNewRejectsEmptySecret(t *testing.T) {
	t.Parallel()
	if _, err := New(""); err == nil {
		t.Error("no error for an empty secret")
	}
}

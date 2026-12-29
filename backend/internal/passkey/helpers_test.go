package passkey

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/protocol/webauthncbor"
	"github.com/go-webauthn/webauthn/protocol/webauthncose"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"collageomat/internal/auth"
	"collageomat/internal/db"
	"collageomat/internal/httpapi"
	"collageomat/internal/testdb"
)

const (
	rpID     = "collages.example.com"
	origin   = "https://collages.example.com"
	password = "correct horse"
)

// clock is a time that a test can move.
type clock struct{ offset atomic.Int64 }

func (c *clock) now() time.Time          { return time.Now().Add(time.Duration(c.offset.Load())) }
func (c *clock) advance(d time.Duration) { c.offset.Add(int64(d)) }

type fixture struct {
	svc       *Service
	gdb       *gorm.DB
	limiter   *auth.LoginLimiter
	clock     *clock
	alex, sam *auth.User // with password
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	f := &fixture{gdb: testdb.Open(t, &auth.User{}, &auth.Session{}, &Passkey{}), clock: &clock{}}
	wa, err := NewWebAuthn(rpID, []string{origin})
	if err != nil {
		t.Fatal(err)
	}
	f.limiter = auth.NewLoginLimiter(f.clock.now)
	passwords := auth.NewPasswordChanger(auth.NewGormStore(f.gdb), f.limiter)
	f.svc = NewService(NewGormStore(f.gdb), passwords, db.NewTransactor(f.gdb), wa, f.clock.now)
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	for name, user := range map[string]**auth.User{"alex": &f.alex, "sam": &f.sam} {
		*user = &auth.User{Username: name, PasswordHash: string(hash), IsActive: true}
		if err := f.gdb.Create(*user).Error; err != nil {
			t.Fatal(err)
		}
	}
	return f
}

// addPasskey registers a passkey for the user.
func (f *fixture) addPasskey(t *testing.T, user *auth.User, name string) (*authenticator, *Passkey) {
	t.Helper()
	id, options, err := f.svc.BeginRegistration(t.Context(), user, name)
	if err != nil {
		t.Fatal(err)
	}
	a := newAuthenticator(t)
	p, err := f.svc.FinishRegistration(t.Context(), user, id, a.create(t, options))
	if err != nil {
		t.Fatal(err)
	}
	return a, p
}

func (f *fixture) beginLogin(t *testing.T) (string, protocol.PublicKeyCredentialRequestOptions) {
	t.Helper()
	id, options, err := f.svc.BeginLogin()
	if err != nil {
		t.Fatal(err)
	}
	return id, options
}

func (f *fixture) login(t *testing.T, a *authenticator) (*auth.User, error) {
	t.Helper()
	id, options := f.beginLogin(t)
	return f.svc.FinishLogin(t.Context(), id, "", a.get(t, options))
}

func (f *fixture) passkeys(t *testing.T, user *auth.User) []Passkey {
	t.Helper()
	list, err := f.svc.List(t.Context(), user.ID)
	if err != nil {
		t.Fatal(err)
	}
	return list
}

func (f *fixture) passkeyOnly(t *testing.T, user *auth.User) bool {
	t.Helper()
	disabled, err := f.svc.store.PasswordLoginDisabled(t.Context(), user.ID)
	if err != nil {
		t.Fatal(err)
	}
	return disabled
}

func (f *fixture) enablePasskeyOnly(t *testing.T, user *auth.User) {
	t.Helper()
	if err := f.svc.EnablePasskeyOnly(t.Context(), user.ID, "ip", password); err != nil {
		t.Fatal(err)
	}
}

// Flags of the authenticator data.
const (
	userPresent  = 0x01
	userVerified = 0x04
	hasKey       = 0x40
)

// authenticator makes the answers of a browser with a passkey. A test changes
// the fields to make a wrong answer.
type authenticator struct {
	key          *ecdsa.PrivateKey
	id           []byte
	userHandle   []byte
	signCount    uint32
	flags        byte
	origin, rpID string
	challenge    []byte // instead of the one of the options
	clientType   string // instead of webauthn.create or webauthn.get
}

func newAuthenticator(t *testing.T) *authenticator {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	id := make([]byte, 16)
	_, _ = rand.Read(id)
	return &authenticator{key: key, id: id, signCount: 1, flags: userPresent | userVerified, origin: origin, rpID: rpID}
}

// create is navigator.credentials.create() in the browser.
func (a *authenticator) create(t *testing.T, options protocol.PublicKeyCredentialCreationOptions) []byte {
	t.Helper()
	var handle protocol.URLEncodedBase64
	if err := json.Unmarshal(toJSON(t, options.User.ID), &handle); err != nil {
		t.Fatal(err)
	}
	a.userHandle = handle
	point, err := a.key.PublicKey.Bytes() // 4, x, y
	if err != nil {
		t.Fatal(err)
	}
	publicKey, err := webauthncbor.Marshal(webauthncose.EC2PublicKeyData{
		PublicKeyData: webauthncose.PublicKeyData{
			KeyType: int64(webauthncose.EllipticKey), Algorithm: int64(webauthncose.AlgES256),
		},
		Curve: int64(webauthncose.P256), XCoord: point[1:33], YCoord: point[33:],
	})
	if err != nil {
		t.Fatal(err)
	}
	authData := slices.Concat(a.authData(hasKey), make([]byte, 16), // AAGUID
		binary.BigEndian.AppendUint16(nil, uint16(len(a.id))), a.id, publicKey)
	attestation, err := webauthncbor.Marshal(map[string]any{"fmt": "none", "attStmt": map[string]any{}, "authData": authData})
	if err != nil {
		t.Fatal(err)
	}
	return a.credential(t, map[string]string{
		"clientDataJSON":    base64url(a.clientData(t, "webauthn.create", options.Challenge)),
		"attestationObject": base64url(attestation),
	})
}

// get is navigator.credentials.get() in the browser.
func (a *authenticator) get(t *testing.T, options protocol.PublicKeyCredentialRequestOptions) []byte {
	t.Helper()
	authData := a.authData(0)
	clientData := a.clientData(t, "webauthn.get", options.Challenge)
	clientHash := sha256.Sum256(clientData)
	digest := sha256.Sum256(slices.Concat(authData, clientHash[:]))
	signature, err := ecdsa.SignASN1(rand.Reader, a.key, digest[:])
	if err != nil {
		t.Fatal(err)
	}
	return a.credential(t, map[string]string{
		"clientDataJSON": base64url(clientData), "authenticatorData": base64url(authData),
		"signature": base64url(signature), "userHandle": base64url(a.userHandle),
	})
}

func (a *authenticator) authData(flags byte) []byte {
	rpHash := sha256.Sum256([]byte(a.rpID))
	return binary.BigEndian.AppendUint32(append(rpHash[:], a.flags|flags), a.signCount)
}

func (a *authenticator) clientData(t *testing.T, clientType string, challenge []byte) []byte {
	t.Helper()
	if a.clientType != "" {
		clientType = a.clientType
	}
	if a.challenge != nil {
		challenge = a.challenge
	}
	return toJSON(t, map[string]string{"type": clientType, "challenge": base64url(challenge), "origin": a.origin})
}

func (a *authenticator) credential(t *testing.T, response map[string]string) []byte {
	t.Helper()
	return toJSON(t, map[string]any{
		"id": base64url(a.id), "rawId": base64url(a.id), "type": "public-key", "response": response,
	})
}

func base64url(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func toJSON(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// wantAPIError checks the HTTP status and the error key that the client gets.
func wantAPIError(t *testing.T, err error, status int, key string) {
	t.Helper()
	if err == nil {
		t.Errorf("no error, want %d %s", status, key)
		return
	}
	rec := httptest.NewRecorder()
	httpapi.WriteServiceError(rec, err)
	if rec.Code != status || !strings.Contains(rec.Body.String(), `"errorKey":"`+key+`"`) {
		t.Errorf("response = %d %s, want %d %q", rec.Code, rec.Body, status, key)
	}
}

package passkey

import (
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"sync"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"

	"collageomat/internal/apperr"
)

const (
	// ceremonyTTL is the lifetime of a started ceremony (begin → finish).
	ceremonyTTL = 5 * time.Minute
	// ceremonyIDBytes is the number of random bytes of a ceremony ID.
	ceremonyIDBytes = 32
	// maxCeremonies limits the open ceremonies of the server. The login
	// begin is public; the limit keeps the memory bounded.
	maxCeremonies = 10000
	// ceremonyPruneInterval is the minimum time between two removals of
	// expired ceremonies.
	ceremonyPruneInterval = time.Minute
)

// ceremonyKind is the type of a ceremony.
type ceremonyKind int

// Ceremony kinds.
const (
	// kindRegistration: a passkey is added in the profile.
	kindRegistration ceremonyKind = iota + 1
	// kindLogin: a passkey login (discoverable).
	kindLogin
)

// ceremony is the server-side state of one begin/finish pair.
type ceremony struct {
	kind ceremonyKind
	// userID is the session user of a registration (0 for a login). The
	// finish of a registration must come from the same user.
	userID uint
	// name is the passkey name of a registration.
	name string
	// session is the WebAuthn session data of the begin call. It is passed
	// to the finish unchanged.
	session webauthn.SessionData
	expires time.Time
}

// ceremonyStore keeps the started ceremonies in memory, keyed by a random
// ceremony ID. A ceremony can be taken only once. It is safe for concurrent
// use. The state is lost on restart and is not shared between instances.
type ceremonyStore struct {
	mu        sync.Mutex
	now       func() time.Time
	entries   map[string]ceremony
	nextPrune time.Time
}

// newCeremonyStore returns an empty store. now is the clock (time.Now in
// production).
func newCeremonyStore(now func() time.Time) *ceremonyStore {
	return &ceremonyStore{now: now, entries: make(map[string]ceremony)}
}

// put stores c for ceremonyTTL and returns its new ceremony ID (base64url).
// If the store is full, it returns an error that matches
// apperr.ErrTooManyRequests.
func (s *ceremonyStore) put(c ceremony) (string, error) {
	b := make([]byte, ceremonyIDBytes)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("generate ceremony id: %w", err)
	}
	id := base64.RawURLEncoding.EncodeToString(b)

	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.pruneIfDue(now)
	if len(s.entries) >= maxCeremonies {
		s.prune(now)
		if len(s.entries) >= maxCeremonies {
			return "", fmt.Errorf("passkey ceremonies: %w", apperr.ErrTooManyRequests)
		}
	}
	c.expires = now.Add(ceremonyTTL)
	s.entries[id] = c
	return id, nil
}

// take removes the ceremony with the ID and returns it. ok is false if the
// ID is unknown, the ceremony is expired or it is not of the kind. The
// ceremony is removed in all cases (one-time use, also on failure).
func (s *ceremonyStore) take(id string, kind ceremonyKind) (ceremony, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.pruneIfDue(now)
	c, ok := s.entries[id]
	if !ok {
		return ceremony{}, false
	}
	delete(s.entries, id)
	if c.kind != kind || !now.Before(c.expires) {
		return ceremony{}, false
	}
	return c, true
}

// pruneIfDue removes expired ceremonies, at most once per
// ceremonyPruneInterval. The caller holds s.mu.
func (s *ceremonyStore) pruneIfDue(now time.Time) {
	if now.Before(s.nextPrune) {
		return
	}
	s.prune(now)
}

// prune removes expired ceremonies. The caller holds s.mu.
func (s *ceremonyStore) prune(now time.Time) {
	s.nextPrune = now.Add(ceremonyPruneInterval)
	for id, c := range s.entries {
		if !now.Before(c.expires) {
			delete(s.entries, id)
		}
	}
}

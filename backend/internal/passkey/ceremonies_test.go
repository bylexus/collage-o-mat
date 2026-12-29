package passkey

import (
	"errors"
	"testing"
	"time"

	"collageomat/internal/apperr"
)

func putCeremony(t *testing.T, s *ceremonyStore, kind ceremonyKind) string {
	t.Helper()
	id, err := s.put(ceremony{kind: kind, userID: 1})
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func TestCeremonyCanBeTakenOnce(t *testing.T) {
	t.Parallel()
	s := newCeremonyStore((&clock{}).now)
	id, other := putCeremony(t, s, kindLogin), putCeremony(t, s, kindLogin)
	if id == other || len(id) != 43 { // base64url of 32 bytes
		t.Errorf("ids %q and %q, want random values of 32 bytes", id, other)
	}
	if c, ok := s.take(id, kindLogin); !ok || c.userID != 1 {
		t.Errorf("ceremony = %+v, %v", c, ok)
	}
	if _, ok := s.take(id, kindLogin); ok {
		t.Error("the ceremony was taken twice")
	}
	if _, ok := s.take("", kindLogin); ok {
		t.Error("empty id: found")
	}

	// A wrong use ends the ceremony too.
	if _, ok := s.take(other, kindRegistration); ok {
		t.Error("a login ceremony was used for a registration")
	}
	if _, ok := s.take(other, kindLogin); ok {
		t.Error("the ceremony can be used after a wrong use")
	}
}

func TestCeremonyExpires(t *testing.T) {
	t.Parallel()
	now := time.Now()
	s := newCeremonyStore(func() time.Time { return now })
	valid, expired := putCeremony(t, s, kindLogin), putCeremony(t, s, kindLogin)
	now = now.Add(5*time.Minute - time.Nanosecond)
	if _, ok := s.take(valid, kindLogin); !ok {
		t.Error("the ceremony ended before 5 minutes")
	}
	now = now.Add(time.Nanosecond)
	if _, ok := s.take(expired, kindLogin); ok {
		t.Error("the ceremony is valid after 5 minutes")
	}
}

// Everybody can start a login, so the memory must have a limit.
func TestOpenCeremoniesAreLimited(t *testing.T) {
	t.Parallel()
	now := time.Now()
	s := newCeremonyStore(func() time.Time { return now })
	for range 10_000 {
		putCeremony(t, s, kindLogin)
	}
	if _, err := s.put(ceremony{kind: kindLogin}); !errors.Is(err, apperr.ErrTooManyRequests) {
		t.Errorf("err = %v, want too many requests", err)
	}
	now = now.Add(5 * time.Minute)
	putCeremony(t, s, kindLogin)
	if n := len(s.entries); n != 1 {
		t.Errorf("%d ceremonies in the memory, want only the new one", n)
	}
}

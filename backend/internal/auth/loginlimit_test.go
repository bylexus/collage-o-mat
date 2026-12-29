package auth

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// testClock is the clock of a LoginLimiter in tests.
type testClock struct{ now time.Time }

func (c *testClock) advance(d time.Duration) { c.now = c.now.Add(d) }

func newTestLimiter() (*LoginLimiter, *testClock) {
	clock := &testClock{now: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)}
	return NewLoginLimiter(func() time.Time { return clock.now }), clock
}

func failTimes(l *LoginLimiter, key string, n int) {
	for range n {
		l.Attempt(key)
	}
}

func wantBlocked(t *testing.T, l *LoginLimiter, key string, want time.Duration) {
	t.Helper()
	if got, blocked := l.Attempt(key); !blocked || got != want {
		t.Errorf("blocked = %v for %v, want a block for %v", blocked, got, want)
	}
}

func wantNotBlocked(t *testing.T, l *LoginLimiter, key string) {
	t.Helper()
	// Not Attempt, because it counts.
	l.mu.Lock()
	defer l.mu.Unlock()
	if e, ok := l.entries[key]; ok && l.now().Before(e.blockedUntil) {
		t.Errorf("key is blocked until %v, want no block", e.blockedUntil)
	}
}

func TestLoginLimiterBlocksAfterThreeFailures(t *testing.T) {
	t.Parallel()
	l, clock := newTestLimiter()

	wantNotBlocked(t, l, "a")
	failTimes(l, "a", 2)
	wantNotBlocked(t, l, "a")
	l.Attempt("a")
	wantBlocked(t, l, "a", 15*time.Minute)

	clock.advance(15*time.Minute - time.Nanosecond)
	wantBlocked(t, l, "a", time.Nanosecond)
	clock.advance(time.Nanosecond)
	wantNotBlocked(t, l, "a")

	// After a block, the count starts at 0 again.
	failTimes(l, "a", 2)
	wantNotBlocked(t, l, "a")
	l.Attempt("a")
	wantBlocked(t, l, "a", 15*time.Minute)
}

func TestLoginLimiterCountsOnlyFailuresInWindow(t *testing.T) {
	t.Parallel()
	l, clock := newTestLimiter()

	l.Attempt("a")
	clock.advance(14*time.Minute + 30*time.Second)
	l.Attempt("a")
	// The first failure is now 15 minutes old. The prune ran 30 seconds ago
	// and is not due, so Attempt itself must ignore the old failure.
	clock.advance(30 * time.Second)
	l.Attempt("a")
	wantNotBlocked(t, l, "a")
	l.Attempt("a")
	wantBlocked(t, l, "a", 15*time.Minute)
}

func TestLoginLimiterReset(t *testing.T) {
	t.Parallel()
	l, _ := newTestLimiter()

	failTimes(l, "a", 2)
	l.Reset("a")
	failTimes(l, "a", 2)
	wantNotBlocked(t, l, "a")

	l.Attempt("a")
	l.Reset("a")
	wantNotBlocked(t, l, "a")
}

func TestLoginLimiterKeys(t *testing.T) {
	t.Parallel()
	l, _ := newTestLimiter()
	failTimes(l, LoginKey("alex", "192.0.2.1"), 3)

	// The spelling of the username does not give a new counter.
	wantBlocked(t, l, LoginKey("  ALEX ", "192.0.2.1"), 15*time.Minute)
	wantNotBlocked(t, l, LoginKey("alex", "192.0.2.2"))
	wantNotBlocked(t, l, LoginKey("sam", "192.0.2.1"))
}

// The map must not grow without limit, but a prune must not free a blocked
// key or forget recent failures.
func TestLoginLimiterPrune(t *testing.T) {
	t.Parallel()
	l, clock := newTestLimiter()
	for i := range 100 {
		l.Attempt(fmt.Sprint("old", i))
	}
	failTimes(l, "old block", 3)

	clock.advance(10 * time.Minute)
	failTimes(l, "blocked", 3)
	failTimes(l, "recent", 2)

	clock.advance(5 * time.Minute)
	wantBlocked(t, l, "blocked", 10*time.Minute)
	if len(l.entries) != 2 {
		t.Errorf("%d entries, want 2 (blocked, recent)", len(l.entries))
	}
	l.Attempt("recent")
	wantBlocked(t, l, "recent", 15*time.Minute)
}

func TestLoginLimiterConcurrentUse(t *testing.T) {
	t.Parallel()
	l, _ := newTestLimiter()
	var wg sync.WaitGroup
	for i := range 50 {
		key := fmt.Sprint("key", i)
		for range maxLoginFailures {
			wg.Go(func() { l.Attempt(key) })
		}
		wg.Go(func() { l.Reset("other") })
	}
	wg.Wait()

	// No failure is lost.
	for i := range 50 {
		wantBlocked(t, l, fmt.Sprint("key", i), 15*time.Minute)
	}
}

// Parallel attempts must not pass before the first failure counts.
func TestLoginLimiterAllowsThreeParallelAttempts(t *testing.T) {
	t.Parallel()
	l, _ := newTestLimiter()
	var allowed atomic.Int32
	var wg sync.WaitGroup
	for range 50 {
		wg.Go(func() {
			if _, blocked := l.Attempt("a"); !blocked {
				allowed.Add(1)
			}
		})
	}
	wg.Wait()
	if n := allowed.Load(); n != maxLoginFailures {
		t.Errorf("%d attempts allowed, want %d", n, maxLoginFailures)
	}
}

func TestClientIP(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		forwarded  []string // X-Forwarded-For header lines
		remoteAddr string
		want       string
	}{
		"no proxy, IPv4":              {nil, "192.0.2.1:1234", "192.0.2.1"},
		"no proxy, IPv6":              {nil, "[2001:db8::1]:1234", "2001:db8::1"},
		"no port":                     {nil, "192.0.2.1", "192.0.2.1"},
		"proxy":                       {[]string{"203.0.113.9"}, "10.0.0.1:80", "203.0.113.9"},
		"forged value before proxy":   {[]string{"1.1.1.1, 203.0.113.9"}, "10.0.0.1:80", "203.0.113.9"},
		"forged header line":          {[]string{"1.1.1.1", "203.0.113.9"}, "10.0.0.1:80", "203.0.113.9"},
		"empty parts at the end":      {[]string{"203.0.113.9, ,", ""}, "10.0.0.1:80", "203.0.113.9"},
		"only empty parts":            {[]string{" , ", ""}, "192.0.2.1:1234", "192.0.2.1"},
		"forged values, several each": {[]string{"1.1.1.1, 2.2.2.2", "3.3.3.3,203.0.113.9 "}, "10.0.0.1:80", "203.0.113.9"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPost, "/", nil)
			r.RemoteAddr = tt.remoteAddr
			for _, v := range tt.forwarded {
				r.Header.Add("X-Forwarded-For", v)
			}
			if got := ClientIP(r); got != tt.want {
				t.Errorf("ClientIP = %q, want %q", got, tt.want)
			}
		})
	}
}

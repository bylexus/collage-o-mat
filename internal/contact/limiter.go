package contact

import (
	"crypto/sha256"
	"slices"
	"sync"
	"time"
)

const (
	// maxPerClient is the number of messages of one client IP within
	// clientWindow.
	maxPerClient = 5
	clientWindow = time.Hour
	// maxTotal is the number of messages of all clients within totalWindow.
	maxTotal    = 50
	totalWindow = 24 * time.Hour
)

// accepted is a message that passed the limits.
type accepted struct {
	at time.Time
	// client is the hash of the client IP: the address can come from a
	// header, so its length is not limited.
	client [sha256.Size]byte
}

// limiter limits the messages per client IP and in total (sliding windows).
// It is safe for concurrent use. The state is lost on restart and is not
// shared between instances.
type limiter struct {
	now func() time.Time

	mu sync.Mutex
	// messages are the accepted messages within totalWindow, oldest first.
	// maxTotal limits the length.
	messages []accepted
}

// allow reports whether the client may send a message now and, if so, counts
// it. A rejected message does not count in any limit.
func (l *limiter) allow(clientIP string) bool {
	client := sha256.Sum256([]byte(clientIP))
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.messages = slices.DeleteFunc(l.messages, func(m accepted) bool { return now.Sub(m.at) >= totalWindow })
	if len(l.messages) >= maxTotal {
		return false
	}
	count := 0
	for _, m := range l.messages {
		if m.client == client && now.Sub(m.at) < clientWindow {
			count++
		}
	}
	if count >= maxPerClient {
		return false
	}
	l.messages = append(l.messages, accepted{at: now, client: client})
	return true
}

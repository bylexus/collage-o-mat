package imaging

import (
	"context"
	"fmt"
)

// DecodeLimiter limits the number of images that are decoded and processed
// at the same time. A decoded image needs a lot of memory, so the server
// uses one shared limiter for all packages that decode images.
type DecodeLimiter struct {
	slots chan struct{}
}

// NewDecodeLimiter returns a limiter that allows n decodes at the same time
// (n < 1 is treated as 1).
func NewDecodeLimiter(n int) *DecodeLimiter {
	return &DecodeLimiter{slots: make(chan struct{}, max(n, 1))}
}

// Process runs Process (see there) when a decode slot is free. It stops
// waiting when ctx is done and then returns an error that wraps ctx.Err().
func (l *DecodeLimiter) Process(ctx context.Context, data []byte, format string, opts Options) (Result, error) {
	select {
	case l.slots <- struct{}{}:
	case <-ctx.Done():
		return Result{}, fmt.Errorf("wait for decode slot: %w", ctx.Err())
	}
	defer func() { <-l.slots }()
	return Process(data, format, opts)
}

package imaging

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
)

func TestDecodeLimiterWaitsForSlot(t *testing.T) {
	t.Parallel()
	data := pngBytes(t, filled(1, 1, red))
	synctest.Test(t, func(t *testing.T) {
		l := NewDecodeLimiter(1)
		l.slots <- struct{}{} // another decode is running

		done := make(chan error, 1)
		go func() {
			_, err := l.Process(t.Context(), data, "png", Options{MaxEdge: 1})
			done <- err
		}()
		synctest.Wait()
		select {
		case <-done:
			t.Error("Process did not wait for the slot")
			return
		default:
		}

		<-l.slots
		if err := <-done; err != nil {
			t.Error(err)
		}
	})
}

func TestDecodeLimiterStopsWaitingOnCancel(t *testing.T) {
	t.Parallel()
	l := NewDecodeLimiter(1)
	l.slots <- struct{}{}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := l.Process(ctx, nil, "png", Options{MaxEdge: 1}); !errors.Is(err, context.Canceled) {
		t.Errorf("err = %v, want canceled", err)
	}
	if len(l.slots) != 1 {
		t.Error("the canceled request released the slot of another one")
	}
}

func TestDecodeLimiterReleasesSlot(t *testing.T) {
	t.Parallel()
	for _, n := range []int{0, 1} { // 0 is treated as 1
		l := NewDecodeLimiter(n)
		if _, err := l.Process(t.Context(), []byte("broken"), "png", Options{MaxEdge: 1}); err == nil {
			t.Error("no error for broken data")
		}
		if len(l.slots) != 0 {
			t.Error("the slot is still in use after an error")
		}
		if _, err := l.Process(t.Context(), pngBytes(t, filled(1, 1, red)), "png", Options{MaxEdge: 1}); err != nil {
			t.Error(err)
		}
		if len(l.slots) != 0 {
			t.Error("the slot is still in use after a success")
		}
	}
}

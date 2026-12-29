package collage

import (
	"bytes"
	"context"
	"errors"
	"io"
	"math"
	"math/rand/v2"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/iotest"
	"testing/synctest"
	"time"

	"collageomat/internal/apperr"
	"collageomat/internal/filestore"
	"collageomat/internal/httpapi"
)

const (
	alex, sam = uint(1), uint(2)
	// testPackage has 3 chunks of testChunkSize, the last one is shorter.
	testPackage   = "0123456789"
	testChunkSize = 4
)

type fakeQuotas struct{ used, limit int64 }

func (q fakeQuotas) Usage(context.Context, uint) (used, limit int64, err error) {
	return q.used, q.limit, nil
}

// uploadFixture is a PackageUploads with real temporary files in dir.
type uploadFixture struct {
	*PackageUploads
	dir string
}

func newUploads(t *testing.T, quotas fakeQuotas) *uploadFixture {
	t.Helper()
	dir := t.TempDir()
	temp, err := filestore.NewTemp(dir)
	if err != nil {
		t.Fatal(err)
	}
	u := NewPackageUploads(temp, quotas, testChunkSize)
	t.Cleanup(u.Close)
	return &uploadFixture{PackageUploads: u, dir: dir}
}

// start opens an upload for testPackage.
func (f *uploadFixture) start(t *testing.T, userID uint) string {
	t.Helper()
	u, err := f.Create(t.Context(), userID, int64(len(testPackage)))
	if err != nil {
		t.Fatal(err)
	}
	return u.ID
}

func (f *uploadFixture) write(id string, number int, data string) error {
	return f.WriteChunk(alex, id, number, int64(len(data)), strings.NewReader(data))
}

// writeAll sends all chunks of testPackage, except for the numbers in without.
func (f *uploadFixture) writeAll(t *testing.T, userID uint, id string, without ...int) {
	t.Helper()
	for i, chunk := range []string{"0123", "4567", "89"} {
		if slices.Contains(without, i) {
			continue
		}
		if err := f.WriteChunk(userID, id, i, int64(len(chunk)), strings.NewReader(chunk)); err != nil {
			t.Fatal(err)
		}
	}
}

// startComplete opens an upload that has all chunks.
func (f *uploadFixture) startComplete(t *testing.T, userID uint) string {
	t.Helper()
	id := f.start(t, userID)
	f.writeAll(t, userID, id)
	return id
}

// wantContent finishes the upload and compares the file.
func (f *uploadFixture) wantContent(t *testing.T, id, want string) {
	t.Helper()
	called := false
	err := f.Finish(t.Context(), alex, id, func(_ context.Context, content io.ReaderAt, size int64) error {
		called = true
		got, err := io.ReadAll(io.NewSectionReader(content, 0, size+1))
		if string(got) != want || size != int64(len(want)) {
			t.Errorf("content = %.50q (size %d), want %.50q", got, size, want)
		}
		return err
	})
	if err != nil || !called {
		t.Errorf("Finish: err %v, import called: %v", err, called)
	}
}

func (f *uploadFixture) wantFiles(t *testing.T, want int) {
	t.Helper()
	entries, err := os.ReadDir(f.dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != want {
		t.Errorf("%d temporary files, want %d", len(entries), want)
	}
}

func noImport(context.Context, io.ReaderAt, int64) error { return nil }

func wantError(t *testing.T, err error, status int, key string) {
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

func wantUploadNotFound(t *testing.T, err error) {
	t.Helper()
	wantError(t, err, http.StatusNotFound, "collagePackage.uploadNotFound")
}

func TestUploadChunksInAnyOrder(t *testing.T) {
	t.Parallel()
	f := newUploads(t, fakeQuotas{})
	u, err := f.Create(t.Context(), alex, int64(len(testPackage)))
	if err != nil {
		t.Fatal(err)
	}
	if u.ChunkSize != testChunkSize || u.ChunkCount != 3 {
		t.Errorf("upload = %+v, want 3 chunks of %d bytes", u, testChunkSize)
	}
	for _, c := range []struct {
		number int
		data   string
	}{{2, "89"}, {0, "0123"}, {1, "4567"}, {0, "XXXX"}} { // a received chunk does not change
		if err := f.write(u.ID, c.number, c.data); err != nil {
			t.Errorf("chunk %d %q: %v", c.number, c.data, err)
		}
	}
	f.wantFiles(t, 1)
	f.wantContent(t, u.ID, testPackage)
	f.wantFiles(t, 0)
	wantUploadNotFound(t, f.Finish(t.Context(), alex, u.ID, noImport))
	wantUploadNotFound(t, f.write(u.ID, 0, "0123"))
}

func TestRepeatedChunkCountsOnce(t *testing.T) {
	t.Parallel()
	f := newUploads(t, fakeQuotas{})
	id := f.start(t, alex)
	f.writeAll(t, alex, id, 1)
	f.writeAll(t, alex, id, 1)
	err := f.Finish(t.Context(), alex, id, noImport)
	wantError(t, err, http.StatusConflict, "collagePackage.uploadIncomplete")

	if err := f.write(id, 1, "4567"); err != nil {
		t.Error(err)
	}
	f.wantContent(t, id, testPackage)
}

func TestUploadChunkCount(t *testing.T) {
	t.Parallel()
	for size, want := range map[int64]int{1: 1, 4: 1, 5: 2, 8: 2} {
		f := newUploads(t, fakeQuotas{})
		if u, err := f.Create(t.Context(), alex, size); err != nil || u.ChunkCount != want {
			t.Errorf("%d bytes: %d chunks, err %v, want %d", size, u.ChunkCount, err, want)
		}
	}
}

func TestUploadRejectsBadChunk(t *testing.T) {
	t.Parallel()
	const unknown = -1 // content length
	broken := io.MultiReader(strings.NewReader("01"), iotest.ErrReader(errors.New("connection lost")))
	timeout := io.MultiReader(strings.NewReader("01"), iotest.ErrReader(os.ErrDeadlineExceeded))
	tests := map[string]struct {
		number        int
		contentLength int64
		body          io.Reader
		missing       int // the chunk that is not received
		wantStatus    int
		wantKey       string
	}{
		"negative number":           {-1, 4, strings.NewReader("0123"), 0, 400, "request.invalid"},
		"number after the last one": {3, 4, strings.NewReader("0123"), 0, 400, "request.invalid"},
		"announced too short":       {0, 3, strings.NewReader("012"), 0, 400, "request.invalid"},
		"announced too long":        {0, 5, strings.NewReader("01234"), 0, 400, "request.invalid"},
		"too short":                 {0, unknown, strings.NewReader("012"), 0, 400, "request.invalid"},
		"too long":                  {0, unknown, strings.NewReader("01234"), 0, 400, "request.invalid"},
		"empty":                     {0, unknown, strings.NewReader(""), 0, 400, "request.invalid"},
		"last chunk with full size": {2, unknown, strings.NewReader("89AB"), 2, 400, "request.invalid"},
		"connection lost":           {0, 4, broken, 0, 400, "request.invalid"},
		"too slow":                  {0, 4, timeout, 0, 408, "request.timeout"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newUploads(t, fakeQuotas{})
			id := f.start(t, alex)
			err := f.WriteChunk(alex, id, tt.number, tt.contentLength, tt.body)
			wantError(t, err, tt.wantStatus, tt.wantKey)

			// The chunk does not count, but it can be sent again.
			f.writeAll(t, alex, id, tt.missing)
			err = f.Finish(t.Context(), alex, id, noImport)
			wantError(t, err, http.StatusConflict, "collagePackage.uploadIncomplete")
			f.writeAll(t, alex, id)
			f.wantContent(t, id, testPackage)
		})
	}
}

func TestUploadBelongsToUser(t *testing.T) {
	t.Parallel()
	f := newUploads(t, fakeQuotas{})
	id := f.startComplete(t, alex)

	wantUploadNotFound(t, f.WriteChunk(sam, id, 0, 4, strings.NewReader("XXXX")))
	wantUploadNotFound(t, f.Finish(t.Context(), sam, id, noImport))
	f.Cancel(sam, id)
	for _, unknown := range []string{"", "unknown", id + "x", "../" + id} {
		wantUploadNotFound(t, f.write(unknown, 0, "0123"))
		wantUploadNotFound(t, f.Finish(t.Context(), alex, unknown, noImport))
		f.Cancel(alex, unknown)
	}
	f.wantContent(t, id, testPackage)
}

func TestCreateUploadChecksSize(t *testing.T) {
	t.Parallel()
	const slack = 5 << 20
	tests := map[string]struct {
		quotas     fakeQuotas
		size       int64
		wantStatus int // 0 = valid
		wantKey    string
	}{
		"negative":                  {size: -1, wantStatus: 400, wantKey: "collagePackage.invalid"},
		"empty":                     {size: 0, wantStatus: 400, wantKey: "collagePackage.invalid"},
		"2 GiB + 1":                 {size: 2<<30 + 1, wantStatus: 413, wantKey: "request.tooLarge"},
		"maximum number":            {size: math.MaxInt64, wantStatus: 413, wantKey: "request.tooLarge"},
		"fits exactly":              {quotas: fakeQuotas{used: 60, limit: 100}, size: 40 + slack},
		"one byte too much":         {quotas: fakeQuotas{used: 60, limit: 100}, size: 41 + slack, wantStatus: 409, wantKey: "quota.copy"},
		"small one, storage full":   {quotas: fakeQuotas{used: 100, limit: 100}, size: slack},
		"unlimited, with much used": {quotas: fakeQuotas{used: 1 << 60}, size: 1 << 20},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newUploads(t, tt.quotas)
			_, err := f.Create(t.Context(), alex, tt.size)
			if tt.wantStatus == 0 {
				if err != nil {
					t.Error(err)
				}
				return
			}
			wantError(t, err, tt.wantStatus, tt.wantKey)
			f.wantFiles(t, 0)
		})
	}
}

func TestOpenUploadsPerUser(t *testing.T) {
	t.Parallel()
	f := newUploads(t, fakeQuotas{})
	first := f.startComplete(t, alex)
	second := f.start(t, alex)
	wantLimit := func() {
		t.Helper()
		_, err := f.Create(t.Context(), alex, 1)
		wantError(t, err, http.StatusConflict, "collagePackage.tooManyUploads")
	}
	wantLimit()
	f.start(t, sam)

	// An upload counts until its import has ended.
	err := f.Finish(t.Context(), alex, first, func(context.Context, io.ReaderAt, int64) error {
		wantLimit()
		return nil
	})
	if err != nil {
		t.Error(err)
	}
	f.start(t, alex)
	wantLimit()

	f.Cancel(alex, second)
	f.Cancel(alex, second) // no error, and it does not free another place
	f.start(t, alex)
	wantLimit()
	f.wantFiles(t, 3)
}

func TestFinishReturnsImportError(t *testing.T) {
	t.Parallel()
	f := newUploads(t, fakeQuotas{})
	id := f.startComplete(t, alex)
	errImport := errors.New("import failed")
	err := f.Finish(t.Context(), alex, id, func(context.Context, io.ReaderAt, int64) error {
		// During the import, the upload cannot be used by another request.
		wantUploadNotFound(t, f.Finish(t.Context(), alex, id, noImport))
		wantUploadNotFound(t, f.write(id, 0, "XXXX"))
		f.Cancel(alex, id)
		f.wantFiles(t, 1)
		return errImport
	})
	if !errors.Is(err, errImport) {
		t.Errorf("err = %v, want the error of the import", err)
	}
	f.wantFiles(t, 0)
	wantUploadNotFound(t, f.Finish(t.Context(), alex, id, noImport))
}

func TestUploadExpires(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := newUploads(t, fakeQuotas{})
		id := f.start(t, alex)

		// Each activity starts the 15 minutes again.
		for i, chunk := range []string{"0123", "4567", "89"} {
			time.Sleep(15*time.Minute - time.Second)
			synctest.Wait()
			if err := f.write(id, i, chunk); err != nil {
				t.Fatal(err)
			}
		}
		time.Sleep(15*time.Minute - time.Second)
		synctest.Wait()
		f.wantFiles(t, 1)
		time.Sleep(time.Second)
		synctest.Wait()
		f.wantFiles(t, 0)
		wantUploadNotFound(t, f.Finish(t.Context(), alex, id, noImport))

		// The place of the expired upload is free again.
		f.start(t, alex)
		f.start(t, alex)
	})
}

// Received data is activity too, not only a new request.
func TestUploadDoesNotExpireDuringSlowChunk(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := newUploads(t, fakeQuotas{})
		id := f.start(t, alex)
		f.writeAll(t, alex, id, 0)
		r, w := io.Pipe()
		go func() {
			for _, b := range []byte("0123") {
				time.Sleep(10 * time.Minute)
				_, _ = w.Write([]byte{b})
			}
			_ = w.Close()
		}()
		if err := f.WriteChunk(alex, id, 0, 4, r); err != nil {
			t.Error(err)
		}
		_ = r.Close() // ends the sender if WriteChunk has failed
		f.wantContent(t, id, testPackage)
	})
}

func TestUploadDoesNotExpireDuringImport(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := newUploads(t, fakeQuotas{})
		id := f.startComplete(t, alex)
		err := f.Finish(t.Context(), alex, id, func(_ context.Context, content io.ReaderAt, _ int64) error {
			time.Sleep(time.Hour)
			_, err := content.ReadAt(make([]byte, 1), 0)
			return err
		})
		if err != nil {
			t.Error(err)
		}
		f.wantFiles(t, 0)
	})
}

func TestFinishLimitsRunningImports(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := newUploads(t, fakeQuotas{})
		running := 0
		var mu sync.Mutex
		end := make(chan struct{})
		slowImport := func(context.Context, io.ReaderAt, int64) error {
			mu.Lock()
			running++
			mu.Unlock()
			<-end
			return nil
		}
		wantRunning := func(want int) {
			t.Helper()
			synctest.Wait()
			mu.Lock()
			defer mu.Unlock()
			if running != want {
				t.Errorf("%d imports have started, want %d", running, want)
			}
		}

		var wg sync.WaitGroup
		for userID := range uint(4) {
			id := f.startComplete(t, userID)
			wg.Go(func() {
				if err := f.Finish(t.Context(), userID, id, slowImport); err != nil {
					t.Error(err)
				}
			})
		}
		wantRunning(3)

		// A client that disconnects does not wait any more.
		id := f.startComplete(t, 10)
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		if err := f.Finish(ctx, 10, id, slowImport); !errors.Is(err, context.Canceled) {
			t.Errorf("err = %v, want canceled", err)
		}
		f.wantFiles(t, 4)

		end <- struct{}{} // one import ends
		wantRunning(4)
		close(end)
		wg.Wait()
		f.wantFiles(t, 0)
	})
}

// Close stops the running and the waiting imports, waits for them and removes
// all files.
func TestCloseUploads(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := newUploads(t, fakeQuotas{})
		open := f.start(t, alex)
		var wg sync.WaitGroup
		for userID := range uint(4) {
			id := f.startComplete(t, 10+userID)
			wg.Go(func() {
				err := f.Finish(t.Context(), 10+userID, id, func(ctx context.Context, _ io.ReaderAt, _ int64) error {
					<-ctx.Done()
					time.Sleep(time.Second) // the import cleans up
					return ctx.Err()
				})
				if !errors.Is(err, context.Canceled) {
					t.Errorf("err = %v, want canceled", err)
				}
			})
		}
		synctest.Wait()

		f.Close()
		f.wantFiles(t, 0)
		wantUploadNotFound(t, f.write(open, 0, "0123"))
		if _, err := f.Create(t.Context(), alex, 1); err == nil {
			t.Error("Create after Close: no error")
		}
		wg.Wait()
		f.Close() // a second call has no effect
	})
}

// A hanging request is replaced by the repeated one and cannot damage it.
func TestRepeatedChunkReplacesHangingRequest(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := newUploads(t, fakeQuotas{})
		id := f.start(t, alex)
		send := func(first string) (*io.PipeWriter, <-chan error) {
			r, w := io.Pipe()
			done := make(chan error, 1)
			go func() {
				err := f.WriteChunk(alex, id, 0, 4, r)
				_ = r.Close()
				done <- err
			}()
			_, _ = io.WriteString(w, first)
			synctest.Wait()
			return w, done
		}
		old, oldDone := send("XX")
		repeated, repeatedDone := send("01")

		_, _ = io.WriteString(old, "XX")
		wantError(t, <-oldDone, http.StatusTooManyRequests, "tooManyRequests")
		_, _ = io.WriteString(repeated, "23")
		_ = repeated.Close()
		if err := <-repeatedDone; err != nil {
			t.Error(err)
		}

		f.writeAll(t, alex, id, 0)
		f.wantContent(t, id, testPackage)
	})
}

func TestCancelDuringChunk(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		f := newUploads(t, fakeQuotas{})
		id := f.start(t, alex)
		r, w := io.Pipe()
		done := make(chan error, 1)
		go func() {
			err := f.WriteChunk(alex, id, 0, 4, r)
			_ = r.Close()
			done <- err
		}()
		_, _ = io.WriteString(w, "01")
		synctest.Wait()

		f.Cancel(alex, id)
		f.wantFiles(t, 0)
		_, _ = io.WriteString(w, "23")
		wantUploadNotFound(t, <-done)
	})
}

func TestUploadChunksConcurrently(t *testing.T) {
	t.Parallel()
	f := newUploads(t, fakeQuotas{})
	content := make([]byte, 200*testChunkSize-1)
	for i := range content {
		content[i] = byte('a' + i%23)
	}
	u, err := f.Create(t.Context(), alex, int64(len(content)))
	if err != nil {
		t.Fatal(err)
	}

	numbers := make(chan int)
	var wg sync.WaitGroup
	for range 6 { // like the frontend
		wg.Go(func() {
			for number := range numbers {
				chunk := content[number*testChunkSize : min((number+1)*testChunkSize, len(content))]
				err := f.WriteChunk(alex, u.ID, number, int64(len(chunk)), bytes.NewReader(chunk))
				// The same chunk can be sent at the same time (see below).
				if err != nil && !errors.Is(err, apperr.ErrTooManyRequests) {
					t.Errorf("chunk %d: %v", number, err)
				}
			}
		})
	}
	for _, number := range rand.Perm(u.ChunkCount) {
		numbers <- number
		numbers <- number
	}
	close(numbers)
	wg.Wait()
	f.wantContent(t, u.ID, string(content))
}

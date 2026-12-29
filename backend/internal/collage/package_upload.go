package collage

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"sync"
	"time"

	"collageomat/internal/apperr"
	"collageomat/internal/quota"
)

const (
	// maxOpenUploads is the maximum number of open package uploads per user.
	// An upload counts until its import has ended.
	maxOpenUploads = 2
	// maxRunningImports is the maximum number of uploads of the server that
	// Finish uses at the same time. The others wait.
	maxRunningImports = 3
	// uploadSlackBytes is the size that a package may have in addition to the
	// free storage of the user: the package itself is not stored, and parts of
	// it do not count to the storage limit (e.g. the thumbnail).
	uploadSlackBytes = 5 << 20
	// uploadTTL is the time without activity after which an upload expires.
	uploadTTL = 15 * time.Minute
)

// TempFiles makes the temporary files of the package uploads (implemented by
// *filestore.TempStore).
type TempFiles interface {
	// Create makes a new empty file. The caller must call remove exactly
	// once, which closes and deletes the file. content is safe for concurrent
	// use.
	Create() (content interface {
		io.ReaderAt
		io.WriterAt
	}, remove func() error, err error)
}

// PackageUploads keeps the open uploads of collage packages. A package is
// uploaded in numbered chunks, in any order and in parallel, directly to
// their positions in one temporary file. It is safe for concurrent use. The
// state is only in memory: a restart ends all uploads.
//
// An upload ends with Finish, Cancel, the expiry or Close. The first one of
// them takes it out of open (see claim) and removes its file (see release);
// for the others, the upload does not exist any more.
type PackageUploads struct {
	temp      TempFiles
	quotas    Quotas
	chunkSize int64
	// running has one element for each running import (see
	// maxRunningImports).
	running chan struct{}

	// closing is cancelled by Close. It stops the running and waiting imports.
	closing context.Context
	cancel  context.CancelFunc
	// ending counts the claimed uploads that are not released yet.
	ending sync.WaitGroup

	// mu guards the fields below. It is locked before packageUpload.mu.
	mu     sync.Mutex
	closed bool
	open   map[string]*packageUpload
	// perUser is the number of uploads per user id: the open ones and those
	// that are not released yet.
	perUser map[uint]int
}

// NewPackageUploads returns an empty upload store. temp makes the files;
// quotas gives the free storage of the users;
// chunkSize is the size of a chunk in bytes (> 0). The caller must call Close.
func NewPackageUploads(temp TempFiles, quotas Quotas, chunkSize int64) *PackageUploads {
	closing, cancel := context.WithCancel(context.Background())
	return &PackageUploads{
		temp: temp, quotas: quotas, chunkSize: chunkSize, running: make(chan struct{}, maxRunningImports),
		closing: closing, cancel: cancel,
		open: make(map[string]*packageUpload), perUser: make(map[uint]int),
	}
}

// PackageUpload describes a new upload for the client.
type PackageUpload struct {
	ID string
	// ChunkSize is the size of each chunk in bytes. Only the last chunk can
	// be shorter.
	ChunkSize  int64
	ChunkCount int
}

// Create opens an upload for a package file of size bytes. Errors:
// collagePackage.invalid (empty file), apperr.ErrTooLarge (more than
// MaxPackageBytes) and the conflicts quota.CopyError (more than the free storage
// of the user plus uploadSlackBytes) and collagePackage.tooManyUploads.
func (p *PackageUploads) Create(ctx context.Context, userID uint, size int64) (PackageUpload, error) {
	if size < 1 {
		return PackageUpload{}, errPackageInvalid("the file is empty")
	}
	if size > MaxPackageBytes {
		return PackageUpload{}, apperr.ErrTooLarge
	}
	used, limit, err := p.quotas.Usage(ctx, userID)
	if err != nil {
		return PackageUpload{}, err
	}
	if quota.Exceeds(used, size-uploadSlackBytes, limit) {
		return PackageUpload{}, quota.CopyError(used, limit, size)
	}

	p.mu.Lock()
	defer p.mu.Unlock()
	if p.closed {
		return PackageUpload{}, errors.New("package uploads are closed")
	}
	if p.perUser[userID] >= maxOpenUploads {
		return PackageUpload{}, apperr.Conflict("collagePackage.tooManyUploads", nil,
			"at most %d package uploads can be open at the same time", maxOpenUploads)
	}
	file, remove, err := p.temp.Create()
	if err != nil {
		return PackageUpload{}, err
	}
	count := int((size + p.chunkSize - 1) / p.chunkSize)
	u := &packageUpload{
		id: rand.Text(), userID: userID, size: size, chunkSize: p.chunkSize, file: file, remove: remove,
		lastActivity: time.Now(), chunks: make([]uploadChunk, count), missing: count,
	}
	u.expiry = time.AfterFunc(uploadTTL, func() { p.expire(u) })
	p.open[u.id] = u
	p.perUser[userID]++
	return PackageUpload{ID: u.id, ChunkSize: p.chunkSize, ChunkCount: count}, nil
}

// WriteChunk stores the chunk number (0-based) from body. contentLength is
// the announced length of body, or -1 if it is unknown. A wrong number or
// length gives an apperr validation error, a body that hits the read deadline of
// the request an error that matches apperr.ErrTimeout. The chunk counts as received only
// if body has exactly the expected length.
//
// The same chunk can be sent again:
//   - The chunk was received: body is read and checked, but not stored. So a
//     repeated request that fails or comes late cannot damage the chunk.
//   - An earlier request still sends the chunk (e.g. its connection hangs):
//     the new one replaces it. The earlier one cannot write any more and
//     fails with apperr.ErrTooManyRequests.
//
// If the upload ends in the meantime, the error is errUploadNotFound.
func (p *PackageUploads) WriteChunk(userID uint, id string, number int, contentLength int64, body io.Reader) error {
	p.mu.Lock()
	u, err := p.find(userID, id)
	p.mu.Unlock()
	if err != nil {
		return err
	}
	return u.writeChunk(number, contentLength, body)
}

// Finish closes the upload, calls use with the complete package file and
// removes the file. If chunks are missing or still being written, it returns
// the conflict collagePackage.uploadIncomplete and the upload stays open.
//
// At most maxRunningImports calls of use run at the same time; the others wait
// in the order of the requests, until ctx is cancelled or Close is called.
//
// The wait and use can take long: the upload cannot expire any more, but it
// counts as open until Finish returns. Close cancels the context of use. A
// second Finish and a Cancel in this time do not find the upload.
func (p *PackageUploads) Finish(
	ctx context.Context, userID uint, id string, use func(ctx context.Context, content io.ReaderAt, size int64) error,
) error {
	u, err := p.claimComplete(userID, id)
	if err != nil {
		return err
	}
	defer p.release(u)

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	defer context.AfterFunc(p.closing, cancel)()
	select {
	case p.running <- struct{}{}:
		defer func() { <-p.running }()
	case <-ctx.Done():
		return fmt.Errorf("wait for import: %w", ctx.Err())
	}
	return use(ctx, u.file, u.size)
}

// Cancel ends the upload and removes its file. An unknown upload is not an
// error.
func (p *PackageUploads) Cancel(userID uint, id string) {
	p.mu.Lock()
	u, err := p.find(userID, id)
	if err == nil {
		p.claim(u)
	}
	p.mu.Unlock()
	if err == nil {
		p.release(u)
	}
}

// Close ends all uploads, stops the running imports and waits until all files
// are removed. After it, Create fails.
func (p *PackageUploads) Close() {
	p.mu.Lock()
	p.closed = true
	uploads := make([]*packageUpload, 0, len(p.open))
	for _, u := range p.open {
		p.claim(u)
		uploads = append(uploads, u)
	}
	p.mu.Unlock()

	p.cancel()
	for _, u := range uploads {
		p.release(u)
	}
	p.ending.Wait()
}

// expire ends the upload u if it had no activity for uploadTTL, else it
// starts the expiry timer for the remaining time.
func (p *PackageUploads) expire(u *packageUpload) {
	p.mu.Lock()
	if p.open[u.id] != u {
		p.mu.Unlock()
		return
	}
	if remaining := uploadTTL - u.idle(); remaining > 0 {
		u.expiry.Reset(remaining)
		p.mu.Unlock()
		return
	}
	p.claim(u)
	p.mu.Unlock()
	p.release(u)
	slog.Info("package upload expired", "user", u.userID)
}

// find returns the open upload id of the user, else errUploadNotFound. The
// caller holds p.mu.
func (p *PackageUploads) find(userID uint, id string) (*packageUpload, error) {
	u := p.open[id]
	if u == nil || u.userID != userID {
		return nil, errUploadNotFound()
	}
	return u, nil
}

// claimComplete claims the upload if all its chunks are received (see
// Finish).
func (p *PackageUploads) claimComplete(userID uint, id string) (*packageUpload, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	u, err := p.find(userID, id)
	if err != nil {
		return nil, err
	}
	if missing := u.missingChunks(); missing > 0 {
		return nil, apperr.Conflict("collagePackage.uploadIncomplete", nil,
			"the upload is not complete: %d chunks are missing", missing)
	}
	p.claim(u)
	return u, nil
}

// claim takes the open upload u out of the store. The caller holds p.mu and
// must call release after it has unlocked p.mu.
func (p *PackageUploads) claim(u *packageUpload) {
	delete(p.open, u.id)
	u.expiry.Stop()
	p.ending.Add(1)
}

// release removes the file of the claimed upload u.
func (p *PackageUploads) release(u *packageUpload) {
	defer p.ending.Done()
	if err := u.close(); err != nil {
		slog.Error("remove package upload", "err", err)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.perUser[u.userID]--; p.perUser[u.userID] == 0 {
		delete(p.perUser, u.userID)
	}
}

// packageUpload is one upload in PackageUploads.
type packageUpload struct {
	id        string
	userID    uint
	size      int64
	chunkSize int64
	file      interface {
		io.ReaderAt
		io.WriterAt
	}
	// remove closes and deletes file. Only close calls it.
	remove func() error
	// expiry calls PackageUploads.expire. PackageUploads.mu guards it.
	expiry *time.Timer

	// mu guards the fields below and the writes to file. It is not locked
	// while a request body is read.
	mu sync.Mutex
	// closed is true if file is removed or will be removed now.
	closed bool
	// lastActivity is the time of the last request or of the last received
	// data.
	lastActivity time.Time
	chunks       []uploadChunk
	// missing is the number of chunks that are not received.
	missing int
}

// uploadChunk is the state of one chunk.
type uploadChunk struct {
	// received is true if the chunk is written completely. It stays true.
	received bool
	// attempt is the number of the last request that sends the chunk. Only
	// this request may write.
	attempt int
}

// writeChunk implements PackageUploads.WriteChunk.
func (u *packageUpload) writeChunk(number int, contentLength int64, body io.Reader) error {
	if number < 0 || number >= len(u.chunks) {
		return apperr.Validation(apperr.KeyInvalidRequest, nil, "chunk number must be 0 to %d", len(u.chunks)-1)
	}
	offset := int64(number) * u.chunkSize
	length := min(u.chunkSize, u.size-offset)
	errLength := apperr.Validation(apperr.KeyInvalidRequest, nil, "chunk %d must have exactly %d bytes", number, length)
	if contentLength >= 0 && contentLength != length {
		return errLength
	}

	w, err := u.startChunk(number, offset)
	if err != nil {
		return err
	}
	n, err := io.Copy(w, io.LimitReader(body, length))
	if w.err != nil {
		return w.err
	}
	if err == nil {
		if n < length {
			return errLength
		}
		// The body must end here. The extra byte is never written.
		var extra int
		extra, err = io.ReadFull(body, make([]byte, 1))
		if extra > 0 {
			return errLength
		}
	}
	if errors.Is(err, os.ErrDeadlineExceeded) {
		return apperr.ErrTimeout
	}
	if err != nil && err != io.EOF {
		return apperr.Validation(apperr.KeyInvalidRequest, nil, "chunk %d was not sent completely: %v", number, err)
	}
	return u.endChunk(w)
}

// startChunk returns the writer for a new request that sends the chunk
// number. Earlier requests for this chunk cannot write any more.
func (u *packageUpload) startChunk(number int, offset int64) (*chunkWriter, error) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.closed {
		return nil, errUploadNotFound()
	}
	u.lastActivity = time.Now()
	c := &u.chunks[number]
	c.attempt++
	return &chunkWriter{upload: u, chunk: c, attempt: c.attempt, dst: io.NewOffsetWriter(u.file, offset)}, nil
}

// endChunk marks the chunk of w as received, after w has written all its data.
func (u *packageUpload) endChunk(w *chunkWriter) error {
	u.mu.Lock()
	defer u.mu.Unlock()
	if err := w.check(); err != nil {
		return err
	}
	if !w.chunk.received {
		w.chunk.received = true
		u.missing--
	}
	return nil
}

// missingChunks returns the number of chunks that are not received. It counts
// as activity.
func (u *packageUpload) missingChunks() int {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.lastActivity = time.Now()
	return u.missing
}

// idle returns the time since the last activity.
func (u *packageUpload) idle() time.Duration {
	u.mu.Lock()
	defer u.mu.Unlock()
	return time.Since(u.lastActivity)
}

// close stops all writes and removes the file. It does not wait for the
// requests that still send chunks: they fail with the next data.
func (u *packageUpload) close() error {
	u.mu.Lock()
	u.closed = true
	u.mu.Unlock()
	return u.remove()
}

// chunkWriter writes the data of one request to the position of its chunk. The
// data of a chunk that is already received is dropped.
type chunkWriter struct {
	upload  *packageUpload
	chunk   *uploadChunk
	attempt int
	dst     *io.OffsetWriter
	// err is the first error of Write. It tells a write error from a read
	// error of the request body.
	err error
}

// Write implements io.Writer.
func (w *chunkWriter) Write(b []byte) (n int, err error) {
	w.upload.mu.Lock()
	defer w.upload.mu.Unlock()
	defer func() { w.err = err }()
	if err := w.check(); err != nil {
		return 0, err
	}
	w.upload.lastActivity = time.Now()
	if w.chunk.received {
		return len(b), nil
	}
	if n, err = w.dst.Write(b); err != nil {
		return n, fmt.Errorf("write package chunk: %w", err)
	}
	return n, nil
}

// check returns an error if the upload has ended or if a newer request sends
// the chunk. The caller holds upload.mu.
func (w *chunkWriter) check() error {
	if w.upload.closed {
		return errUploadNotFound()
	}
	if !w.chunk.received && w.chunk.attempt != w.attempt {
		return apperr.TooManyRequests(apperr.KeyTooManyRequests, nil, "a newer request sends the same chunk")
	}
	return nil
}

// errUploadNotFound returns the not-found error for an upload that is unknown,
// has ended or belongs to another user.
func errUploadNotFound() error {
	return apperr.NotFound("collagePackage.uploadNotFound", nil, "the package upload does not exist or has expired")
}

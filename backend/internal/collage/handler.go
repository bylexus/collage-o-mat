package collage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"strconv"
	"time"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/httpapi"
	"collageomat/internal/jsoncol"
)

// Handler serves the collage API under /api/collages and the import of
// collage packages under /api/collage-imports. It implements httpapi.Module.
type Handler struct {
	service *Service
	uploads *PackageUploads
}

// NewHandler returns the collage HTTP handler. uploads keeps the packages
// that are uploaded for an import.
func NewHandler(service *Service, uploads *PackageUploads) *Handler {
	return &Handler{service: service, uploads: uploads}
}

// RegisterRoutes implements httpapi.Module. All routes need a session.
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	handle := httpapi.Router(mux, requireAuth)
	handle("GET /api/collages", h.list)
	handle("POST /api/collages", h.create)
	handle("GET /api/collages/{id}", h.get)
	handle("PATCH /api/collages/{id}", h.rename)
	handle("DELETE /api/collages/{id}", h.delete)
	handle("POST /api/collages/{id}/duplicate", h.duplicate)
	handle("GET /api/collages/{id}/package", h.exportPackage)
	handle("PUT /api/collages/{id}/layout", h.saveLayout)
	handle("PUT /api/collages/{id}/thumbnail", h.setThumbnail)
	handle("GET /api/collages/{id}/thumbnail", h.thumbnail)
	handle("POST /api/collage-imports", h.createImport)
	handle("PUT /api/collage-imports/{id}/chunks/{number}", h.writeImportChunk)
	handle("POST /api/collage-imports/{id}/finish", h.finishImport)
	handle("DELETE /api/collage-imports/{id}", h.cancelImport)
}

type createRequest struct {
	Name     string       `json:"name"`
	Settings jsoncol.JSON `json:"settings"`
}

// layoutRequest is the editor layout. Photos and texts must be present
// (may be empty). Without shapes (missing or null) the stored shapes stay.
type layoutRequest struct {
	Settings jsoncol.JSON       `json:"settings"`
	Photos   []PhotoPropsUpdate `json:"photos"`
	Texts    []TextData         `json:"texts"`
	Shapes   []ShapeData        `json:"shapes"`
}

type renameRequest struct {
	Name string `json:"name"`
}

// duplicateRequest is the name of the new collage.
type duplicateRequest struct {
	Name string `json:"name"`
}

// summaryResponse is a list entry; POST and PATCH return it too. It has no
// settings, because they can be large (see detailResponse).
type summaryResponse struct {
	ID         uint   `json:"id"`
	Name       string `json:"name"`
	PhotoCount int    `json:"photoCount"`
	// SizeBytes is the storage that the collage uses: photo files and JSON
	// data (settings and props).
	SizeBytes int64     `json:"sizeBytes"`
	UpdatedAt time.Time `json:"updatedAt"`
	// ThumbnailUpdatedAt is the version of the thumbnail, or null if the
	// collage has none.
	ThumbnailUpdatedAt *time.Time `json:"thumbnailUpdatedAt"`
}

// duplicateResponse is the new collage of a duplicate plus the number of
// photos that were not copied (file missing).
type duplicateResponse struct {
	summaryResponse
	SkippedPhotos int `json:"skippedPhotos"`
}

// createImportRequest is the size of the package file in bytes.
type createImportRequest struct {
	Size int64 `json:"size"`
}

// createImportResponse tells the client how to cut the package file.
type createImportResponse struct {
	ID         string `json:"id"`
	ChunkSize  int64  `json:"chunkSize"`
	ChunkCount int    `json:"chunkCount"`
}

// importResponse is the new collage of a package import plus the problems of
// the package (never null).
type importResponse struct {
	summaryResponse
	Warnings []ImportWarning `json:"warnings"`
}

// detailResponse is the full collage for the editor.
type detailResponse struct {
	ID       uint         `json:"id"`
	Name     string       `json:"name"`
	Settings jsoncol.JSON `json:"settings"`
	// UpdatedAt and ThumbnailUpdatedAt give the editor the stale check of
	// the thumbnail (null or older than UpdatedAt).
	UpdatedAt          time.Time   `json:"updatedAt"`
	ThumbnailUpdatedAt *time.Time  `json:"thumbnailUpdatedAt"`
	Photos             []PhotoView `json:"photos"`
	Texts              []TextData  `json:"texts"`
	Shapes             []ShapeData `json:"shapes"`
}

func toSummaryResponse(s Summary) summaryResponse {
	return summaryResponse{
		ID:         s.ID,
		Name:       s.Name,
		PhotoCount: s.PhotoCount,
		SizeBytes:  s.SizeBytes,
		UpdatedAt:  s.UpdatedAt,

		ThumbnailUpdatedAt: s.ThumbnailUpdatedAt,
	}
}

func toDetailResponse(d *Detail) detailResponse {
	return detailResponse{
		ID:                 d.ID,
		Name:               d.Name,
		Settings:           d.Settings,
		UpdatedAt:          d.UpdatedAt,
		ThumbnailUpdatedAt: d.ThumbnailUpdatedAt,
		Photos:             d.Photos,
		Texts:              d.Texts,
		Shapes:             d.Shapes,
	}
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) error {
	summaries, err := h.service.List(r.Context(), auth.UserID(r))
	if err != nil {
		return err
	}
	resp := make([]summaryResponse, len(summaries))
	for i, s := range summaries {
		resp[i] = toSummaryResponse(s)
	}
	httpapi.WriteJSON(w, http.StatusOK, resp)
	return nil
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) error {
	var req createRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	summary, err := h.service.Create(r.Context(), auth.UserID(r), req.Name, req.Settings)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusCreated, toSummaryResponse(*summary))
	return nil
}

func (h *Handler) get(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	d, err := h.service.Detail(r.Context(), auth.UserID(r), id)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, toDetailResponse(d))
	return nil
}

func (h *Handler) rename(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	var req renameRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	summary, err := h.service.Rename(r.Context(), auth.UserID(r), id, req.Name)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, toSummaryResponse(*summary))
	return nil
}

func (h *Handler) delete(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	if err := h.service.Delete(r.Context(), auth.UserID(r), id); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (h *Handler) duplicate(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	var req duplicateRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	res, err := h.service.Duplicate(r.Context(), auth.UserID(r), id, req.Name)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusCreated, duplicateResponse{
		summaryResponse: toSummaryResponse(res.Summary),
		SkippedPhotos:   res.SkippedPhotos,
	})
	return nil
}

// exportPackage streams the collage as a package file. A HEAD request checks
// only that the collage exists and belongs to the user: it gets the same
// headers, but the package is not made.
func (h *Handler) exportPackage(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	if r.Method == http.MethodHead {
		c, err := h.service.Get(r.Context(), auth.UserID(r), id)
		if err != nil {
			return err
		}
		setPackageHeaders(w, PackageFileName(c.Name))
		w.WriteHeader(http.StatusOK)
		return nil
	}
	pkg, err := h.service.Package(r.Context(), auth.UserID(r), id)
	if err != nil {
		return err
	}
	setPackageHeaders(w, pkg.FileName())
	if err := pkg.Write(r.Context(), w); err != nil {
		// The response has started. Abort the connection, so that the client
		// does not take the incomplete file as complete.
		slog.Error("export collage", "collage", id, "err", err)
		panic(http.ErrAbortHandler)
	}
	return nil
}

// setPackageHeaders sets the response headers of a package download. The
// type is not application/zip, so that browsers do not unpack or rename the
// file.
func setPackageHeaders(w http.ResponseWriter, fileName string) {
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": fileName}))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
}

// createImport opens an upload for a collage package.
func (h *Handler) createImport(w http.ResponseWriter, r *http.Request) error {
	var req createImportRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	u, err := h.uploads.Create(r.Context(), auth.UserID(r), req.Size)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusCreated, createImportResponse{
		ID: u.ID, ChunkSize: u.ChunkSize, ChunkCount: u.ChunkCount,
	})
	return nil
}

// chunkTimeout returns the time that a client has to send a chunk of chunkSize
// bytes: 2 minutes plus 1 minute per MiB.
func chunkTimeout(chunkSize int64) time.Duration {
	return 2*time.Minute + time.Duration(chunkSize>>20)*time.Minute
}

// writeImportChunk stores one chunk of a package from the raw request body
// (Content-Type application/octet-stream, else 415). A body that is not
// received within chunkTimeout gives 408.
func (h *Handler) writeImportChunk(w http.ResponseWriter, r *http.Request) error {
	conn := http.NewResponseController(w)
	// The desktop app has no network connection and no deadline.
	err := conn.SetReadDeadline(time.Now().Add(chunkTimeout(h.uploads.chunkSize)))
	if err != nil && !errors.Is(err, http.ErrNotSupported) {
		return fmt.Errorf("set read deadline: %w", err)
	}
	if mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type")); err != nil || mediaType != "application/octet-stream" {
		httpapi.WriteError(w, http.StatusUnsupportedMediaType, apperr.KeyUnsupportedMediaType,
			"Content-Type must be application/octet-stream")
		return nil
	}
	if err = h.storeImportChunk(r); err != nil {
		// Read the rest of the chunk. Else the server closes the connection
		// while the client still sends, and the client can miss the error.
		if _, restErr := io.CopyN(io.Discard, r.Body, h.uploads.chunkSize+1); restErr != io.EOF {
			// The body did not end. Close the connection and keep the deadline:
			// the server can still try to read the rest after the response.
			w.Header().Set("Connection", "close")
			return err
		}
	}
	// The deadline must not stop the next request on the same connection.
	_ = conn.SetReadDeadline(time.Time{})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// storeImportChunk stores the body of r as the chunk of the path of r.
func (h *Handler) storeImportChunk(r *http.Request) error {
	number, err := strconv.Atoi(r.PathValue("number"))
	if err != nil {
		return apperr.Validation(apperr.KeyInvalidRequest, nil, "invalid chunk number")
	}
	return h.uploads.WriteChunk(auth.UserID(r), r.PathValue("id"), number, r.ContentLength, r.Body)
}

// maxFinishBody is the maximum size of the unused body of finishImport.
const maxFinishBody = 1 << 10

// finishImport makes a new collage from the uploaded package. The request
// body is not used.
func (h *Handler) finishImport(w http.ResponseWriter, r *http.Request) error {
	// net/http cancels the context of a disconnected client only after the
	// body is read. The import can wait and run for a long time.
	if _, err := io.Copy(io.Discard, http.MaxBytesReader(w, r.Body, maxFinishBody)); err != nil {
		return err
	}
	userID := auth.UserID(r)
	var res *ImportResult
	err := h.uploads.Finish(r.Context(), userID, r.PathValue("id"),
		func(ctx context.Context, content io.ReaderAt, size int64) (err error) {
			res, err = h.service.Import(ctx, userID, content, size)
			return err
		})
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusCreated, importResponse{
		summaryResponse: toSummaryResponse(res.Summary),
		Warnings:        res.Warnings,
	})
	return nil
}

func (h *Handler) cancelImport(w http.ResponseWriter, r *http.Request) error {
	h.uploads.Cancel(auth.UserID(r), r.PathValue("id"))
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// setThumbnail sets the thumbnail from the raw request body (Content-Type
// image/jpeg, image/png or image/webp). The body is limited to
// MaxThumbnailBytes (413 if larger).
func (h *Handler) setThumbnail(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	body := http.MaxBytesReader(w, r.Body, MaxThumbnailBytes)
	if err := h.service.SetThumbnail(r.Context(), auth.UserID(r), id, r.Header.Get("Content-Type"), body); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// thumbnail serves the thumbnail JPEG. The client adds ?v=<version> to the
// URL, so it can be cached forever.
func (h *Handler) thumbnail(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	f, updatedAt, err := h.service.OpenThumbnail(r.Context(), auth.UserID(r), id)
	if err != nil {
		return err
	}
	defer f.Close()
	httpapi.ServeImmutable(w, r, "image/jpeg", updatedAt, f)
	return nil
}

func (h *Handler) saveLayout(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	var req layoutRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	if err := h.service.SaveLayout(r.Context(), auth.UserID(r), id, Layout{
		Settings: req.Settings,
		Photos:   req.Photos,
		Texts:    req.Texts,
		Shapes:   req.Shapes,
	}); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

package collage

import (
	"net/http"
	"time"

	"collageomat/internal/auth"
	"collageomat/internal/httpapi"
	"collageomat/internal/jsoncol"
)

// Handler serves the collage API under /api/collages. It implements
// httpapi.Module.
type Handler struct {
	service *Service
}

// NewHandler returns the collage HTTP handler.
func NewHandler(service *Service) *Handler {
	return &Handler{service: service}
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
	handle("PUT /api/collages/{id}/layout", h.saveLayout)
	handle("PUT /api/collages/{id}/thumbnail", h.setThumbnail)
	handle("GET /api/collages/{id}/thumbnail", h.thumbnail)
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

// summaryResponse is a list entry; POST and PATCH return it too.
type summaryResponse struct {
	ID         uint         `json:"id"`
	Name       string       `json:"name"`
	Settings   jsoncol.JSON `json:"settings"`
	PhotoCount int          `json:"photoCount"`
	// SizeBytes is the sum of the stored photo file sizes.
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
		Settings:   s.Settings,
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

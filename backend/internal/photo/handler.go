package photo

import (
	"net/http"

	"collageomat/internal/auth"
	"collageomat/internal/collage"
	"collageomat/internal/httpapi"
)

// Handler serves the photo API under /api/collages/{id}/... It implements
// httpapi.Module.
type Handler struct {
	svc *Service
}

// NewHandler returns the photo HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

// RegisterRoutes implements httpapi.Module. All routes need a session.
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	handle := httpapi.Router(mux, requireAuth)
	handle("POST /api/collages/{id}/import", h.importAssets)
	handle("POST /api/collages/{id}/uploads", h.upload)
	handle("POST /api/collages/{id}/photos/{photoId}/copy", h.copy)
	handle("DELETE /api/collages/{id}/photos/{photoId}", h.delete)
	handle("GET /api/collages/{id}/photos/{photoId}/file", h.file)
	handle("GET /api/collages/{id}/photos/{photoId}/thumb", h.thumb)
}

type importRequest struct {
	ConnectorID uint     `json:"connectorId"`
	AssetIDs    []string `json:"assetIds"`
	// Size is "preview" (default if empty) or "original".
	Size string `json:"size"`
}

type importResponse struct {
	Photos  []collage.PhotoView `json:"photos"`
	Skipped int                 `json:"skipped"`
	// PreviewFallbacks is the number of photos that were requested in
	// original size, but that the source delivered as preview (always 0
	// for uploads).
	PreviewFallbacks int `json:"previewFallbacks"`
}

func (h *Handler) importAssets(w http.ResponseWriter, r *http.Request) error {
	collageID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	var req importRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	size, err := ParseImageSize(req.Size)
	if err != nil {
		return err
	}
	res, err := h.svc.Import(r.Context(), auth.UserID(r), collageID, req.ConnectorID, req.AssetIDs, size)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, importResponse{
		Photos:           views(res.Photos),
		Skipped:          res.Skipped,
		PreviewFallbacks: res.PreviewFallbacks,
	})
	return nil
}

// upload stores one image file sent as the raw request body (Content-Type
// image/jpeg, image/png or image/webp). The body is limited to
// MaxUploadBytes (413 if larger).
func (h *Handler) upload(w http.ResponseWriter, r *http.Request) error {
	collageID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	body := http.MaxBytesReader(w, r.Body, MaxUploadBytes)
	res, err := h.svc.Upload(r.Context(), auth.UserID(r), collageID, r.Header.Get("Content-Type"), body)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, importResponse{Photos: views(res.Photos), Skipped: res.Skipped})
	return nil
}

// copy duplicates a photo in its collage and responds with the new photo.
func (h *Handler) copy(w http.ResponseWriter, r *http.Request) error {
	collageID, photoID, err := pathIDs(r)
	if err != nil {
		return err
	}
	p, err := h.svc.Copy(r.Context(), auth.UserID(r), collageID, photoID)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusCreated, p.View())
	return nil
}

func (h *Handler) delete(w http.ResponseWriter, r *http.Request) error {
	collageID, photoID, err := pathIDs(r)
	if err != nil {
		return err
	}
	if err := h.svc.Delete(r.Context(), auth.UserID(r), collageID, photoID); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// file serves the image bytes. A photo file never changes (a new import is a
// new photo id), so it can be cached forever.
func (h *Handler) file(w http.ResponseWriter, r *http.Request) error {
	collageID, photoID, err := pathIDs(r)
	if err != nil {
		return err
	}
	p, f, err := h.svc.OpenFile(r.Context(), auth.UserID(r), collageID, photoID)
	if err != nil {
		return err
	}
	defer f.Close()
	httpapi.ServeImmutable(w, r, p.MimeType, p.CreatedAt, f)
	return nil
}

// thumb serves the small JPEG of a photo. Like the photo file it never
// changes, so it can be cached forever.
func (h *Handler) thumb(w http.ResponseWriter, r *http.Request) error {
	collageID, photoID, err := pathIDs(r)
	if err != nil {
		return err
	}
	p, f, err := h.svc.OpenThumb(r.Context(), auth.UserID(r), collageID, photoID)
	if err != nil {
		return err
	}
	defer f.Close()
	httpapi.ServeImmutable(w, r, "image/jpeg", p.CreatedAt, f)
	return nil
}

// pathIDs parses the path parameters id (collage) and photoId.
func pathIDs(r *http.Request) (collageID, photoID uint, err error) {
	if collageID, err = httpapi.PathID(r, "id"); err != nil {
		return 0, 0, err
	}
	if photoID, err = httpapi.PathID(r, "photoId"); err != nil {
		return 0, 0, err
	}
	return collageID, photoID, nil
}

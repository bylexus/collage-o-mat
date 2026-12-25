package immich

import (
	"net/http"

	"collageomat/internal/auth"
	"collageomat/internal/connector"
	"collageomat/internal/httpapi"
)

// Handler serves the Immich routes of a connector
// (/api/connectors/{id}/immich/...). It implements httpapi.Module.
type Handler struct {
	svc *Service
}

// NewHandler returns the Immich HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

// RegisterRoutes implements httpapi.Module. All routes need a session.
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	handle := httpapi.Router(mux, requireAuth)
	handle("GET /api/connectors/{id}/immich/albums", h.albums)
	handle("GET /api/connectors/{id}/immich/albums/{albumId}/assets", h.albumAssets)
	handle("GET /api/connectors/{id}/immich/assets/{assetId}/thumbnail", h.thumbnail)
}

type albumResponse struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	AssetCount int    `json:"assetCount"`
	// ThumbnailAssetID is null if the album has no thumbnail.
	ThumbnailAssetID *string `json:"thumbnailAssetId"`
}

type assetResponse struct {
	ID       string `json:"id"`
	FileName string `json:"fileName"`
	Width    int    `json:"width"`
	Height   int    `json:"height"`
	// MimeType is the MIME type of the original file (e.g. "image/heic").
	MimeType string `json:"mimeType"`
}

type assetPageResponse struct {
	Items []assetResponse `json:"items"`
	// NextPage is null on the last page.
	NextPage *int `json:"nextPage"`
}

func toAlbumResponse(a Album) albumResponse {
	resp := albumResponse{ID: a.ID, Name: a.AlbumName, AssetCount: a.AssetCount}
	if a.AlbumThumbnailAssetID != "" {
		resp.ThumbnailAssetID = &a.AlbumThumbnailAssetID
	}
	return resp
}

func toAssetPageResponse(p AssetPage) assetPageResponse {
	resp := assetPageResponse{Items: make([]assetResponse, len(p.Items))}
	for i, a := range p.Items {
		resp.Items[i] = assetResponse{
			ID:       a.ID,
			FileName: a.OriginalFileName,
			Width:    a.Width,
			Height:   a.Height,
			MimeType: a.OriginalMimeType,
		}
	}
	if p.NextPage > 0 {
		resp.NextPage = &p.NextPage
	}
	return resp
}

func (h *Handler) albums(w http.ResponseWriter, r *http.Request) error {
	connectorID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	albums, err := h.svc.Albums(r.Context(), auth.UserID(r), connectorID)
	if err != nil {
		return err
	}
	resp := make([]albumResponse, len(albums))
	for i, a := range albums {
		resp[i] = toAlbumResponse(a)
	}
	httpapi.WriteJSON(w, http.StatusOK, resp)
	return nil
}

func (h *Handler) albumAssets(w http.ResponseWriter, r *http.Request) error {
	connectorID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	page, err := connector.PageParam(r)
	if err != nil {
		return err
	}
	res, err := h.svc.AlbumAssets(r.Context(), auth.UserID(r), connectorID, r.PathValue("albumId"), page)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, toAssetPageResponse(res))
	return nil
}

func (h *Handler) thumbnail(w http.ResponseWriter, r *http.Request) error {
	connectorID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	body, contentType, err := h.svc.Thumbnail(r.Context(), auth.UserID(r), connectorID, r.PathValue("assetId"))
	if err != nil {
		return err
	}
	connector.WriteThumbnail(w, Type, connectorID, body, contentType)
	return nil
}

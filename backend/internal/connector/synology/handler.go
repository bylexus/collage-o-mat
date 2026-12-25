package synology

import (
	"context"
	"net/http"
	"strconv"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/connector"
	"collageomat/internal/httpapi"
)

// rootFolderParam is the folderId path value for the root folder.
const rootFolderParam = "root"

// Handler serves the Synology routes of a connector
// (/api/connectors/{id}/synology/...). It implements httpapi.Module.
type Handler struct {
	svc *Service
}

// NewHandler returns the Synology HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

// RegisterRoutes implements httpapi.Module. All routes need a session.
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	handle := httpapi.Router(mux, requireAuth)
	handle("GET /api/connectors/{id}/synology/albums", h.albums)
	handle("GET /api/connectors/{id}/synology/albums/{albumId}/assets", h.albumAssets)
	handle("GET /api/connectors/{id}/synology/shared-albums", h.sharedAlbums)
	handle("GET /api/connectors/{id}/synology/shared-albums/{albumId}/assets", h.sharedAlbumAssets)
	handle("GET /api/connectors/{id}/synology/folders/{folderId}", h.folder)
	handle("GET /api/connectors/{id}/synology/folders/{folderId}/assets", h.folderAssets)
	handle("GET /api/connectors/{id}/synology/shared-space", h.sharedSpace)
	handle("GET /api/connectors/{id}/synology/shared-space/folders/{folderId}", h.sharedSpaceFolder)
	handle("GET /api/connectors/{id}/synology/shared-space/folders/{folderId}/assets", h.sharedSpaceFolderAssets)
	handle("GET /api/connectors/{id}/synology/assets/{assetId}/thumbnail", h.thumbnail)
}

// All ids are decimal strings (the same JSON type as the Immich ids). The
// asset id of a photo of a shared album is "s:<albumId>:<itemId>", of a
// photo of the Shared Space "t:<itemId>".

type albumResponse struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	AssetCount int    `json:"assetCount"`
	// ThumbnailAssetID is always null (the Synology album list has no
	// cover).
	ThumbnailAssetID *string `json:"thumbnailAssetId"`
}

type assetResponse struct {
	ID       string `json:"id"`
	FileName string `json:"fileName"`
	// Width and Height are the displayed size (EXIF orientation applied).
	Width  int `json:"width"`
	Height int `json:"height"`
	// MimeType is derived from the file extension; "" if unknown.
	MimeType string `json:"mimeType"`
	// ThumbnailKey is the value of the query parameter key of the
	// thumbnail route.
	ThumbnailKey string `json:"thumbnailKey"`
}

type assetPageResponse struct {
	Items []assetResponse `json:"items"`
	// NextPage is null on the last page.
	NextPage *int `json:"nextPage"`
}

type sharedSpaceResponse struct {
	// Available is false if the account has no access to the Shared Space.
	Available bool `json:"available"`
}

type folderRefResponse struct {
	ID string `json:"id"`
	// Name is the last path segment ("" for the root folder).
	Name string `json:"name"`
	// Path is the full path, e.g. "/Ordner 1/Sub-Ordner 1" ("/" for the
	// root folder).
	Path string `json:"path"`
}

type folderResponse struct {
	folderRefResponse
	// ParentID is null for the root folder.
	ParentID *string             `json:"parentId"`
	Folders  []folderRefResponse `json:"folders"`
}

func formatID(id int64) string { return strconv.FormatInt(id, 10) }

func toFolderRefResponse(f Folder) folderRefResponse {
	return folderRefResponse{ID: formatID(f.ID), Name: FolderName(f), Path: f.Name}
}

func toFolderResponse(c FolderContent) folderResponse {
	resp := folderResponse{
		folderRefResponse: toFolderRefResponse(c.Folder),
		Folders:           make([]folderRefResponse, len(c.Subfolders)),
	}
	if !c.Folder.IsRoot() {
		parent := formatID(c.Folder.Parent)
		resp.ParentID = &parent
	}
	for i, f := range c.Subfolders {
		resp.Folders[i] = toFolderRefResponse(f)
	}
	return resp
}

// toAssetPageResponse converts a page of items. origin gives the form of the
// asset ids (its ItemID is ignored): assetRef{} for items of the account's
// own library, assetRef{AlbumID: id} for items of a shared album,
// assetRef{SharedSpace: true} for items of the Shared Space.
func toAssetPageResponse(p ItemPage, origin assetRef) assetPageResponse {
	resp := assetPageResponse{Items: make([]assetResponse, len(p.Items))}
	for i, it := range p.Items {
		ref := origin
		ref.ItemID = it.ID
		resp.Items[i] = assetResponse{
			ID:           ref.String(),
			FileName:     it.Filename,
			Width:        it.Additional.Resolution.Width,
			Height:       it.Additional.Resolution.Height,
			MimeType:     MimeType(it.Filename),
			ThumbnailKey: it.Additional.Thumbnail.CacheKey,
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
		resp[i] = albumResponse{ID: formatID(a.ID), Name: a.Name, AssetCount: a.ItemCount}
	}
	httpapi.WriteJSON(w, http.StatusOK, resp)
	return nil
}

func (h *Handler) albumAssets(w http.ResponseWriter, r *http.Request) error {
	connectorID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	albumID, err := pathInt64(r, "albumId")
	if err != nil {
		return err
	}
	page, err := connector.PageParam(r)
	if err != nil {
		return err
	}
	res, err := h.svc.AlbumItems(r.Context(), auth.UserID(r), connectorID, albumID, page)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, toAssetPageResponse(res, assetRef{}))
	return nil
}

func (h *Handler) sharedAlbums(w http.ResponseWriter, r *http.Request) error {
	connectorID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	albums, err := h.svc.SharedAlbums(r.Context(), auth.UserID(r), connectorID)
	if err != nil {
		return err
	}
	// The passphrase of the albums is not part of the response.
	resp := make([]albumResponse, len(albums))
	for i, a := range albums {
		resp[i] = albumResponse{ID: formatID(a.ID), Name: a.Name, AssetCount: a.ItemCount}
	}
	httpapi.WriteJSON(w, http.StatusOK, resp)
	return nil
}

func (h *Handler) sharedAlbumAssets(w http.ResponseWriter, r *http.Request) error {
	connectorID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	albumID, err := pathInt64(r, "albumId")
	if err != nil {
		return err
	}
	page, err := connector.PageParam(r)
	if err != nil {
		return err
	}
	res, err := h.svc.SharedAlbumItems(r.Context(), auth.UserID(r), connectorID, albumID, page)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, toAssetPageResponse(res, assetRef{AlbumID: albumID}))
	return nil
}

func (h *Handler) folder(w http.ResponseWriter, r *http.Request) error {
	return h.writeFolder(w, r, h.svc.Folder)
}

func (h *Handler) folderAssets(w http.ResponseWriter, r *http.Request) error {
	return h.writeFolderAssets(w, r, h.svc.FolderItems, assetRef{})
}

func (h *Handler) sharedSpace(w http.ResponseWriter, r *http.Request) error {
	connectorID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	available, err := h.svc.SharedSpaceAvailable(r.Context(), auth.UserID(r), connectorID)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, sharedSpaceResponse{Available: available})
	return nil
}

func (h *Handler) sharedSpaceFolder(w http.ResponseWriter, r *http.Request) error {
	return h.writeFolder(w, r, h.svc.SharedSpaceFolder)
}

func (h *Handler) sharedSpaceFolderAssets(w http.ResponseWriter, r *http.Request) error {
	return h.writeFolderAssets(w, r, h.svc.SharedSpaceFolderItems, assetRef{SharedSpace: true})
}

// writeFolder answers a folder route with the folder that load returns
// (Service.Folder or Service.SharedSpaceFolder).
func (h *Handler) writeFolder(w http.ResponseWriter, r *http.Request,
	load func(ctx context.Context, userID, connectorID uint, folderID int64) (FolderContent, error)) error {
	connectorID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	folderID, err := folderParam(r)
	if err != nil {
		return err
	}
	res, err := load(r.Context(), auth.UserID(r), connectorID, folderID)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, toFolderResponse(res))
	return nil
}

// writeFolderAssets answers a folder assets route with the page that load
// returns (Service.FolderItems or Service.SharedSpaceFolderItems); origin
// gives the form of the asset ids (see toAssetPageResponse).
func (h *Handler) writeFolderAssets(w http.ResponseWriter, r *http.Request,
	load func(ctx context.Context, userID, connectorID uint, folderID int64, page int) (ItemPage, error), origin assetRef) error {
	connectorID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	folderID, err := folderParam(r)
	if err != nil {
		return err
	}
	page, err := connector.PageParam(r)
	if err != nil {
		return err
	}
	res, err := load(r.Context(), auth.UserID(r), connectorID, folderID, page)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, toAssetPageResponse(res, origin))
	return nil
}

func (h *Handler) thumbnail(w http.ResponseWriter, r *http.Request) error {
	connectorID, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	// assetId is "<itemId>", "s:<albumId>:<itemId>" or "t:<itemId>"; the
	// service parses it.
	body, contentType, err := h.svc.Thumbnail(r.Context(), auth.UserID(r), connectorID, r.PathValue("assetId"), r.URL.Query().Get("key"))
	if err != nil {
		return err
	}
	connector.WriteThumbnail(w, Type, connectorID, body, contentType)
	return nil
}

// pathInt64 parses a positive decimal Synology id from the path value name.
func pathInt64(r *http.Request, name string) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue(name), 10, 64)
	if err != nil || id <= 0 {
		return 0, apperr.Validation(apperr.KeyInvalidRequest, nil, "invalid %s", name)
	}
	return id, nil
}

// folderParam parses the path value folderId: "root" (RootFolderID) or a
// positive number.
func folderParam(r *http.Request) (int64, error) {
	if r.PathValue("folderId") == rootFolderParam {
		return RootFolderID, nil
	}
	return pathInt64(r, "folderId")
}

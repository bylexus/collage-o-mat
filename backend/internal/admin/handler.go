package admin

import (
	"bytes"
	"net/http"
	"time"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/httpapi"
)

// Handler serves the user management API under /api/admin/users. It
// implements httpapi.Module.
type Handler struct {
	service      *Service
	requireAdmin httpapi.Middleware
}

// NewHandler returns the admin HTTP handler. requireAdmin is the admin check
// (auth.Handler.RequireAdmin); it runs behind requireAuth.
func NewHandler(service *Service, requireAdmin httpapi.Middleware) *Handler {
	return &Handler{service: service, requireAdmin: requireAdmin}
}

// RegisterRoutes implements httpapi.Module. All routes need a session of an
// admin.
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	handle := httpapi.Router(mux, requireAuth, h.requireAdmin)
	handle("GET /api/admin/users", h.list)
	handle("POST /api/admin/users", h.create)
	handle("PATCH /api/admin/users/{id}", h.update)
	handle("DELETE /api/admin/users/{id}", h.delete)
	handle("GET /api/admin/users/{id}/avatar", h.avatar)
}

// createRequest is the create dialog. A missing or null maxStorageBytes
// gives the user the server default limit; a missing or null language
// gives the browser language preference.
type createRequest struct {
	Username        string  `json:"username"`
	Password        string  `json:"password"`
	IsAdmin         bool    `json:"isAdmin"`
	MaxStorageBytes *int64  `json:"maxStorageBytes"`
	Language        *string `json:"language"`
}

// updateRequest is the edit dialog. isAdmin, isActive, maxStorageBytes and
// language are required (maxStorageBytes null = server default, language
// null = browser language preference); an empty or missing newPassword
// keeps the password.
type updateRequest struct {
	IsAdmin         *bool                    `json:"isAdmin"`
	IsActive        *bool                    `json:"isActive"`
	MaxStorageBytes httpapi.Nullable[int64]  `json:"maxStorageBytes"`
	Language        httpapi.Nullable[string] `json:"language"`
	NewPassword     string                   `json:"newPassword"`
}

// userResponse is a user of the admin user list; create and update return
// it too.
type userResponse struct {
	ID        uint      `json:"id"`
	Username  string    `json:"username"`
	IsAdmin   bool      `json:"isAdmin"`
	IsActive  bool      `json:"isActive"`
	CreatedAt time.Time `json:"createdAt"`
	// AvatarVersion is the unix milliseconds of the last avatar change, or
	// null if the user has no avatar.
	AvatarVersion *int64 `json:"avatarVersion"`
	// LastActiveAt is the time of the last login or authenticated request
	// (precision: 1 hour), or null if no activity is recorded.
	LastActiveAt *time.Time `json:"lastActiveAt"`
	CollageCount int        `json:"collageCount"`
	PhotoCount   int        `json:"photoCount"`
	// UsedStorageBytes is the used storage of the user: photo files and JSON
	// data of the collages.
	UsedStorageBytes int64 `json:"usedStorageBytes"`
	// MaxStorageBytes is the own storage limit (0 = unlimited), or null if
	// the user has the server default.
	MaxStorageBytes *int64 `json:"maxStorageBytes"`
	// EffectiveMaxStorageBytes is the own limit or the server default;
	// 0 = unlimited.
	EffectiveMaxStorageBytes int64 `json:"effectiveMaxStorageBytes"`
	// Language is the UI language setting ("en", "de"), or null for the
	// browser language preference.
	Language *string `json:"language"`
}

func newUserResponse(u *UserSummary) userResponse {
	return userResponse{
		ID:            u.ID,
		Username:      u.Username,
		IsAdmin:       u.IsAdmin,
		IsActive:      u.IsActive,
		CreatedAt:     u.CreatedAt,
		AvatarVersion: u.AvatarVersion,
		LastActiveAt:  u.LastActiveAt,
		CollageCount:  u.CollageCount,
		PhotoCount:    u.PhotoCount,

		UsedStorageBytes:         u.UsedStorageBytes,
		MaxStorageBytes:          u.MaxStorageBytes,
		EffectiveMaxStorageBytes: u.EffectiveMaxStorageBytes,
		Language:                 u.Language,
	}
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) error {
	users, err := h.service.ListUsers(r.Context())
	if err != nil {
		return err
	}
	out := make([]userResponse, len(users))
	for i := range users {
		out[i] = newUserResponse(&users[i])
	}
	httpapi.WriteJSON(w, http.StatusOK, out)
	return nil
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) error {
	var req createRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	u, err := h.service.CreateUser(r.Context(), auth.User{
		Username: req.Username, IsAdmin: req.IsAdmin, MaxStorageBytes: req.MaxStorageBytes, Language: req.Language,
	}, req.Password)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusCreated, newUserResponse(u))
	return nil
}

func (h *Handler) update(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	var req updateRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	if req.IsAdmin == nil || req.IsActive == nil || !req.MaxStorageBytes.Set || !req.Language.Set {
		return apperr.Validation(apperr.KeyInvalidRequest, nil,
			"isAdmin, isActive, maxStorageBytes and language are required")
	}
	u, err := h.service.UpdateUser(r.Context(), auth.UserID(r), id, auth.UserUpdate{
		IsAdmin:         *req.IsAdmin,
		IsActive:        *req.IsActive,
		MaxStorageBytes: req.MaxStorageBytes.Value,
		Language:        req.Language.Value,
	}, req.NewPassword)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, newUserResponse(u))
	return nil
}

func (h *Handler) delete(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	if err := h.service.DeleteUser(r.Context(), auth.UserID(r), id); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// avatar serves the avatar image of the user id, 404 if none is set. The
// frontend adds the avatar version (?v=) to the URL.
func (h *Handler) avatar(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	a, err := h.service.Avatar(r.Context(), id)
	if err != nil {
		return err
	}
	httpapi.ServeImmutable(w, r, a.MimeType, a.UpdatedAt, bytes.NewReader(a.Data))
	return nil
}

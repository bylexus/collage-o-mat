package profile

import (
	"bytes"
	"net/http"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/httpapi"
)

// Handler serves the profile API under /api/profile. It implements
// httpapi.Module.
type Handler struct {
	service   *Service
	passwords Passwords
	storage   Storage
	// mode is the auth mode: no password change in auth.ModeDesktop; it is
	// also the appMode of the user DTO.
	mode auth.Mode
}

// NewHandler returns the profile HTTP handler for the auth mode mode.
// passwords changes the password, storage gives the storage usage.
func NewHandler(service *Service, passwords Passwords, storage Storage, mode auth.Mode) *Handler {
	return &Handler{service: service, passwords: passwords, storage: storage, mode: mode}
}

// RegisterRoutes implements httpapi.Module. All routes need a session. In
// auth.ModeDesktop the password change is not registered.
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	handle := httpapi.Router(mux, requireAuth)
	if h.mode != auth.ModeDesktop {
		handle("PUT /api/profile/password", h.changePassword)
	}
	handle("PUT /api/profile/avatar", h.setAvatar)
	handle("DELETE /api/profile/avatar", h.deleteAvatar)
	handle("GET /api/profile/avatar", h.avatar)
	handle("PUT /api/profile/language", h.setLanguage)
	handle("GET /api/profile/storage", h.usage)
}

type changePasswordRequest struct {
	CurrentPassword string `json:"currentPassword"`
	NewPassword     string `json:"newPassword"`
}

func (h *Handler) changePassword(w http.ResponseWriter, r *http.Request) error {
	var req changePasswordRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	if err := h.passwords.ChangePassword(
		r.Context(), auth.UserID(r), auth.SessionID(r), auth.ClientIP(r), req.CurrentPassword, req.NewPassword,
	); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// languageRequest sets the UI language. language is required: "en", "de"
// or null (browser language preference).
type languageRequest struct {
	Language httpapi.Nullable[string] `json:"language"`
}

// setLanguage sets the UI language of the logged-in user and answers with
// the user DTO.
func (h *Handler) setLanguage(w http.ResponseWriter, r *http.Request) error {
	var req languageRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	if !req.Language.Set {
		return apperr.Validation(apperr.KeyInvalidRequest, nil, "language is required")
	}
	u, err := h.service.SetLanguage(r.Context(), auth.UserID(r), req.Language.Value)
	if err != nil {
		return err
	}
	resp, err := auth.NewUserResponse(r.Context(), u, h.service, h.mode)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, resp)
	return nil
}

// storageResponse is the photo storage usage of the logged-in user.
type storageResponse struct {
	UsedBytes int64 `json:"usedBytes"`
	// LimitBytes is the effective limit (own or server default);
	// 0 = unlimited.
	LimitBytes int64 `json:"limitBytes"`
}

// usage answers with the storage usage of the logged-in user.
func (h *Handler) usage(w http.ResponseWriter, r *http.Request) error {
	used, limit, err := h.storage.Usage(r.Context(), auth.UserID(r))
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, storageResponse{UsedBytes: used, LimitBytes: limit})
	return nil
}

// setAvatar sets the avatar of the logged-in user from the raw request body
// (Content-Type image/jpeg, image/png or image/webp). The body is limited to
// MaxAvatarBytes (413 if larger). It answers with the user DTO.
func (h *Handler) setAvatar(w http.ResponseWriter, r *http.Request) error {
	body := http.MaxBytesReader(w, r.Body, MaxAvatarBytes)
	if err := h.service.SetAvatar(r.Context(), auth.UserID(r), r.Header.Get("Content-Type"), body); err != nil {
		return err
	}
	return h.writeUser(w, r)
}

// deleteAvatar removes the avatar of the logged-in user (also when none is
// set) and answers with the user DTO.
func (h *Handler) deleteAvatar(w http.ResponseWriter, r *http.Request) error {
	if err := h.service.DeleteAvatar(r.Context(), auth.UserID(r)); err != nil {
		return err
	}
	return h.writeUser(w, r)
}

// avatar serves the avatar image of the logged-in user, 404 if none is set.
// The frontend adds the avatar version (?v=) to the URL, so a new avatar has
// a new URL.
func (h *Handler) avatar(w http.ResponseWriter, r *http.Request) error {
	a, err := h.service.Avatar(r.Context(), auth.UserID(r))
	if err != nil {
		return err
	}
	httpapi.ServeImmutable(w, r, a.MimeType, a.UpdatedAt, bytes.NewReader(a.Data))
	return nil
}

// writeUser answers 200 with the user DTO of the logged-in user (same shape
// as GET /api/auth/me).
func (h *Handler) writeUser(w http.ResponseWriter, r *http.Request) error {
	resp, err := auth.NewUserResponse(r.Context(), auth.UserFromContext(r.Context()), h.service, h.mode)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, resp)
	return nil
}

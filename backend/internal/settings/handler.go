package settings

import (
	"net/http"

	"collageomat/internal/httpapi"
)

// Handler serves the system settings API under /api/admin/settings. It
// implements httpapi.Module.
type Handler struct {
	service      *Service
	requireAdmin httpapi.Middleware
}

// NewHandler returns the settings HTTP handler. requireAdmin is the admin
// check (auth.Handler.RequireAdmin); it runs behind requireAuth.
func NewHandler(service *Service, requireAdmin httpapi.Middleware) *Handler {
	return &Handler{service: service, requireAdmin: requireAdmin}
}

// RegisterRoutes implements httpapi.Module. All routes need a session of an
// admin.
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	handle := httpapi.Router(mux, requireAuth, h.requireAdmin)
	handle("GET /api/admin/settings", h.get)
	handle("PUT /api/admin/settings", h.put)
}

func (h *Handler) get(w http.ResponseWriter, r *http.Request) error {
	s, err := h.service.Get(r.Context())
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, s)
	return nil
}

// put replaces the settings with the request body (the full Settings
// object) and answers with the stored settings. A field that is missing in
// the body keeps its current value.
func (h *Handler) put(w http.ResponseWriter, r *http.Request) error {
	req, err := h.service.Get(r.Context())
	if err != nil {
		return err
	}
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	s, err := h.service.Update(r.Context(), req)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, s)
	return nil
}

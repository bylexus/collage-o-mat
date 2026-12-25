package connector

import (
	"encoding/json"
	"net/http"

	"collageomat/internal/auth"
	"collageomat/internal/httpapi"
)

// Handler serves the generic connector API (/api/connectors). It implements
// httpapi.Module.
type Handler struct {
	svc *Service
}

// NewHandler returns the connector handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

// RegisterRoutes implements httpapi.Module. All routes need a session.
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	handle := httpapi.Router(mux, requireAuth)
	handle("GET /api/connectors", h.list)
	handle("POST /api/connectors", h.create)
	handle("PUT /api/connectors/{id}", h.update)
	handle("DELETE /api/connectors/{id}", h.delete)
	handle("POST /api/connectors/{id}/test", h.test)
}

type createRequest struct {
	Type   string          `json:"type"`
	Name   string          `json:"name"`
	Config json.RawMessage `json:"config"`
}

type updateRequest struct {
	Name   string          `json:"name"`
	Config json.RawMessage `json:"config"`
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) error {
	list, err := h.svc.List(r.Context(), auth.UserID(r))
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, list)
	return nil
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) error {
	var req createRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}
	sum, err := h.svc.Create(r.Context(), auth.UserID(r), CreateInput(req))
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusCreated, sum)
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
	sum, err := h.svc.Update(r.Context(), auth.UserID(r), id, UpdateInput(req))
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, sum)
	return nil
}

func (h *Handler) delete(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	if err := h.svc.Delete(r.Context(), auth.UserID(r), id); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// test answers 200 also for a failed connection test (ok=false); HTTP errors
// are only for a missing connector or internal failures.
func (h *Handler) test(w http.ResponseWriter, r *http.Request) error {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		return err
	}
	res, err := h.svc.Test(r.Context(), auth.UserID(r), id)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, res)
	return nil
}

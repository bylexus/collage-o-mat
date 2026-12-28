// Package contact is the contact form of the landing page: visitors without
// a session send feedback or request a login. The form is protected by an
// ALTCHA proof-of-work captcha and by message limits; the message is sent by
// SMTP and is not stored.
package contact

import (
	"net/http"

	"collageomat-site/internal/httpx"
)

// Handler serves the contact API. All routes are public; package site maps
// the paths and methods to them.
type Handler struct {
	service *Service
}

// NewHandler returns the contact HTTP handler.
func NewHandler(service *Service) *Handler {
	return &Handler{service: service}
}

// Challenge serves GET /api/contact/challenge: a new captcha challenge for
// the ALTCHA widget.
func (h *Handler) Challenge(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	challenge, err := h.service.Challenge()
	if err != nil {
		httpx.WriteError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, challenge)
}

// sendRequest is the body of POST /api/contact.
type sendRequest struct {
	Type    string `json:"type"`
	Name    string `json:"name"`
	Email   string `json:"email"`
	Message string `json:"message"`
	// Altcha is the Base64 payload of the ALTCHA widget.
	Altcha string `json:"altcha"`
}

// Send serves POST /api/contact.
func (h *Handler) Send(w http.ResponseWriter, r *http.Request) {
	var req sendRequest
	if err := httpx.ReadJSON(w, r, &req); err != nil {
		httpx.WriteError(w, err)
		return
	}
	msg := Message{Type: req.Type, Name: req.Name, Email: req.Email, Text: req.Message}
	if err := h.service.Send(r.Context(), msg, req.Altcha, httpx.ClientIP(r)); err != nil {
		httpx.WriteError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

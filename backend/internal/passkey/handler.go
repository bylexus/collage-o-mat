package passkey

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/go-webauthn/webauthn/protocol"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/httpapi"
)

const (
	keyLoginFailed = "auth.passkeyFailed"
	msgLoginFailed = "passkey sign-in failed"
)

// SessionStarter starts the session after a successful login and writes the
// response (cookie + user DTO). auth.Handler implements it, main.go wires
// it.
type SessionStarter interface {
	// StartSession logs the active user in and resets the limiter key (see
	// auth.Handler.StartSession).
	StartSession(w http.ResponseWriter, r *http.Request, user *auth.User, limiterKey string)
}

// Handler serves the passkey management of the logged-in user under
// /api/profile/passkeys and the passkey login under /api/auth/passkey. It
// implements httpapi.Module.
type Handler struct {
	service *Service
	// avatars gives the avatar version of the user DTO.
	avatars auth.AvatarVersions
	// limiter is the limiter of the password login (same instance): failed
	// passkey logins count in it.
	limiter  *auth.LoginLimiter
	sessions SessionStarter
}

// NewHandler returns the passkey HTTP handler. limiter must be the instance
// of the password login; sessions starts the session after a passkey login;
// avatars gives the avatar version of the user DTO.
func NewHandler(
	service *Service, limiter *auth.LoginLimiter, sessions SessionStarter, avatars auth.AvatarVersions,
) *Handler {
	return &Handler{service: service, limiter: limiter, sessions: sessions, avatars: avatars}
}

// RegisterRoutes implements httpapi.Module. The login routes are public;
// all other routes need a session.
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	mux.HandleFunc("POST /api/auth/passkey/begin", h.beginLogin)
	mux.HandleFunc("POST /api/auth/passkey/finish", h.finishLogin)
	mux.Handle("GET /api/profile/passkeys", requireAuth(http.HandlerFunc(h.list)))
	mux.Handle("POST /api/profile/passkeys/begin", requireAuth(http.HandlerFunc(h.beginRegistration)))
	mux.Handle("POST /api/profile/passkeys/finish", requireAuth(http.HandlerFunc(h.finishRegistration)))
	mux.Handle("DELETE /api/profile/passkeys/{id}", requireAuth(http.HandlerFunc(h.delete)))
	mux.Handle("PUT /api/profile/passkey-only", requireAuth(http.HandlerFunc(h.setPasskeyOnly)))
}

// passkeyResponse is the DTO of a passkey (no credential data).
type passkeyResponse struct {
	ID        uint      `json:"id"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"createdAt"`
	// LastUsedAt is null if the passkey was never used for a login.
	LastUsedAt *time.Time `json:"lastUsedAt"`
}

func newPasskeyResponse(p Passkey) passkeyResponse {
	return passkeyResponse{ID: p.ID, Name: p.Name, CreatedAt: p.CreatedAt, LastUsedAt: p.LastUsedAt}
}

// list answers with the passkeys of the logged-in user, oldest first.
func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	passkeys, err := h.service.List(r.Context(), auth.UserID(r))
	if err != nil {
		httpapi.WriteServiceError(w, err)
		return
	}
	resp := make([]passkeyResponse, 0, len(passkeys))
	for _, p := range passkeys {
		resp = append(resp, newPasskeyResponse(p))
	}
	httpapi.WriteJSON(w, http.StatusOK, resp)
}

type beginRegistrationRequest struct {
	Name string `json:"name"`
}

// beginRegistrationResponse has the ceremony ID for the finish request and
// the options for navigator.credentials.create() (the "publicKey" member,
// in the JSON form of PublicKeyCredential.parseCreationOptionsFromJSON).
type beginRegistrationResponse struct {
	CeremonyID string                                      `json:"ceremonyId"`
	Options    protocol.PublicKeyCredentialCreationOptions `json:"options"`
}

// beginRegistration starts the registration of a new passkey.
func (h *Handler) beginRegistration(w http.ResponseWriter, r *http.Request) {
	var req beginRegistrationRequest
	if !httpapi.DecodeJSON(w, r, &req) {
		return
	}
	ceremonyID, options, err := h.service.BeginRegistration(
		r.Context(), auth.UserFromContext(r.Context()), req.Name,
	)
	if err != nil {
		httpapi.WriteServiceError(w, err)
		return
	}
	httpapi.WriteJSON(w, http.StatusOK, beginRegistrationResponse{CeremonyID: ceremonyID, Options: options})
}

// finishRegistrationRequest has the ceremony ID of the begin response and
// the JSON of PublicKeyCredential.toJSON() of the new credential.
type finishRegistrationRequest struct {
	CeremonyID string          `json:"ceremonyId"`
	Credential json.RawMessage `json:"credential"`
}

// finishRegistration verifies and stores the new passkey; it answers 201
// with the passkey DTO.
func (h *Handler) finishRegistration(w http.ResponseWriter, r *http.Request) {
	var req finishRegistrationRequest
	if !httpapi.DecodeJSON(w, r, &req) {
		return
	}
	if req.CeremonyID == "" || len(req.Credential) == 0 {
		httpapi.WriteError(w, http.StatusBadRequest, apperr.KeyInvalidRequest, "ceremonyId and credential are required")
		return
	}
	p, err := h.service.FinishRegistration(
		r.Context(), auth.UserFromContext(r.Context()), req.CeremonyID, req.Credential,
	)
	if err != nil {
		httpapi.WriteServiceError(w, err)
		return
	}
	httpapi.WriteJSON(w, http.StatusCreated, newPasskeyResponse(*p))
}

// delete deletes a passkey of the logged-in user (404 for an unknown passkey
// or a passkey of another user).
func (h *Handler) delete(w http.ResponseWriter, r *http.Request) {
	id, err := httpapi.PathID(r, "id")
	if err != nil {
		httpapi.WriteServiceError(w, err)
		return
	}
	if err := h.service.Delete(r.Context(), auth.UserID(r), id); err != nil {
		httpapi.WriteServiceError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// beginLoginResponse has the ceremony ID for the finish request and the
// options for navigator.credentials.get() (the "publicKey" member, in the
// JSON form of PublicKeyCredential.parseRequestOptionsFromJSON).
type beginLoginResponse struct {
	CeremonyID string                                     `json:"ceremonyId"`
	Options    protocol.PublicKeyCredentialRequestOptions `json:"options"`
}

// beginLogin starts a discoverable passkey login (public; the request body
// is ignored). Too many open ceremonies give 429.
func (h *Handler) beginLogin(w http.ResponseWriter, _ *http.Request) {
	ceremonyID, options, err := h.service.BeginLogin()
	if err != nil {
		httpapi.WriteServiceError(w, err)
		return
	}
	httpapi.WriteJSON(w, http.StatusOK, beginLoginResponse{CeremonyID: ceremonyID, Options: options})
}

// finishLoginRequest has the ceremony ID of the begin response, the typed
// username (optional; empty for the usernameless login) and the JSON of
// PublicKeyCredential.toJSON() of the assertion.
type finishLoginRequest struct {
	CeremonyID string          `json:"ceremonyId"`
	Username   string          `json:"username"`
	Credential json.RawMessage `json:"credential"`
}

// finishLogin verifies the passkey assertion and starts the session (200 +
// user DTO, like the password login). Every failure gives 401
// auth.passkeyFailed and counts in the login limiter (key: typed username or
// empty + client IP); a blocked key gives 429 auth.loginBlocked.
func (h *Handler) finishLogin(w http.ResponseWriter, r *http.Request) {
	var req finishLoginRequest
	if !httpapi.DecodeJSON(w, r, &req) {
		return
	}
	// Reject an oversized username before the limiter and the DB; no
	// limiter entry is stored for it.
	if auth.LoginUsernameTooLong(req.Username) {
		httpapi.WriteError(w, http.StatusUnauthorized, keyLoginFailed, msgLoginFailed)
		return
	}

	key := auth.LoginKey(req.Username, auth.ClientIP(r))
	if remaining, blocked := h.limiter.Blocked(key); blocked {
		httpapi.WriteServiceError(w, auth.BlockedLoginError(remaining))
		return
	}

	user, err := h.service.FinishLogin(r.Context(), req.CeremonyID, req.Username, req.Credential)
	if errors.Is(err, ErrLoginFailed) {
		h.limiter.Fail(key)
		httpapi.WriteError(w, http.StatusUnauthorized, keyLoginFailed, msgLoginFailed)
		return
	}
	if err != nil {
		httpapi.WriteServiceError(w, err)
		return
	}
	h.sessions.StartSession(w, r, user, key)
}

// passkeyOnlyRequest switches the passkey-only mode. enabled is required.
// enabled true needs currentPassword; enabled false needs newPassword (the
// new password of the password login).
type passkeyOnlyRequest struct {
	Enabled         *bool  `json:"enabled"`
	CurrentPassword string `json:"currentPassword"`
	NewPassword     string `json:"newPassword"`
}

// setPasskeyOnly enables or disables the passkey-only mode of the logged-in
// user and answers with the user DTO.
func (h *Handler) setPasskeyOnly(w http.ResponseWriter, r *http.Request) {
	var req passkeyOnlyRequest
	if !httpapi.DecodeJSON(w, r, &req) {
		return
	}
	if req.Enabled == nil {
		httpapi.WriteError(w, http.StatusBadRequest, apperr.KeyInvalidRequest, "enabled is required")
		return
	}
	ctx := r.Context()
	var err error
	if *req.Enabled {
		err = h.service.EnablePasskeyOnly(ctx, auth.UserID(r), auth.ClientIP(r), req.CurrentPassword)
	} else {
		err = h.service.DisablePasskeyOnly(ctx, auth.UserID(r), auth.SessionID(r), req.NewPassword)
	}
	if err != nil {
		httpapi.WriteServiceError(w, err)
		return
	}
	user := *auth.UserFromContext(ctx)
	user.PasswordLoginDisabled = *req.Enabled
	// Passkeys exist only in the server mode (no passkey module in the
	// desktop mode).
	resp, err := auth.NewUserResponse(ctx, &user, h.avatars, auth.ModeServer)
	if err != nil {
		httpapi.WriteServiceError(w, err)
		return
	}
	httpapi.WriteJSON(w, http.StatusOK, resp)
}

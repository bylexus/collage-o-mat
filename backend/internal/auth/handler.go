package auth

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"collageomat/internal/apperr"
	"collageomat/internal/httpapi"
)

// Handler serves the auth API and provides the RequireAuth and RequireAdmin
// middleware.
type Handler struct {
	users *GormStore
	// mode selects the routes (no login and logout in ModeDesktop) and is
	// the appMode of the user DTO.
	mode   Mode
	cookie CookieOptions
	// dummyHash is compared for unknown usernames so that the response time
	// is similar to a wrong password.
	dummyHash string
	// limiter blocks a (username, client IP) key after too many failed
	// logins.
	limiter *LoginLimiter
	// avatars gives the avatar version of the user DTO.
	avatars AvatarVersions
}

// AvatarVersions is the part of the profile domain that the user DTO needs.
// The profile package implements it (profile.Service), package app wires it;
// auth does not import profile (dependency inversion).
type AvatarVersions interface {
	// AvatarVersion returns the version of the avatar of the user (unix
	// milliseconds of its last change), or nil if the user has no avatar.
	AvatarVersion(ctx context.Context, userID uint) (*int64, error)
}

// NewHandler returns the auth handler. limiter counts the failed logins; pass
// the same instance to NewPasswordChanger, so that logins and password
// changes share the counter. avatars gives the avatar version of the user
// DTO. mode is the auth mode; in ModeDesktop the cookie options and the
// limiter are not used.
func NewHandler(
	users *GormStore, mode Mode, cookie CookieOptions, limiter *LoginLimiter, avatars AvatarVersions,
) (*Handler, error) {
	dummy, err := HashPassword(rand.Text())
	if err != nil {
		return nil, err
	}
	return &Handler{users: users, mode: mode, cookie: cookie, dummyHash: dummy, limiter: limiter, avatars: avatars}, nil
}

// RegisterRoutes implements httpapi.Module. In ModeDesktop only
// GET /api/auth/me is registered (no login, no logout).
func (h *Handler) RegisterRoutes(mux *http.ServeMux, requireAuth httpapi.Middleware) {
	if h.mode != ModeDesktop {
		public := httpapi.Router(mux)
		public("POST /api/auth/login", h.login)
		// Logout is public: it always clears the cookie and answers 204,
		// also with a missing, unknown or expired session.
		public("POST /api/auth/logout", h.logout)
	}
	httpapi.Router(mux, requireAuth)("GET /api/auth/me", h.me)
}

// RequireAuth loads the user and the session ID of the session cookie into
// the request context (see UserFromContext, SessionID) and extends the session if needed. Without a valid
// session, or if the user is inactive, it answers 401.
func (h *Handler) RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// A closed connection does not stop the session queries.
		dbCtx := context.WithoutCancel(r.Context())
		raw, sess, err := h.lookupSession(dbCtx, r)
		if err != nil {
			slog.Error("session lookup", "err", err)
			httpapi.WriteError(w, http.StatusInternalServerError, apperr.KeyInternal, "internal server error")
			return
		}
		if sess == nil {
			if raw != "" {
				h.clearCookie(w)
			}
			httpapi.WriteError(w, http.StatusUnauthorized, apperr.KeyUnauthorized, "unauthorized")
			return
		}
		if err := h.extendSession(dbCtx, w, raw, sess); err != nil {
			// The session is still valid; log and continue.
			slog.Error("session extend", "err", err)
		}
		if last := sess.User.LastActiveAt; last == nil || time.Since(*last) >= activityInterval {
			now := time.Now().UTC()
			if err := h.users.touchActivity(dbCtx, sess.User.ID, now); err != nil {
				// Only the activity date is not up to date; log and continue.
				slog.Warn("session activity", "err", err)
			} else {
				sess.User.LastActiveAt = &now
			}
		}
		ctx := withSessionID(withUser(r.Context(), &sess.User), sess.ID)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// RequireAdmin answers 403 if the user of the request is not an admin. Use
// it behind RequireAuth: requireAuth(h.RequireAdmin(next)).
func (h *Handler) RequireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user := UserFromContext(r.Context())
		if user == nil {
			httpapi.WriteError(w, http.StatusUnauthorized, apperr.KeyUnauthorized, "unauthorized")
			return
		}
		if !user.IsAdmin {
			httpapi.WriteError(w, http.StatusForbidden, apperr.KeyForbidden, "forbidden")
			return
		}
		next.ServeHTTP(w, r)
	})
}

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// UserResponse is the user DTO of the login and me responses (and of the
// profile avatar and language responses).
type UserResponse struct {
	ID        uint      `json:"id"`
	Username  string    `json:"username"`
	IsAdmin   bool      `json:"isAdmin"`
	CreatedAt time.Time `json:"createdAt"`
	// AvatarVersion is the unix milliseconds of the last avatar change, or
	// null if the user has no avatar.
	AvatarVersion *int64 `json:"avatarVersion"`
	// Language is the UI language setting ("en", "de"), or null for the
	// browser language preference.
	Language *string `json:"language"`
	// PasswordLoginDisabled is true in the passkey-only mode (no password
	// login, no password change).
	PasswordLoginDisabled bool `json:"passwordLoginDisabled"`
	// AppMode is the auth mode of the app ("server", "desktop"), so that
	// the frontend can hide the login, logout, password and passkey UI.
	AppMode Mode `json:"appMode"`
}

// NewUserResponse returns the user DTO of u; avatars gives the avatar
// version, mode is the auth mode of the app.
func NewUserResponse(ctx context.Context, u *User, avatars AvatarVersions, mode Mode) (UserResponse, error) {
	version, err := avatars.AvatarVersion(ctx, u.ID)
	if err != nil {
		return UserResponse{}, fmt.Errorf("avatar version of user %d: %w", u.ID, err)
	}
	return UserResponse{
		ID:                    u.ID,
		Username:              u.Username,
		IsAdmin:               u.IsAdmin,
		CreatedAt:             u.CreatedAt,
		AvatarVersion:         version,
		Language:              u.Language,
		PasswordLoginDisabled: u.PasswordLoginDisabled,
		AppMode:               mode,
	}, nil
}

// invalidLogin writes the 401 answer of a failed password login.
func invalidLogin(w http.ResponseWriter) error {
	httpapi.WriteError(w, http.StatusUnauthorized, "auth.invalidLogin", "invalid username or password")
	return nil
}

func (h *Handler) login(w http.ResponseWriter, r *http.Request) error {
	var req loginRequest
	if err := httpapi.ReadJSON(w, r, &req); err != nil {
		return err
	}

	// Reject oversized input before the limiter, the DB and bcrypt; no
	// limiter entry is stored for it.
	if loginInputTooLong(req.Username, req.Password) {
		return invalidLogin(w)
	}
	username := strings.TrimSpace(req.Username)

	user, err := h.users.FindUserByName(context.WithoutCancel(r.Context()), username)
	unknown := errors.Is(err, apperr.ErrNotFound)
	if err != nil && !unknown {
		return fmt.Errorf("login: %w", err)
	}

	// After the DB, so that a database error does not count as a failed login.
	key := LoginKey(username, ClientIP(r))
	if remaining, blocked := h.limiter.Attempt(key); blocked {
		return BlockedLoginError(remaining)
	}
	if unknown {
		checkPassword(h.dummyHash, req.Password)
		return invalidLogin(w)
	}
	// An inactive or passkey-only user gets the same answer as a wrong
	// password (no account enumeration); the password is checked first, so
	// the timing is the same.
	if !checkPassword(user.PasswordHash, req.Password) || !user.IsActive || user.PasswordLoginDisabled {
		return invalidLogin(w)
	}

	return h.StartSession(w, r, user, key)
}

// StartSession logs the user in after a successful authentication (password
// or passkey) and writes the response: it resets the limiter key
// limiterKey, deletes the session of an old cookie and all expired sessions,
// creates a new session and sets the cookie, updates the last activity and
// answers 200 with the user DTO. The caller has checked that the user is
// active. It returns an error only before it writes the response.
func (h *Handler) StartSession(w http.ResponseWriter, r *http.Request, user *User, limiterKey string) error {
	h.limiter.Reset(limiterKey)
	// A closed connection does not stop the login half-way.
	ctx := context.WithoutCancel(r.Context())
	// Housekeeping: drop the session of an old cookie and all expired
	// sessions (of all users). Errors here do not block the login.
	if err := h.deleteCookieSession(ctx, r); err != nil {
		slog.Warn("login: old session", "err", err)
	}
	if err := h.users.deleteExpiredSessions(ctx); err != nil {
		slog.Warn("login: expired sessions", "err", err)
	}

	if err := h.createSession(ctx, w, user.ID); err != nil {
		return fmt.Errorf("login: %w", err)
	}
	// A login is activity. An error here does not block the login.
	now := time.Now().UTC()
	if err := h.users.touchActivity(ctx, user.ID, now); err != nil {
		slog.Warn("login: update last activity", "err", err)
	}
	user.LastActiveAt = &now
	resp, err := NewUserResponse(r.Context(), user, h.avatars, h.mode)
	if err != nil {
		// The session cookie is set; the client can load the user with /me.
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, resp)
	return nil
}

// BlockedLoginError is the 429 error of a blocked login key (key
// "auth.loginBlocked", param "minutes"); the remaining time is rounded up to
// whole minutes, at least 1. The password and passkey logins use it.
func BlockedLoginError(remaining time.Duration) error {
	minutes := max(int((remaining+time.Minute-1)/time.Minute), 1)
	return apperr.TooManyRequests("auth.loginBlocked", apperr.Params{"minutes": minutes},
		"Too many failed logins. Try again in %d minutes.", minutes)
}

func (h *Handler) logout(w http.ResponseWriter, r *http.Request) error {
	if err := h.deleteCookieSession(context.WithoutCancel(r.Context()), r); err != nil {
		return fmt.Errorf("logout: %w", err)
	}
	h.clearCookie(w)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (h *Handler) me(w http.ResponseWriter, r *http.Request) error {
	resp, err := NewUserResponse(r.Context(), UserFromContext(r.Context()), h.avatars, h.mode)
	if err != nil {
		return err
	}
	httpapi.WriteJSON(w, http.StatusOK, resp)
	return nil
}

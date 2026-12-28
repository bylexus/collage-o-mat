package httpx

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
)

// Generic error keys for technical errors.
const (
	// KeyInvalidRequest is a 400 for input that the form never sends.
	KeyInvalidRequest = "request.invalid"
	// KeyInvalidJSON is a 400 for a body that is not valid JSON or has
	// unknown fields.
	KeyInvalidJSON = "request.invalidJson"
	// KeyUnsupportedMediaType is a 415 for a wrong Content-Type.
	KeyUnsupportedMediaType = "request.unsupportedMediaType"
	// KeyMethodNotAllowed is a 405.
	KeyMethodNotAllowed = "request.methodNotAllowed"
	// KeyTooLarge is a 413 (body limit).
	KeyTooLarge = "request.tooLarge"
	// KeyNotFound is a 404 (unknown API path).
	KeyNotFound = "notFound"
	// KeyInternal is a 500 (any unknown error, panic).
	KeyInternal = "internal"
)

// Params are the values of an error message for the client. nil or empty
// means no params.
type Params map[string]any

// Error is an error that the client sees. It is sent as
// {"errorKey": "<Key>", "msg": "<Msg>", "params": {...}}; the form shows a
// translated text for a known key.
type Error struct {
	Status int
	Key    string
	Msg    string // English
	Params Params
	// Cause is an internal reason. It goes into the log, never to the
	// client.
	Cause error
}

// Error implements the error interface.
func (e *Error) Error() string {
	if e.Cause != nil {
		return e.Msg + ": " + e.Cause.Error()
	}
	return e.Msg
}

// Unwrap returns the cause.
func (e *Error) Unwrap() error { return e.Cause }

// NewError returns an Error with a formatted English message.
func NewError(status int, key string, params Params, format string, args ...any) *Error {
	return &Error{Status: status, Key: key, Params: params, Msg: fmt.Sprintf(format, args...)}
}

// errorResponse is the JSON body of every API error response.
type errorResponse struct {
	ErrorKey string `json:"errorKey"`
	Msg      string `json:"msg"`
	Params   Params `json:"params,omitempty"`
}

// WriteError writes the response for err:
//   - *Error → its status, key, message and params; a cause is logged
//   - *http.MaxBytesError → 413
//   - anything else → 500; the real error is logged
func WriteError(w http.ResponseWriter, err error) {
	e, ok := errors.AsType[*Error](err)
	switch {
	case ok:
		if e.Cause != nil {
			slog.Warn("request failed", "err", err)
		}
	case isTooLarge(err):
		e = NewError(http.StatusRequestEntityTooLarge, KeyTooLarge, nil, "request body too large")
	default:
		slog.Error("internal error", "err", err)
		e = NewError(http.StatusInternalServerError, KeyInternal, nil, "internal server error")
	}
	WriteJSON(w, e.Status, errorResponse{ErrorKey: e.Key, Msg: e.Msg, Params: e.Params})
}

func isTooLarge(err error) bool {
	_, ok := errors.AsType[*http.MaxBytesError](err)
	return ok
}

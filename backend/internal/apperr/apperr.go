// Package apperr defines the domain errors that services return. The HTTP
// layer maps them to status codes (see httpapi.WriteServiceError).
//
// Every error that the client sees has a Detail: a stable error key, the
// English message and optional params. The API sends it as
// {"errorKey": "<key>", "msg": "<message>", "params": {...}}; the frontend
// shows a translated text for a known key and the message otherwise.
//
// Keys: "<domain>.<camelCaseKey>" for errors that a user can cause in the UI
// (e.g. "auth.invalidLogin", "quota.photo"); the generic keys below for
// technical errors (malformed requests that the UI never sends).
//
// Params: raw values that the frontend formats (numbers as numbers, e.g.
// bytes or minutes; names as strings). Text of a third-party service (e.g.
// the text of a network error) goes into the param "detail" and is not
// translated. Pass nil if the message has no params.
//
// Constructors (all take key, params, then a fmt format and its args for
// the English message):
//
//	apperr.Validation("collage.nameTooLong", apperr.Params{"max": 200},
//		"name must be at most %d characters", 200)
//	apperr.NotFound(key, params, format, args...)        // 404
//	apperr.Conflict(key, params, format, args...)        // 409
//	apperr.TooManyRequests(key, params, format, args...) // 429
//	apperr.Upstream(key, params, format, args...)        // 502, %w wraps
//	apperr.WithKey(key, params, err)                     // key for any error
package apperr

import (
	"errors"
	"fmt"
	"maps"
)

// Generic error keys for technical errors. They are shared by many sites;
// the message tells the details (in English).
const (
	// KeyInvalidRequest is a 400 for input that the UI never sends (e.g.
	// a malformed field or path parameter).
	KeyInvalidRequest = "request.invalid"
	// KeyInvalidJSON is a 400 for a body that is not valid JSON or has
	// unknown fields.
	KeyInvalidJSON = "request.invalidJson"
	// KeyUnsupportedMediaType is a 415 for a wrong Content-Type.
	KeyUnsupportedMediaType = "request.unsupportedMediaType"
	// KeyTooLarge is a 413 (ErrTooLarge, body limits).
	KeyTooLarge = "request.tooLarge"
	// KeyTimeout is a 408 (ErrTimeout).
	KeyTimeout = "request.timeout"
	// KeyNotFound is a 404 (ErrNotFound, unknown API path).
	KeyNotFound = "notFound"
	// KeyConflict is a 409 for a plain ErrConflict.
	KeyConflict = "conflict"
	// KeyTooManyRequests is a 429 for a plain ErrTooManyRequests.
	KeyTooManyRequests = "tooManyRequests"
	// KeyUpstream is a 502 for an upstream error without an own key; the
	// param "detail" has its message.
	KeyUpstream = "upstream"
	// KeyInternal is a 500 (any unknown error, panic).
	KeyInternal = "internal"
	// KeyUnauthorized is a 401 for a missing or expired session.
	KeyUnauthorized = "auth.unauthorized"
	// KeyForbidden is a 403 (e.g. admin route as non-admin).
	KeyForbidden = "auth.forbidden"
)

var (
	// ErrNotFound means the record does not exist or belongs to another user.
	// Use NotFound to create one with a client message.
	ErrNotFound = errors.New("not found")
	// ErrConflict means the request conflicts with the current state (for
	// example a duplicate). Use Conflict to create one with a client message.
	ErrConflict = errors.New("conflict")
	// ErrTooLarge means the request body is larger than allowed.
	ErrTooLarge = errors.New("request body too large")
	// ErrTimeout means the client sent the request body too slowly.
	ErrTimeout = errors.New("request body was not received in time")
	// ErrTooManyRequests means the client made too many (failed) attempts
	// and is blocked for some time. Use TooManyRequests to create one with
	// a client message.
	ErrTooManyRequests = errors.New("too many requests")
)

// Params are the values of an error message for the client (see the
// package documentation). nil or empty means no params.
type Params map[string]any

// Detail is the part of an error that the client sees.
type Detail struct {
	// Key is the stable error key, e.g. "auth.invalidLogin".
	Key string
	// Message is the English message.
	Message string
	// Params are the values of the message (may be nil).
	Params Params
}

func newDetail(key string, params Params, message string) Detail {
	return Detail{Key: key, Message: message, Params: maps.Clone(params)}
}

// keyed is implemented by all errors of this package that carry a Detail.
type keyed interface {
	error
	detail() Detail
}

// ValidationError means the client sent invalid input. Its message is shown
// to the client.
type ValidationError struct {
	Detail
}

// Error implements the error interface.
func (e *ValidationError) Error() string { return e.Message }

func (e *ValidationError) detail() Detail { return e.Detail }

// Validation returns a ValidationError (400) with the error key, the params
// (may be nil) and a formatted English message.
func Validation(key string, params Params, format string, args ...any) error {
	return &ValidationError{Detail: newDetail(key, params, fmt.Sprintf(format, args...))}
}

// AsValidation returns the ValidationError in err's chain, if there is one.
func AsValidation(err error) (*ValidationError, bool) {
	var v *ValidationError
	ok := errors.As(err, &v)
	return v, ok
}

// notFoundError carries a client Detail and matches ErrNotFound.
type notFoundError struct {
	Detail
}

func (e *notFoundError) Error() string        { return e.Message }
func (e *notFoundError) Is(target error) bool { return target == ErrNotFound }
func (e *notFoundError) detail() Detail       { return e.Detail }

// NotFound returns an error (404) with the error key, the params (may be
// nil) and a formatted English message that matches ErrNotFound
// (errors.Is(err, ErrNotFound) is true). Use it only if the client needs an
// own text; else return ErrNotFound.
func NotFound(key string, params Params, format string, args ...any) error {
	return &notFoundError{Detail: newDetail(key, params, fmt.Sprintf(format, args...))}
}

// AsNotFound returns the Detail of an error created with NotFound. A plain
// ErrNotFound has none.
func AsNotFound(err error) (Detail, bool) {
	var n *notFoundError
	if errors.As(err, &n) {
		return n.Detail, true
	}
	return Detail{}, false
}

// conflictError carries a client Detail and matches ErrConflict.
type conflictError struct {
	Detail
}

func (e *conflictError) Error() string        { return e.Message }
func (e *conflictError) Is(target error) bool { return target == ErrConflict }
func (e *conflictError) detail() Detail       { return e.Detail }

// Conflict returns an error (409) with the error key, the params (may be
// nil) and a formatted English message that matches ErrConflict
// (errors.Is(err, ErrConflict) is true).
func Conflict(key string, params Params, format string, args ...any) error {
	return &conflictError{Detail: newDetail(key, params, fmt.Sprintf(format, args...))}
}

// AsConflict returns the Detail of a conflict error created with Conflict.
// For a plain (possibly wrapped) ErrConflict it returns KeyConflict and the
// message of ErrConflict.
func AsConflict(err error) (Detail, bool) {
	var c *conflictError
	if errors.As(err, &c) {
		return c.Detail, true
	}
	if errors.Is(err, ErrConflict) {
		return Detail{Key: KeyConflict, Message: ErrConflict.Error()}, true
	}
	return Detail{}, false
}

// tooManyRequestsError carries a client Detail and matches
// ErrTooManyRequests.
type tooManyRequestsError struct {
	Detail
}

func (e *tooManyRequestsError) Error() string        { return e.Message }
func (e *tooManyRequestsError) Is(target error) bool { return target == ErrTooManyRequests }
func (e *tooManyRequestsError) detail() Detail       { return e.Detail }

// TooManyRequests returns an error (429) with the error key, the params
// (may be nil) and a formatted English message that matches
// ErrTooManyRequests (errors.Is(err, ErrTooManyRequests) is true).
func TooManyRequests(key string, params Params, format string, args ...any) error {
	return &tooManyRequestsError{Detail: newDetail(key, params, fmt.Sprintf(format, args...))}
}

// AsTooManyRequests returns the Detail of an error created with
// TooManyRequests. For a plain (possibly wrapped) ErrTooManyRequests it
// returns KeyTooManyRequests and the message of ErrTooManyRequests.
func AsTooManyRequests(err error) (Detail, bool) {
	var t *tooManyRequestsError
	if errors.As(err, &t) {
		return t.Detail, true
	}
	if errors.Is(err, ErrTooManyRequests) {
		return Detail{Key: KeyTooManyRequests, Message: ErrTooManyRequests.Error()}, true
	}
	return Detail{}, false
}

// UpstreamError means that an external service (for example an Immich
// server) failed, could not be reached or rejected the request. Its message
// is shown to the client. It wraps the cause.
type UpstreamError struct {
	Detail
	err error
}

// Error implements the error interface.
func (e *UpstreamError) Error() string { return e.err.Error() }

// Unwrap returns the cause.
func (e *UpstreamError) Unwrap() error { return e.err }

func (e *UpstreamError) detail() Detail { return e.Detail }

// Upstream returns an UpstreamError (502) with the error key, the params
// (may be nil) and a formatted English message. Like fmt.Errorf, the verb
// %w wraps an error.
func Upstream(key string, params Params, format string, args ...any) error {
	err := fmt.Errorf(format, args...)
	return &UpstreamError{Detail: newDetail(key, params, err.Error()), err: err}
}

// UpstreamFrom marks err (an error of an external service client) as an
// UpstreamError with the same message. Key and params come from the
// outermost error with a Detail in err's chain (see WithKey); without one
// the key is KeyUpstream with the param "detail" = err.Error().
func UpstreamFrom(err error) error {
	d, ok := DetailOf(err)
	if !ok {
		d = Detail{Key: KeyUpstream, Params: Params{"detail": err.Error()}}
	}
	d.Message = err.Error()
	return &UpstreamError{Detail: d, err: err}
}

// AsUpstream returns the outermost UpstreamError in err's chain, if there is
// one.
func AsUpstream(err error) (*UpstreamError, bool) {
	var u *UpstreamError
	ok := errors.As(err, &u)
	return u, ok
}

// keyedError gives any error an error key and params (see WithKey).
type keyedError struct {
	Detail
	err error
}

func (e *keyedError) Error() string  { return e.err.Error() }
func (e *keyedError) Unwrap() error  { return e.err }
func (e *keyedError) detail() Detail { return e.Detail }

// WithKey returns err with an error key and params (may be nil); the
// message is err.Error(). It does not choose an HTTP status: use it in
// clients of external services, whose errors a service turns into an
// UpstreamError with UpstreamFrom.
func WithKey(key string, params Params, err error) error {
	return &keyedError{Detail: newDetail(key, params, err.Error()), err: err}
}

// DetailOf returns the Detail of the outermost error in err's chain that
// has one (an error of this package or one made with WithKey).
func DetailOf(err error) (Detail, bool) {
	var k keyed
	if errors.As(err, &k) {
		return k.detail(), true
	}
	return Detail{}, false
}

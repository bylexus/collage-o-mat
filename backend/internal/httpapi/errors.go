package httpapi

import (
	"errors"
	"log/slog"
	"net/http"
	"strconv"

	"collageomat/internal/apperr"
)

// WriteServiceError maps an error returned by a service to an HTTP error
// response {"errorKey", "msg", "params"} (see WriteErrorParams):
//   - apperr.NotFound → 404 with its key, message and params
//   - any other apperr.ErrNotFound → 404, key apperr.KeyNotFound, "not found"
//   - apperr.Conflict / ErrConflict → 409 with the conflict's key, message
//     and params (plain ErrConflict: apperr.KeyConflict)
//   - apperr.ValidationError → 400 with its key, message and params
//   - apperr.TooManyRequests / ErrTooManyRequests → 429 with its key,
//     message and params (plain: apperr.KeyTooManyRequests)
//   - apperr.ErrTooLarge or an *http.MaxBytesError (a body limited with
//     http.MaxBytesReader was too large) → 413, key apperr.KeyTooLarge,
//     "request body too large"
//   - apperr.ErrTimeout → 408, key apperr.KeyTimeout
//   - apperr.UpstreamError → 502 with its key, message and params (an
//     external service such as Immich failed; never 401/403, so that the
//     client does not treat it as a lost session); the error is logged as
//     a warning
//   - anything else → 500, key apperr.KeyInternal, "internal server error";
//     the real error is logged.
func WriteServiceError(w http.ResponseWriter, err error) {
	if d, ok := apperr.AsNotFound(err); ok {
		writeDetail(w, http.StatusNotFound, d)
		return
	}
	if errors.Is(err, apperr.ErrNotFound) {
		WriteError(w, http.StatusNotFound, apperr.KeyNotFound, "not found")
		return
	}
	if d, ok := apperr.AsConflict(err); ok {
		writeDetail(w, http.StatusConflict, d)
		return
	}
	if v, ok := apperr.AsValidation(err); ok {
		writeDetail(w, http.StatusBadRequest, v.Detail)
		return
	}
	if d, ok := apperr.AsTooManyRequests(err); ok {
		writeDetail(w, http.StatusTooManyRequests, d)
		return
	}
	var maxErr *http.MaxBytesError
	if errors.Is(err, apperr.ErrTooLarge) || errors.As(err, &maxErr) {
		WriteError(w, http.StatusRequestEntityTooLarge, apperr.KeyTooLarge, "request body too large")
		return
	}
	if errors.Is(err, apperr.ErrTimeout) {
		WriteError(w, http.StatusRequestTimeout, apperr.KeyTimeout, apperr.ErrTimeout.Error())
		return
	}
	if u, ok := apperr.AsUpstream(err); ok {
		slog.Warn("upstream error", "err", err)
		writeDetail(w, http.StatusBadGateway, u.Detail)
		return
	}
	slog.Error("internal error", "err", err)
	WriteError(w, http.StatusInternalServerError, apperr.KeyInternal, "internal server error")
}

// PathID parses the path parameter name (see http.Request.PathValue) as a
// positive integer ID. It returns an apperr validation error for a missing,
// non-numeric or zero value.
func PathID(r *http.Request, name string) (uint, error) {
	id, err := strconv.ParseUint(r.PathValue(name), 10, strconv.IntSize)
	if err != nil || id == 0 {
		return 0, apperr.Validation(apperr.KeyInvalidRequest, nil, "invalid %s", name)
	}
	return uint(id), nil
}

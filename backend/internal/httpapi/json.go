package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"

	"collageomat/internal/apperr"
)

// MaxJSONBody is the maximum size of a JSON request body.
const MaxJSONBody = 1 << 20 // 1 MiB

// WriteJSON writes v as a JSON response with the given status code.
func WriteJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		slog.Error("write json response", "err", err)
	}
}

// ErrorResponse is the JSON body of every API error response.
type ErrorResponse struct {
	// ErrorKey is the stable error key (see package apperr).
	ErrorKey string `json:"errorKey"`
	// Msg is the English message.
	Msg string `json:"msg"`
	// Params are the values of the message; omitted if empty.
	Params apperr.Params `json:"params,omitempty"`
}

// WriteError writes an error response
// {"errorKey": "<errorKey>", "msg": "<message>"} without params.
func WriteError(w http.ResponseWriter, status int, errorKey, message string) {
	WriteErrorParams(w, status, errorKey, message, nil)
}

// WriteErrorParams writes an error response
// {"errorKey": "<errorKey>", "msg": "<message>", "params": {...}};
// "params" is omitted if params is empty.
func WriteErrorParams(w http.ResponseWriter, status int, errorKey, message string, params apperr.Params) {
	WriteJSON(w, status, ErrorResponse{ErrorKey: errorKey, Msg: message, Params: params})
}

// writeDetail writes an error response with the key, message and params of
// d.
func writeDetail(w http.ResponseWriter, status int, d apperr.Detail) {
	WriteErrorParams(w, status, d.Key, d.Message, d.Params)
}

// DecodeJSON decodes the request body into v. The body is limited to
// MaxJSONBody; unknown fields and trailing data are rejected. On failure it
// writes an error response (400, or 413 if the body is too large) and
// returns false.
func DecodeJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, MaxJSONBody)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	err := dec.Decode(v)
	if err == nil {
		// Exactly one JSON value is allowed.
		if dec.Decode(&struct{}{}) != io.EOF {
			err = errors.New("trailing data after JSON value")
		}
	}
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			WriteError(w, http.StatusRequestEntityTooLarge, apperr.KeyTooLarge, "request body too large")
			return false
		}
		WriteError(w, http.StatusBadRequest, apperr.KeyInvalidJSON, "invalid JSON body")
		return false
	}
	return true
}

// Nullable is a JSON request field that tells a missing field (Set false)
// from null (Set true, Value nil). Use it for required fields that may be
// null.
type Nullable[T any] struct {
	Set   bool
	Value *T
}

// UnmarshalJSON implements json.Unmarshaler. It is called only for a
// present field, also for null.
func (n *Nullable[T]) UnmarshalJSON(b []byte) error {
	n.Set = true
	n.Value = nil
	return json.Unmarshal(b, &n.Value)
}

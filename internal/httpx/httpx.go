// Package httpx contains the small HTTP building blocks of the site: JSON
// helpers, error responses, the client address and middleware.
package httpx

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
)

// MaxJSONBody is the maximum size of a JSON request body. The only body is
// the contact form: its longest valid message stays below this size also if
// every character is sent as a JSON \u escape.
const MaxJSONBody = 128 << 10 // 128 KiB

// WriteJSON writes v as a JSON response with the given status code.
func WriteJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		slog.Error("write json response", "err", err)
	}
}

// ReadJSON decodes the request body into v. The body is limited to
// MaxJSONBody (error *http.MaxBytesError, 413); unknown fields and trailing
// data are rejected (400).
func ReadJSON(w http.ResponseWriter, r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(w, r.Body, MaxJSONBody)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	err := dec.Decode(v)
	if err == nil {
		// Exactly one JSON value is allowed.
		if err = dec.Decode(&struct{}{}); err == io.EOF {
			return nil
		}
	}
	if maxErr, ok := errors.AsType[*http.MaxBytesError](err); ok {
		return maxErr
	}
	return NewError(http.StatusBadRequest, KeyInvalidJSON, nil, "invalid JSON body")
}

// ClientIP returns the client address of the request: the right-most
// non-empty address of the X-Forwarded-For header (the address the reverse
// proxy appended), else the host of the TCP peer address.
func ClientIP(r *http.Request) string {
	values := r.Header.Values("X-Forwarded-For")
	for i := len(values) - 1; i >= 0; i-- {
		parts := strings.Split(values[i], ",")
		for j := len(parts) - 1; j >= 0; j-- {
			if ip := strings.TrimSpace(parts[j]); ip != "" {
				return ip
			}
		}
	}
	addr := strings.TrimSpace(r.RemoteAddr)
	if host, _, err := net.SplitHostPort(addr); err == nil {
		return host
	}
	return addr
}

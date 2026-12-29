package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"collageomat/internal/apperr"
)

func wantError(t *testing.T, rec *httptest.ResponseRecorder, status int, key string) ErrorResponse {
	t.Helper()
	var body ErrorResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Errorf("body %q is no JSON: %v", rec.Body, err)
	}
	if rec.Code != status || body.ErrorKey != key {
		t.Errorf("response = %d %q, want %d %q", rec.Code, body.ErrorKey, status, key)
	}
	return body
}

// Services wrap errors with internal context. The client gets the status and
// the detail of the inner error, but never the context.
func TestWriteServiceError(t *testing.T) {
	t.Parallel()
	const context = "select * from users in /data/collageomat.db"
	params := apperr.Params{"max": 3}
	cause := errors.New("dial tcp")
	tests := map[string]struct {
		err        error
		wantStatus int
		wantKey    string
		wantParams bool
	}{
		"not found":               {apperr.ErrNotFound, 404, "notFound", false},
		"not found with key":      {apperr.NotFound("x.missing", params, "m"), 404, "x.missing", true},
		"conflict":                {apperr.ErrConflict, 409, "conflict", false},
		"conflict with key":       {apperr.Conflict("x.taken", params, "m"), 409, "x.taken", true},
		"validation":              {apperr.Validation("x.invalid", params, "m"), 400, "x.invalid", true},
		"too many requests":       {apperr.ErrTooManyRequests, 429, "tooManyRequests", false},
		"too many with key":       {apperr.TooManyRequests("x.blocked", params, "m"), 429, "x.blocked", true},
		"too large":               {apperr.ErrTooLarge, 413, "request.tooLarge", false},
		"body limit":              {&http.MaxBytesError{Limit: 1}, 413, "request.tooLarge", false},
		"timeout":                 {apperr.ErrTimeout, 408, "request.timeout", false},
		"upstream":                {apperr.Upstream("x.failed", params, "m: %w", cause), 502, "x.failed", true},
		"upstream of a keyed err": {apperr.UpstreamFrom(apperr.WithKey("x.auth", params, cause)), 502, "x.auth", true},
		"unknown error":           {cause, 500, "internal", false},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			rec := httptest.NewRecorder()
			WriteServiceError(rec, fmt.Errorf("%s: %w", context, tt.err))
			body := wantError(t, rec, tt.wantStatus, tt.wantKey)
			if (body.Params["max"] == 3.0) != tt.wantParams {
				t.Errorf("params = %v, want params: %v", body.Params, tt.wantParams)
			}
			if strings.Contains(rec.Body.String(), "users") {
				t.Errorf("body %s shows internal context", rec.Body)
			}
			if tt.wantStatus == 500 && strings.Contains(rec.Body.String(), cause.Error()) {
				t.Errorf("body %s shows the internal error", rec.Body)
			}
		})
	}
}

func TestPathID(t *testing.T) {
	t.Parallel()
	tests := map[string]uint{ // 0 = invalid
		"1":                      1,
		"9223372036854775807":    1<<63 - 1,
		"99999999999999999999":   0, // more than 64 bits
		"0":                      0,
		"":                       0,
		"-1":                     0,
		"+1":                     0,
		"1.0":                    0,
		"0x10":                   0,
		" 1":                     0,
		"1 OR 1=1":               0,
		"1\x00":                  0,
		"١":                      0, // Arabic digit one
		strings.Repeat("9", 1e5): 0,
	}
	for value, want := range tests {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.SetPathValue("id", value)
		got, err := PathID(r, "id")
		if got != want || (err == nil) != (want != 0) {
			t.Errorf("PathID(%.25q) = %d, %v, want %d", value, got, err, want)
		}
		if err != nil {
			if _, ok := apperr.AsValidation(err); !ok {
				t.Errorf("PathID(%.25q): err = %v, want a validation error", value, err)
			}
		}
	}
}

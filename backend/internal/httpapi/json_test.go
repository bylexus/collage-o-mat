package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestReadJSON(t *testing.T) {
	t.Parallel()
	// ofSize returns a valid document with exactly n bytes.
	ofSize := func(n int) string {
		const frame = `{"name":""}`
		return `{"name":"` + strings.Repeat("a", n-len(frame)) + `"}`
	}
	tests := map[string]struct {
		body       string
		wantStatus int // 0 = valid
	}{
		"valid":                     {`{"name":"x"}`, 0},
		"white space at the end":    {"{\"name\":\"x\"} \n", 0},
		"1 MiB":                     {ofSize(MaxJSONBody), 0},
		"1 MiB + 1":                 {ofSize(MaxJSONBody + 1), http.StatusRequestEntityTooLarge},
		"unknown field":             {`{"name":"x","isAdmin":true}`, http.StatusBadRequest},
		"second document":           {`{"name":"x"}{"name":"y"}`, http.StatusBadRequest},
		"text at the end":           {`{"name":"x"} x`, http.StatusBadRequest},
		"wrong type":                {`{"name":1}`, http.StatusBadRequest},
		"list instead of an object": {`[]`, http.StatusBadRequest},
		"cut off":                   {`{"name":"x`, http.StatusBadRequest},
		"empty":                     {``, http.StatusBadRequest},
		"very deep":                 {strings.Repeat("[", 100_000), http.StatusBadRequest},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			rec := httptest.NewRecorder()
			var v struct {
				Name string `json:"name"`
			}
			err := ReadJSON(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(tt.body)), &v)
			if tt.wantStatus == 0 {
				if err != nil || v.Name == "" {
					t.Errorf("name = %.20q, err = %v", v.Name, err)
				}
				return
			}
			if err == nil {
				t.Fatal("no error")
			}
			key := "request.invalidJson"
			if tt.wantStatus == http.StatusRequestEntityTooLarge {
				key = "request.tooLarge"
			}
			WriteServiceError(rec, err)
			wantError(t, rec, tt.wantStatus, key)
		})
	}
}

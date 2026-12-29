package immich

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"collageomat/internal/apperr"
	"collageomat/internal/connector"
	"collageomat/internal/httpapi"
	"collageomat/internal/photo"
)

const (
	alex, sam   = uint(1), uint(2)
	connectorID = uint(7)
	apiKey      = "very-secret-key"
)

// fakeLoader has one Immich connector of alex.
type fakeLoader struct{ config json.RawMessage }

func (l fakeLoader) LoadConfig(_ context.Context, userID, id uint) (connector.Connector, json.RawMessage, error) {
	if userID != alex || id != connectorID {
		return connector.Connector{}, nil, apperr.ErrNotFound
	}
	return connector.Connector{Type: Type}, l.config, nil
}

func configFor(url string) json.RawMessage {
	b, _ := json.Marshal(Config{URL: url, APIKey: apiKey})
	return b
}

// newService returns the service for an Immich server with the handlers of
// routes ("METHOD /path"). It rejects requests without the API key.
func newService(t *testing.T, routes map[string]http.HandlerFunc) (*Service, *httptest.Server) {
	t.Helper()
	mux := http.NewServeMux()
	for pattern, h := range routes {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("x-api-key") != apiKey {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			h(w, r)
		})
	}
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return NewService(fakeLoader{configFor(srv.URL)}, NewKind()), srv
}

func answer(contentType, body string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", contentType)
		_, _ = io.WriteString(w, body)
	}
}

func wantAPIError(t *testing.T, err error, status int, key string) {
	t.Helper()
	if err == nil {
		t.Errorf("no error, want %d %s", status, key)
		return
	}
	rec := httptest.NewRecorder()
	httpapi.WriteServiceError(rec, err)
	if rec.Code != status || !strings.Contains(rec.Body.String(), `"errorKey":"`+key+`"`) {
		t.Errorf("response = %d %s, want %d %q", rec.Code, rec.Body, status, key)
	}
	if strings.Contains(rec.Body.String(), apiKey) || strings.Contains(err.Error(), apiKey) {
		t.Errorf("the error contains the API key: %v", err)
	}
}

func TestBuildConfigChecksURL(t *testing.T) {
	t.Parallel()
	for in, want := range map[string]string{
		"https://immich.example.com":        "https://immich.example.com",
		" http://10.0.0.1:2283/ ":           "http://10.0.0.1:2283",
		"https://example.com/immich//":      "https://example.com/immich",
		"":                                  "immich.urlRequired",
		"immich.example.com":                "immich.urlInvalid",
		"ftp://example.com":                 "immich.urlInvalid",
		"file:///etc/passwd":                "immich.urlInvalid",
		"javascript:alert(1)":               "immich.urlInvalid",
		"https://":                          "immich.urlInvalid",
		"https://user:pw@example.com":       "immich.urlExtraParts",
		"https://example.com?x=1":           "immich.urlExtraParts",
		"https://example.com?":              "immich.urlExtraParts",
		"https://example.com#x":             "immich.urlExtraParts",
		"https://example.com\r\nX-Evil: 1/": "immich.urlInvalid",
	} {
		input, _ := json.Marshal(Config{URL: in, APIKey: " " + apiKey + " "})
		got, err := NewKind().BuildConfig(input, nil)
		if strings.HasPrefix(want, "immich.") {
			wantAPIError(t, err, http.StatusBadRequest, want)
		} else if err != nil || string(got) != string(configFor(want)) {
			t.Errorf("%q: config = %s, %v, want the URL %s", in, got, err, want)
		}
	}
}

func TestConnectionTest(t *testing.T) {
	t.Parallel()
	version := answer("application/json", `{"major":3,"minor":2,"patch":1}`)
	status := func(code int) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(code) }
	}
	tests := map[string]struct {
		version, albums http.HandlerFunc
		wantKey         string // empty = OK
		wantVersion     string
	}{
		"OK":                   {version, answer("application/json", `[]`), "", "3.2.1"},
		"no permission":        {version, status(403), "immich.rejected", "3.2.1"},
		"wrong key":            {version, status(401), "immich.rejected", "3.2.1"},
		"server error":         {status(500), status(500), "immich.requestFailed", ""},
		"other website":        {answer("text/html", "<html>"), nil, "immich.notJson", ""},
		"JSON without a sense": {answer("application/json", `[`), nil, "upstream", ""},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			_, srv := newService(t, map[string]http.HandlerFunc{
				"GET /api/server/version": tt.version,
				"GET /api/albums":         func(w http.ResponseWriter, r *http.Request) { tt.albums(w, r) },
			})
			res, err := NewKind().Test(t.Context(), configFor(srv.URL))
			if err != nil {
				t.Fatal(err)
			}
			if res.OK != (tt.wantKey == "") || res.ErrorKey != tt.wantKey || res.ServerVersion != tt.wantVersion {
				t.Errorf("result = %+v, want key %q and version %q", res, tt.wantKey, tt.wantVersion)
			}
		})
	}
	t.Run("server is off", func(t *testing.T) {
		t.Parallel()
		_, srv := newService(t, nil)
		srv.Close()
		res, err := NewKind().Test(t.Context(), configFor(srv.URL))
		if err != nil || res.OK || res.ErrorKey != "immich.unreachable" || strings.Contains(res.Error, apiKey) {
			t.Errorf("result = %+v, %v", res, err)
		}
	})
}

func TestAlbumsAreSorted(t *testing.T) {
	t.Parallel()
	svc, _ := newService(t, map[string]http.HandlerFunc{
		"GET /api/albums": answer("application/json",
			`[{"id":"3","albumName":"b"},{"id":"2","albumName":"A"},{"id":"1","albumName":"a"},{"id":"4","albumName":"C"}]`),
	})
	albums, err := svc.Albums(t.Context(), alex, connectorID)
	if err != nil {
		t.Fatal(err)
	}
	ids := ""
	for _, a := range albums {
		ids += a.ID
	}
	if ids != "1234" {
		t.Errorf("order = %s, want 1234", ids)
	}
}

func TestAlbumAssets(t *testing.T) {
	t.Parallel()
	var request atomic.Value
	next := `"3"`
	svc, _ := newService(t, map[string]http.HandlerFunc{
		"POST /api/search/metadata": func(w http.ResponseWriter, r *http.Request) {
			b, _ := io.ReadAll(r.Body)
			request.Store(string(b))
			answer("application/json", `{"assets":{"nextPage":`+next+`,"items":[
				{"id":"p1","type":"IMAGE"},{"id":"v","type":"VIDEO"},{"id":"p2","type":"IMAGE"}]}}`)(w, r)
		},
	})
	page, err := svc.AlbumAssets(t.Context(), alex, connectorID, `x"]`, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 2 || page.Items[0].ID != "p1" || page.Items[1].ID != "p2" || page.NextPage != 3 {
		t.Errorf("page = %+v, want 2 images and the next page 3", page)
	}
	if got, want := request.Load(), `{"albumIds":["x\"]"],"page":2,"size":250}`; got != want {
		t.Errorf("request = %s, want %s", got, want)
	}

	next = "null"
	if page, err := svc.AlbumAssets(t.Context(), alex, connectorID, "a", 1); err != nil || page.NextPage != 0 {
		t.Errorf("last page: %+v, %v", page, err)
	}
	next = `"-1"`
	_, err = svc.AlbumAssets(t.Context(), alex, connectorID, "a", 1)
	wantAPIError(t, err, http.StatusBadGateway, "upstream")
	for _, n := range []int{0, -1} {
		_, err = svc.AlbumAssets(t.Context(), alex, connectorID, "a", n)
		wantAPIError(t, err, http.StatusBadRequest, "request.invalid")
	}
}

func TestThumbnailRejectsOtherContent(t *testing.T) {
	t.Parallel()
	svc, _ := newService(t, map[string]http.HandlerFunc{
		"GET /api/assets/image/thumbnail": answer("image/webp", "data"),
		"GET /api/assets/html/thumbnail":  answer("text/html", "<script>alert(1)</script>"),
		"GET /api/assets/none/thumbnail":  answer("", "<script>alert(1)</script>"),
	})
	body, contentType, err := svc.Thumbnail(t.Context(), alex, connectorID, "image")
	if err != nil || contentType != "image/webp" {
		t.Fatalf("thumbnail = %q, %v", contentType, err)
	}
	if b, _ := io.ReadAll(body); string(b) != "data" {
		t.Errorf("data = %q", b)
	}
	_ = body.Close()
	for _, id := range []string{"html", "none"} {
		_, _, err := svc.Thumbnail(t.Context(), alex, connectorID, id)
		wantAPIError(t, err, http.StatusBadGateway, "immich.noImage")
	}
	_, _, err = svc.Thumbnail(t.Context(), alex, connectorID, "unknown")
	wantAPIError(t, err, http.StatusBadGateway, "immich.requestFailed")
}

// The asset id comes from the client: it must not reach another route of the
// Immich API.
func TestAssetIDStaysInPath(t *testing.T) {
	t.Parallel()
	var uri atomic.Value
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		uri.Store(r.RequestURI)
		answer("image/jpeg", "")(w, r)
	}))
	t.Cleanup(srv.Close)
	svc := NewService(fakeLoader{configFor(srv.URL)}, NewKind())
	for id, want := range map[string]string{
		"../../users?x=1#": "/api/assets/..%2F..%2Fusers%3Fx=1%23/thumbnail?size=thumbnail",
		"a/original?":      "/api/assets/a%2Foriginal%3F/thumbnail?size=thumbnail",
		"a\r\nX-Evil: yes": "/api/assets/a%0D%0AX-Evil:%20yes/thumbnail?size=thumbnail",
	} {
		body, _, err := svc.Thumbnail(t.Context(), alex, connectorID, id)
		if err != nil {
			t.Fatal(err)
		}
		_ = body.Close()
		if got := uri.Load(); got != want {
			t.Errorf("%q: request to %s, want %s", id, got, want)
		}
	}
}

func TestSourceImage(t *testing.T) {
	t.Parallel()
	svc, _ := newService(t, map[string]http.HandlerFunc{
		"GET /api/assets/{id}/thumbnail": func(w http.ResponseWriter, r *http.Request) {
			id, size := r.PathValue("id"), r.URL.Query().Get("size")
			switch {
			case size == "fullsize" && id == "no-fullsize":
				http.Redirect(w, r, "/api/assets/"+id+"/thumbnail?size=preview", http.StatusFound)
			case size == "fullsize" && id != "converted":
				http.Redirect(w, r, "/api/assets/"+id+"/original", http.StatusFound)
			default:
				answer("image/jpeg", size)(w, r)
			}
		},
		"GET /api/assets/web/original":       answer("image/png", "original"),
		"GET /api/assets/forbidden/original": func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(403) },
	})
	src, err := svc.Source(t.Context(), alex, connectorID)
	if err != nil {
		t.Fatal(err)
	}
	for _, tt := range []struct {
		id           string
		size         photo.ImageSize
		wantBody     string
		wantFallback bool
	}{
		{"web", photo.SizePreview, "preview", false},
		{"web", photo.SizeOriginal, "original", false},
		{"converted", photo.SizeOriginal, "fullsize", false},
		{"no-fullsize", photo.SizeOriginal, "preview", true},
	} {
		img, err := src.Image(t.Context(), tt.id, tt.size)
		if err != nil {
			t.Errorf("%s %s: %v", tt.id, tt.size, err)
			continue
		}
		b, _ := io.ReadAll(img.Body)
		_ = img.Body.Close()
		if string(b) != tt.wantBody || img.Fallback != tt.wantFallback {
			t.Errorf("%s %s: %q, fallback %v, want %q, %v", tt.id, tt.size, b, img.Fallback, tt.wantBody, tt.wantFallback)
		}
	}
	_, err = src.Image(t.Context(), "forbidden", photo.SizeOriginal)
	wantAPIError(t, err, http.StatusBadGateway, "immich.originalPermission")
}

func TestAPIKeyIsNotSentToOtherHost(t *testing.T) {
	t.Parallel()
	var requests atomic.Int32
	evil := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { requests.Add(1) }))
	t.Cleanup(evil.Close)
	redirect := func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, evil.URL, http.StatusTemporaryRedirect)
	}
	svc, _ := newService(t, map[string]http.HandlerFunc{
		"GET /api/albums": redirect, "POST /api/search/metadata": redirect, "GET /api/assets/a/thumbnail": redirect,
	})
	_, err := svc.Albums(t.Context(), alex, connectorID)
	wantAPIError(t, err, http.StatusBadGateway, "immich.unreachable")
	_, err = svc.AlbumAssets(t.Context(), alex, connectorID, "a", 1)
	wantAPIError(t, err, http.StatusBadGateway, "immich.unreachable")
	_, _, err = svc.Thumbnail(t.Context(), alex, connectorID, "a")
	wantAPIError(t, err, http.StatusBadGateway, "immich.unreachable")
	if n := requests.Load(); n != 0 {
		t.Errorf("the other host got %d requests", n)
	}
}

func TestOtherUserCannotUseConnector(t *testing.T) {
	t.Parallel()
	svc, srv := newService(t, nil)
	srv.Close() // no request may be necessary
	_, albumsErr := svc.Albums(t.Context(), sam, connectorID)
	_, assetsErr := svc.AlbumAssets(t.Context(), sam, connectorID, "a", 1)
	_, _, thumbErr := svc.Thumbnail(t.Context(), sam, connectorID, "a")
	_, sourceErr := svc.Source(t.Context(), sam, connectorID)
	for op, err := range map[string]error{"Albums": albumsErr, "AlbumAssets": assetsErr, "Thumbnail": thumbErr, "Source": sourceErr} {
		if !errors.Is(err, apperr.ErrNotFound) {
			t.Errorf("%s: err = %v, want not found", op, err)
		}
	}
}

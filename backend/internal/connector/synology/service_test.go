package synology

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/httpapi"
	"collageomat/internal/photo"
	"collageomat/internal/testdb"
)

func TestBuildConfig(t *testing.T) {
	t.Parallel()
	kind := NewKind()
	build := func(url, account, password string, stored json.RawMessage) (json.RawMessage, error) {
		input, _ := json.Marshal(Config{URL: url, Account: account, Password: password})
		return kind.BuildConfig(input, stored)
	}
	const nasURL = "https://nas.example.com:5001"
	for in, want := range map[string]string{
		nasURL + "/photo/": nasURL,
		" http://10.0.0.1": "http://10.0.0.1",
	} {
		if got, err := build(in, " photos ", password, nil); err != nil || string(got) != string(configFor(want, password)) {
			t.Errorf("%q: config = %s, %v, want the URL %s", in, got, err, want)
		}
	}
	for in, wantKey := range map[string]string{
		"": "synology.urlRequired", "nas:5001": "synology.urlInvalid", "file:///etc": "synology.urlInvalid",
		"https://user:pw@nas": "synology.urlExtraParts", nasURL + "/?x": "synology.urlExtraParts",
	} {
		_, err := build(in, account, password, nil)
		wantAPIError(t, err, http.StatusBadRequest, wantKey)
	}
	_, err := build(nasURL, " ", password, nil)
	wantAPIError(t, err, http.StatusBadRequest, "synology.accountRequired")
	_, err = build(nasURL, account, "", nil)
	wantAPIError(t, err, http.StatusBadRequest, "synology.passwordRequired")

	stored := configFor(nasURL, password)
	// Spaces can be a part of the password.
	for sent, want := range map[string]string{"": password, " new ": " new "} {
		if got, err := build(nasURL, account, sent, stored); err != nil || string(got) != string(configFor(nasURL, want)) {
			t.Errorf("password %q: config = %s, %v, want the password %q", sent, got, err, want)
		}
	}
	public, err := kind.PublicConfig(stored)
	if want := `{"url":"` + nasURL + `","account":"photos","passwordSet":true,"skipTlsVerify":false}`; err != nil || string(public) != want {
		t.Errorf("public config = %s, %v, want %s", public, err, want)
	}
}

func TestParseAssetRef(t *testing.T) {
	t.Parallel()
	for in, want := range map[string]assetRef{
		"12": {ItemID: 12}, "s:3:12": {AlbumID: 3, ItemID: 12}, "t:12": {SharedSpace: true, ItemID: 12},
		"9223372036854775807": {ItemID: 1<<63 - 1},
	} {
		got, err := parseAssetRef(in)
		if err != nil || got != want || got.String() != in {
			t.Errorf("%q: %+v, %v, want %+v", in, got, err, want)
		}
	}
	for _, in := range []string{
		"", "0", "-1", "+1", "01", " 1", "1.0", "1e3", "9223372036854775808", "x", "s:", "s:1", "s::1", "s:1:", "s:0:1",
		"s:1:2:3", "t:", "t:0", "t:s:1:2", "T:1", `1]&method=delete`, "1\x00",
	} {
		_, err := parseAssetRef(in)
		wantAPIError(t, err, http.StatusBadRequest, "request.invalid")
	}
}

func TestAlbumsReadsAllPages(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	total := listPageSize + 1
	nas.answers[listAlbums] = func(w http.ResponseWriter, params url.Values) {
		offset, _ := strconv.Atoi(params.Get("offset"))
		limit, _ := strconv.Atoi(params.Get("limit"))
		var list []Album
		for i := offset; i < min(offset+limit, total); i++ {
			list = append(list, Album{ID: int64(total - i), Name: fmt.Sprintf("Album %04d", total-i)})
		}
		b, _ := json.Marshal(listData[Album]{List: list})
		succeed(w, string(b))
	}
	albums, err := nas.svc.Albums(t.Context(), alex, connectorID)
	if err != nil || len(albums) != total {
		t.Fatalf("%d albums, %v, want %d", len(albums), err, total)
	}
	for i, a := range albums {
		if a.ID != int64(i+1) {
			t.Fatalf("album %d has the id %d: not sorted by name", i, a.ID)
		}
	}
}

// itemList answers with n items; each third one is a video.
func itemList(n int) func(http.ResponseWriter, url.Values) {
	items := make([]Item, n)
	for i := range items {
		items[i] = Item{ID: int64(i + 1), Type: []string{"photo", "live", "video"}[i%3]}
	}
	b, _ := json.Marshal(listData[Item]{List: items})
	return data(string(b))
}

func TestItemPages(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	nas.answers[listItems] = itemList(itemPageSize + 1)
	page, err := nas.svc.AlbumItems(t.Context(), alex, connectorID, 5, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 167 || page.NextPage != 3 {
		t.Errorf("%d items, next page %d, want the 167 photos of 250 items and page 3", len(page.Items), page.NextPage)
	}
	// With another name of the filter, the NAS returns the whole library.
	nas.wantParams(t, map[string]string{"album_id": "5", "id": "", "folder_id": "", "offset": "250"})

	nas.answers[listItems] = itemList(itemPageSize)
	page, err = nas.svc.FolderItems(t.Context(), alex, connectorID, 6, 1)
	if err != nil || page.NextPage != 0 {
		t.Errorf("last page: next page %d, %v, want none", page.NextPage, err)
	}
	nas.wantParams(t, map[string]string{"folder_id": "6", "album_id": "", "offset": "0"})

	for _, n := range []int{0, -1, maxItemPage + 1} {
		_, err := nas.svc.AlbumItems(t.Context(), alex, connectorID, 5, n)
		wantAPIError(t, err, http.StatusBadRequest, "request.invalid")
	}
}

func TestFolders(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	for _, api := range []string{apiBrowseFolder, apiTeamBrowseFolder} {
		nas.answers[api+" get"] = data(`{"folder":{"id":4,"name":"/","parent":4}}`)
		nas.answers[api+" list"] = data(`{"list":[{"id":6,"name":"/b","parent":4},{"id":5,"name":"/A","parent":4}]}`)
	}
	nas.answers[listItems], nas.answers[apiTeamBrowseItem+" list"] = itemList(1), itemList(1)

	folder, err := nas.svc.Folder(t.Context(), alex, connectorID, RootFolderID)
	if err != nil || !folder.Folder.IsRoot() || len(folder.Subfolders) != 2 || folder.Subfolders[0].ID != 5 {
		t.Errorf("root folder = %+v, %v", folder, err)
	}
	nas.wantParams(t, map[string]string{"api": apiBrowseFolder, "id": ""})
	if _, err := nas.svc.FolderItems(t.Context(), alex, connectorID, RootFolderID, 1); err != nil {
		t.Error(err)
	}
	nas.wantParams(t, map[string]string{"api": apiBrowseItem, "folder_id": "4"}) // the real id of the root

	if _, err := nas.svc.SharedSpaceFolder(t.Context(), alex, connectorID, 4); err != nil {
		t.Error(err)
	}
	nas.wantParams(t, map[string]string{"api": apiTeamBrowseFolder, "id": "4"})
	if _, err := nas.svc.SharedSpaceFolderItems(t.Context(), alex, connectorID, 6, 1); err != nil {
		t.Error(err)
	}
	nas.wantParams(t, map[string]string{"api": apiTeamBrowseItem, "folder_id": "6"})
}

func TestSharedSpaceAvailable(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	nas.answers[apiTeamBrowseFolder+" get"] = data(`{"folder":{"id":4}}`)
	if ok, err := nas.svc.SharedSpaceAvailable(t.Context(), alex, connectorID); !ok || err != nil {
		t.Errorf("available = %v, %v", ok, err)
	}
	nas.answers[apiTeamBrowseFolder+" get"] = failure(codeNoSharedSpace)
	if ok, err := nas.svc.SharedSpaceAvailable(t.Context(), alex, connectorID); ok || err != nil {
		t.Errorf("no access: available = %v, %v", ok, err)
	}
	nas.answers[apiTeamBrowseFolder+" get"] = failure(codeNoPermission)
	_, err := nas.svc.SharedSpaceAvailable(t.Context(), alex, connectorID)
	wantAPIError(t, err, http.StatusBadGateway, "synology.noPermission")
}

func TestThumbnailRejectsOtherContent(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	for _, tt := range []struct {
		answer  func(http.ResponseWriter, url.Values)
		wantKey string
	}{
		{file("text/html", "<script>alert(1)</script>"), "synology.noImage"},
		{file("", "<script>alert(1)</script>"), "synology.noImage"},
		{failure(codeNoPermission), "synology.noPermission"},
		{data(`{}`), "synology.noFile"},
		{func(w http.ResponseWriter, _ url.Values) { w.WriteHeader(404) }, "synology.httpFailed"},
	} {
		nas.answers[thumbnail] = tt.answer
		_, _, err := nas.svc.Thumbnail(t.Context(), alex, connectorID, "1", "1_2")
		wantAPIError(t, err, http.StatusBadGateway, tt.wantKey)
	}

	nas.answers[thumbnail] = file("image/jpeg", "x")
	body, contentType, err := nas.svc.Thumbnail(t.Context(), alex, connectorID, "1", "1_2-aZ")
	if err != nil || contentType != "image/jpeg" {
		t.Fatalf("thumbnail = %q, %v", contentType, err)
	}
	_ = body.Close()
	nas.wantParams(t, map[string]string{"id": "1", "cache_key": `"1_2-aZ"`, "type": `"unit"`, "passphrase": ""})
	for _, key := range []string{"", `1"&x=`, "1 2", "../1", "ü", strings.Repeat("1", 101)} {
		_, _, err := nas.svc.Thumbnail(t.Context(), alex, connectorID, "1", key)
		wantAPIError(t, err, http.StatusBadRequest, "request.invalid")
	}
}

func TestSourceImage(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	nas.answers[listShared] = data(`{"list":[{"id":3,"passphrase":"` + passphrase + `"}]}`)
	nas.answers[thumbnail] = file("image/jpeg", "preview")
	jpeg, heic, refused := file("image/jpeg", "original"), file("image/heic", "original"), failure(codeNoPermission)
	for name, tt := range map[string]struct {
		assetID      string
		size         photo.ImageSize
		original     func(http.ResponseWriter, url.Values)
		wantBody     string
		wantFallback bool
	}{
		"preview":                  {"1", photo.SizePreview, jpeg, "preview", false},
		"original":                 {"1", photo.SizeOriginal, jpeg, "original", false},
		"original HEIC":            {"1", photo.SizeOriginal, heic, "preview", true},
		"shared original":          {"s:3:1", photo.SizeOriginal, jpeg, "original", false},
		"shared, only for viewing": {"s:3:1", photo.SizeOriginal, refused, "preview", true},
		"shared preview":           {"s:3:1", photo.SizePreview, jpeg, "preview", false},
	} {
		nas.answers[download] = tt.original
		img, err := nas.source(t).Image(t.Context(), tt.assetID, tt.size)
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		b, _ := io.ReadAll(img.Body)
		_ = img.Body.Close()
		if string(b) != tt.wantBody || img.Fallback != tt.wantFallback {
			t.Errorf("%s: %q, fallback %v, want %q, %v", name, b, img.Fallback, tt.wantBody, tt.wantFallback)
		}
		if shared := strings.HasPrefix(tt.assetID, "s:"); shared != (nas.lastCall(t).Get("passphrase") == `"`+passphrase+`"`) {
			t.Errorf("%s: passphrase = %q", name, nas.lastCall(t).Get("passphrase"))
		}
	}
	// A refused own photo is an error, not a small image.
	nas.answers[download] = refused
	_, err := nas.source(t).Image(t.Context(), "1", photo.SizeOriginal)
	wantAPIError(t, err, http.StatusBadGateway, "synology.noPermission")
	_, err = nas.source(t).Image(t.Context(), "s:99:1", photo.SizePreview)
	if !errors.Is(err, apperr.ErrNotFound) {
		t.Errorf("album that is not shared: %v, want not found", err)
	}
}

// The token of a shared album gives access without a login. The browser must
// not get it.
func TestSharedAlbumTokenStaysOnServer(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	nas.answers[listShared] = data(`{"list":[{"id":3,"name":"Trip","passphrase":"` + passphrase + `"},{"id":4,"name":"no token"}]}`)
	nas.answers[listItems] = itemList(1)
	gdb := testdb.Open(t, &auth.User{})
	if err := gdb.Create(&auth.User{ID: alex, Username: "alex", PasswordHash: "x", IsActive: true}).Error; err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	NewHandler(nas.svc).RegisterRoutes(mux, httpapi.Middleware(auth.RequireLocalUser(auth.NewGormStore(gdb), alex)))
	get := func(path string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/connectors/7/synology/"+path, nil))
		wantNoSecrets(t, rec.Body.String())
		return rec
	}
	if body := get("shared-albums").Body.String(); !strings.Contains(body, `"Trip"`) || strings.Contains(body, "no token") {
		t.Errorf("albums = %s, want only the usable album", body)
	}
	if body := get("shared-albums/3/assets").Body.String(); !strings.Contains(body, `"s:3:1"`) {
		t.Errorf("assets = %s, want the asset id s:3:1", body)
	}
	nas.wantParams(t, map[string]string{"passphrase": passphrase, "album_id": ""}) // both give an error
	if rec := get("shared-albums/99/assets"); rec.Code != http.StatusNotFound {
		t.Errorf("unknown album: %d, want 404", rec.Code)
	}
	nas.answers[listItems] = failure(codeNoPermission)
	if rec := get("shared-albums/3/assets"); rec.Code != http.StatusBadGateway {
		t.Errorf("error of the NAS: %d, want 502", rec.Code)
	}
}

func TestOtherUserCannotUseConnector(t *testing.T) {
	t.Parallel()
	nas := newNAS(t)
	_, albumsErr := nas.svc.Albums(t.Context(), sam, connectorID)
	_, itemsErr := nas.svc.AlbumItems(t.Context(), sam, connectorID, 1, 1)
	_, sharedErr := nas.svc.SharedAlbumItems(t.Context(), sam, connectorID, 1, 1)
	_, folderErr := nas.svc.Folder(t.Context(), sam, connectorID, 1)
	_, _, thumbErr := nas.svc.Thumbnail(t.Context(), sam, connectorID, "1", "1_2")
	_, sourceErr := nas.svc.Source(t.Context(), sam, connectorID)
	for op, err := range map[string]error{
		"Albums": albumsErr, "AlbumItems": itemsErr, "SharedAlbumItems": sharedErr, "Folder": folderErr,
		"Thumbnail": thumbErr, "Source": sourceErr,
	} {
		if !errors.Is(err, apperr.ErrNotFound) {
			t.Errorf("%s: err = %v, want not found", op, err)
		}
	}
	if nas.loginCount() != 0 {
		t.Error("the NAS got a login")
	}
}

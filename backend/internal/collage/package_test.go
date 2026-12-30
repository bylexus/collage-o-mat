package collage_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"io/fs"
	"maps"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"collageomat/internal/collage"
	"collageomat/internal/jsoncol"
)

func (f *fixture) export(t *testing.T, userID, collageID uint) []byte {
	t.Helper()
	p, err := f.svc.Package(t.Context(), userID, collageID)
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := p.Write(t.Context(), &buf); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func (f *fixture) importPackage(t *testing.T, userID uint, data []byte) (*collage.ImportResult, error) {
	t.Helper()
	return f.svc.Import(t.Context(), userID, bytes.NewReader(data), int64(len(data)))
}

// zipEntry is an entry of a handmade package.
type zipEntry struct {
	name string
	data []byte
}

func zipBytes(t *testing.T, entries ...zipEntry) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		w, err := zw.Create(e.name)
		if err == nil {
			_, err = w.Write(e.data)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

const validManifest = `{"format":"collageomat-collage","formatVersion":1}`

func manifestEntry(json string) zipEntry { return zipEntry{"manifest.json", []byte(json)} }
func collageEntry(json string) zipEntry  { return zipEntry{"collage.json", []byte(json)} }

// photoList returns collage.json with the given elements of the photo list.
func photoList(photos ...string) zipEntry {
	return collageEntry(`{"name":"x","settings":{},"photos":[` + strings.Join(photos, ",") + `]}`)
}

func warningKeys(res *collage.ImportResult) []string {
	keys := []string{}
	for _, w := range res.Warnings {
		key := strings.TrimPrefix(w.Key, "collagePackage.")
		if n, ok := w.Params["number"]; ok {
			key = fmt.Sprint(key, " ", n)
		}
		if reason, ok := w.Params["reasonKey"]; ok {
			key = fmt.Sprint(key, " ", reason)
		}
		keys = append(keys, key)
	}
	return keys
}

func TestPackageRoundTrip(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, _ := addFullCollage(t, f)
	source := f.detail(t, f.alex, id)
	sourceFiles := f.photoFiles(t, id)

	res, err := f.importPackage(t, f.sam, f.export(t, f.alex, id))
	if err != nil {
		t.Fatal(err)
	}
	if res.Name != "source" || res.PhotoCount != 2 || res.Warnings == nil || len(res.Warnings) != 0 {
		t.Errorf("result = %+v, want no warnings", res)
	}
	if got := f.used(t, f.sam); got != res.SizeBytes {
		t.Errorf("used storage = %d, want the size %d of the collage", got, res.SizeBytes)
	}

	d := f.detail(t, f.sam, res.ID)
	if len(d.Photos) != 2 || len(d.Texts) != 1 || len(d.Shapes) != 1 || d.ThumbnailUpdatedAt == nil {
		t.Fatalf("collage = %+v", d)
	}
	for i, p := range d.Photos {
		src := source.Photos[i]
		if p.ID == src.ID || p.ConnectorID != nil || !strings.HasPrefix(p.SourceAssetID, "sha256:") {
			t.Errorf("photo = %+v, want a new upload", p)
		}
		if string(p.Props) != string(src.Props) || p.WidthPx != src.WidthPx || p.HeightPx != src.HeightPx || p.MimeType != src.MimeType {
			t.Errorf("photo = %+v, want the values of %+v", p, src)
		}
	}
	if !slices.Equal(f.photoFiles(t, res.ID), sourceFiles) {
		t.Error("the photo files are different")
	}
	if want := fullSettings(d.Photos[0].ID, d.Photos[1].ID); string(d.Settings) != want {
		t.Errorf("settings = %s, want %s", d.Settings, want)
	}
	if want := fullProps(d.Photos[0].ID); string(d.Texts[0].Props) != want || d.Texts[0].ID == "text" {
		t.Errorf("text = %+v, want a new id and %s", d.Texts[0], want)
	}
	if want := fullProps(d.Photos[1].ID); string(d.Shapes[0].Props) != want || d.Shapes[0].ID == "shape" {
		t.Errorf("shape = %+v, want a new id and %s", d.Shapes[0], want)
	}
	if after := f.detail(t, f.alex, id); !reflect.DeepEqual(after, source) {
		t.Errorf("the source was changed: %+v", after)
	}
}

// photoFiles returns the contents of the photo files of a collage in the order
// of the photos.
func (f *fixture) photoFiles(t *testing.T, collageID uint) []string {
	t.Helper()
	var names []string
	if err := f.gdb.Table("photos").Where("collage_id = ?", collageID).Order("id").Pluck("file_name", &names).Error; err != nil {
		t.Fatal(err)
	}
	files := f.state(t).files
	contents := make([]string, len(names))
	for i, name := range names {
		contents[i] = files["photos/"+name]
	}
	return contents
}

func TestExportContainsNoPrivateData(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, _ := addFullCollage(t, f)
	assetID := f.detail(t, f.alex, id).Photos[0].SourceAssetID
	data := f.export(t, f.alex, id)
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	content, err := readZipEntry(zr, "collage.json")
	if err != nil {
		t.Fatal(err)
	}
	for _, private := range []string{assetID, "connector", "alex", "user"} {
		if strings.Contains(strings.ToLower(content), private) {
			t.Errorf("collage.json contains %q: %s", private, content)
		}
	}
}

func readZipEntry(zr *zip.Reader, name string) (string, error) {
	file, err := zr.Open(name)
	if err != nil {
		return "", err
	}
	defer file.Close()
	b, err := io.ReadAll(file)
	return string(b), err
}

func TestExportWithMissingFiles(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, photoIDs := addFullCollage(t, f)
	removePhotoFile(t, f, photoIDs[0])

	res, err := f.importPackage(t, f.alex, f.export(t, f.alex, id))
	if err != nil {
		t.Fatal(err)
	}
	if got, want := warningKeys(res), []string{"photoMissing 1"}; !slices.Equal(got, want) {
		t.Errorf("warnings = %q, want %q", got, want)
	}
	d := f.detail(t, f.alex, res.ID)
	if want := fullSettings("null", d.Photos[0].ID); len(d.Photos) != 1 || string(d.Settings) != want {
		t.Errorf("photos = %+v, settings = %s, want %s", d.Photos, d.Settings, want)
	}
}

func TestExportStopsOnError(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, _ := addFullCollage(t, f)
	p, err := f.svc.Package(t.Context(), f.alex, id)
	if err != nil {
		t.Fatal(err)
	}
	errWrite := errors.New("client is gone")
	if err := p.Write(t.Context(), failingWriter{errWrite}); !errors.Is(err, errWrite) {
		t.Errorf("err = %v, want the write error", err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if err := p.Write(ctx, io.Discard); !errors.Is(err, context.Canceled) {
		t.Errorf("err = %v, want canceled", err)
	}
}

type failingWriter struct{ err error }

func (w failingWriter) Write([]byte) (int, error) { return 0, w.err }

// A file that is not a package, or one over the limits, makes no collage and
// leaves no rows and files.
func TestImportRejectsPackage(t *testing.T) {
	t.Parallel()
	const invalid, tooLarge = "collagePackage.invalid", "collagePackage.tooLarge"
	valid := []zipEntry{manifestEntry(validManifest), collageEntry(`{"name":"x","settings":{}}`)}
	validZip := zipBytes(t, valid...)
	manyEntries := slices.Clone(valid)
	for i := range 10_000 - 1 {
		manyEntries = append(manyEntries, zipEntry{name: fmt.Sprint(i)})
	}
	longNames := slices.Clone(valid)
	for i := range 80 {
		longNames = append(longNames, zipEntry{name: fmt.Sprint(i, strings.Repeat("x", 60_000))})
	}
	list := func(n int) string { return "[" + strings.Repeat("0,", n-1) + "0]" }

	tests := map[string]struct {
		data    []byte
		wantKey string
	}{
		"empty":                   {nil, invalid},
		"no ZIP":                  {[]byte("<html></html>"), invalid},
		"image":                   {jpegBytes(t, 10, 10), invalid},
		"ZIP without entries":     {zipBytes(t), invalid},
		"cut off at the end":      {validZip[:len(validZip)-10], invalid},
		"cut off at the start":    {validZip[10:], invalid},
		"other ZIP file":          {zipBytes(t, zipEntry{"readme.txt", nil}), invalid},
		"no manifest":             {zipBytes(t, valid[1]), invalid},
		"no collage":              {zipBytes(t, valid[0]), invalid},
		"other case of the names": {zipBytes(t, valid[0], zipEntry{"Collage.json", valid[1].data}), invalid},
		"other format":            {zipBytes(t, manifestEntry(`{"format":"x","formatVersion":1}`), valid[1]), invalid},
		"version 0":               {zipBytes(t, manifestEntry(`{"format":"collageomat-collage"}`), valid[1]), invalid},
		"manifest is no JSON":     {zipBytes(t, manifestEntry("{"), valid[1]), invalid},
		"manifest is empty":       {zipBytes(t, manifestEntry(""), valid[1]), invalid},
		"collage is a list":       {zipBytes(t, valid[0], collageEntry("[]")), invalid},
		"data after the collage":  {zipBytes(t, valid[0], collageEntry(`{"settings":{}}{}`)), invalid},
		"settings missing":        {zipBytes(t, valid[0], collageEntry(`{"name":"x"}`)), invalid},
		"settings are a list":     {zipBytes(t, valid[0], collageEntry(`{"settings":[]}`)), invalid},
		"photos are an object":    {zipBytes(t, valid[0], collageEntry(`{"settings":{},"photos":{}}`)), invalid},
		"nested too deep":         {zipBytes(t, valid[0], collageEntry(`{"settings":`+strings.Repeat("[", 1e5))), invalid},
		"wrong size of collage":   {withDeclaredSize(t, valid[0], valid[1], 1), invalid},
		"huge size of collage":    {withDeclaredSize(t, valid[0], valid[1], 1<<62), invalid},
		"too many entries":        {zipBytes(t, manyEntries...), tooLarge},
		"too much directory data": {zipBytes(t, longNames...), tooLarge},
		"manifest bomb":           {zipBytes(t, manifestEntry(validManifest+strings.Repeat(" ", 32<<20)), valid[1]), tooLarge},
		"collage bomb":            {zipBytes(t, valid[0], collageEntry(`{"settings":{}}`+strings.Repeat(" ", 32<<20))), tooLarge},
		"too many photos":         {zipBytes(t, valid[0], collageEntry(`{"settings":{},"photos":`+list(10_001)+`}`)), tooLarge},
		"too many texts":          {zipBytes(t, valid[0], collageEntry(`{"settings":{},"texts":`+list(10_001)+`}`)), tooLarge},
		"too many shapes":         {zipBytes(t, valid[0], collageEntry(`{"settings":{},"shapes":`+list(10_001)+`}`)), tooLarge},
	}
	f := newFixture(t)
	addFullCollage(t, f)
	before := f.state(t)
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			_, err := f.importPackage(t, f.alex, tt.data)
			wantAPIError(t, err, http.StatusBadRequest, tt.wantKey)
		})
	}
	if after := f.state(t); !reflect.DeepEqual(after, before) {
		t.Errorf("a refused package changed the data, files: %q", f.fileNames(t))
	}

	if _, err := f.importPackage(t, f.alex, validZip); err != nil {
		t.Errorf("the valid package fails too: %v", err)
	}
}

// withDeclaredSize returns a package whose second entry has a wrong unpacked
// size in its header.
func withDeclaredSize(t *testing.T, first, second zipEntry, size uint64) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create(first.name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Write(first.data); err != nil {
		t.Fatal(err)
	}
	w, err = zw.CreateRaw(&zip.FileHeader{
		Name: second.name, Method: zip.Store, CRC32: crc32.ChecksumIEEE(second.data),
		CompressedSize64: uint64(len(second.data)), UncompressedSize64: size,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Write(second.data); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestImportAtLimits(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	const elements = 10_000
	entries := []zipEntry{
		manifestEntry(validManifest),
		collageEntry(`{"name":"x","settings":{},"texts":[` + strings.Repeat(`{"props":{}},`, elements-1) + `{"props":{}}]}`),
	}
	for i := range elements - len(entries) {
		entries = append(entries, zipEntry{name: fmt.Sprint(i)})
	}
	res, err := f.importPackage(t, f.alex, zipBytes(t, entries...))
	if err != nil {
		t.Fatal(err)
	}
	if n := len(f.detail(t, f.alex, res.ID).Texts); n != elements {
		t.Errorf("%d texts, want %d", n, elements)
	}
}

// Bad parts are skipped; the good photo, text and shape are imported.
func TestImportSkipsBadParts(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	good := jpegBytes(t, 30, 20)
	photoJSON := func(id int, file, mimeType, props string) string {
		return fmt.Sprintf(`{"id":%d,"file":%q,"mimeType":%q,"props":%s}`, id, file, mimeType, props)
	}
	photos := []string{
		photoJSON(1, "photos/1.jpg", "image/jpeg", `{"x":1}`), // good
		photoJSON(1, "photos/1.jpg", "image/jpeg", `{}`),      // id used twice
		photoJSON(0, "photos/1.jpg", "image/jpeg", `{}`),
		photoJSON(3, "", "image/jpeg", `{}`),
		photoJSON(4, "photos/missing.jpg", "image/jpeg", `{}`),
		photoJSON(5, "photos/1.jpg", "image/jpeg", `[]`),
		photoJSON(6, "photos/1.jpg", "image/webp", `{}`), // other type
		photoJSON(7, "photos/1.png", "image/png", `{}`),  // never stored by the app
		photoJSON(8, "photos/1.html", "text/html", `{}`),
		photoJSON(9, "photos/1.html", "image/jpeg", `{}`),
		photoJSON(10, "photos/empty.jpg", "image/jpeg", `{}`),
		photoJSON(11, "photos/bomb.jpg", "image/jpeg", `{}`),
		`"text"`, `null`,
		`{"id":-1,"file":"photos/1.jpg","mimeType":"image/jpeg","props":{}}`,
	}
	content := map[string]any{
		"name":     strings.Repeat("ü", 201),
		"settings": jsoncol.JSON(`{"center":{"centerPhotoId":1},"background":{"image":{"photoId":6}}}`),
		"photos":   json.RawMessage("[" + strings.Join(photos, ",") + "]"),
		"texts":    json.RawMessage(`[{"props":[]},{"id":"x","props":{"n":2}},{},7]`),
		"shapes":   json.RawMessage(`[{"props":{"n":1}},{"props":"x"}]`),
	}
	collageJSON, err := json.Marshal(content)
	if err != nil {
		t.Fatal(err)
	}
	data := zipBytes(t,
		manifestEntry(`{"format":"collageomat-collage","formatVersion":999}`),
		collageEntry(string(collageJSON)),
		zipEntry{"photos/1.jpg", good},
		zipEntry{"photos/1.png", pngBytes(t, 1, 1)},
		zipEntry{"photos/1.html", []byte("<script>alert(1)</script>")},
		zipEntry{"photos/empty.jpg", nil},
		zipEntry{"photos/bomb.jpg", make([]byte, 100<<20+1)},
		zipEntry{"thumbnail.jpg", []byte("no image")},
	)

	res, err := f.importPackage(t, f.alex, data)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		"newerVersion", "nameReplaced",
		"photoInvalid 2", "photoInvalid 3", "photoMissing 4", "photoMissing 5", "photoInvalid 6",
		"photoInvalid 7 image.typeMismatch", "photoInvalid 8 photo.previewTypeUnsupported",
		"photoInvalid 9 photo.previewTypeUnsupported", "photoInvalid 10 image.unsupported",
		"photoInvalid 11 photo.imageEmpty", "photoInvalid 12 photo.imageTooLarge",
		"photoInvalid 13", "photoMissing 14", "photoInvalid 15",
		"textInvalid 1", "textInvalid 3", "textInvalid 4", "shapeInvalid 2", "thumbnailInvalid",
	}
	if got := warningKeys(res); !slices.Equal(got, want) {
		t.Errorf("warnings = %q\nwant %q", got, want)
	}

	d := f.detail(t, f.alex, res.ID)
	if d.Name != strings.Repeat("ü", 200) || d.ThumbnailUpdatedAt != nil {
		t.Errorf("name = %q, thumbnail = %v", d.Name, d.ThumbnailUpdatedAt)
	}
	if len(d.Photos) != 1 || string(d.Photos[0].Props) != `{"x":1}` || d.Photos[0].WidthPx != 30 {
		t.Fatalf("photos = %+v, want only the good one", d.Photos)
	}
	if want := fmt.Sprintf(`{"background":{"image":{"photoId":null}},"center":{"centerPhotoId":%d}}`, d.Photos[0].ID); string(d.Settings) != want {
		t.Errorf("settings = %s, want %s", d.Settings, want)
	}
	if len(d.Texts) != 1 || string(d.Texts[0].Props) != `{"n":2}` || d.Texts[0].ID == "x" {
		t.Errorf("texts = %+v", d.Texts)
	}
	if len(d.Shapes) != 1 || string(d.Shapes[0].Props) != `{"n":1}` {
		t.Errorf("shapes = %+v", d.Shapes)
	}
	if n := len(f.fileNames(t)); n != 1 {
		t.Errorf("files = %q, want 1 photo", f.fileNames(t))
	}
}

func TestImportReplacesEmptyName(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	res, err := f.importPackage(t, f.alex, zipBytes(t, manifestEntry(validManifest), collageEntry(`{"name":" ","settings":{}}`)))
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"nameReplaced"}; res.Name == "" || !slices.Equal(warningKeys(res), want) {
		t.Errorf("name = %q, warnings = %q, want %q", res.Name, warningKeys(res), want)
	}
}

func TestImportSkipsLargeThumbnail(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	thumbnail := append(jpegBytes(t, 10, 10), make([]byte, 1<<20)...)
	res, err := f.importPackage(t, f.alex, zipBytes(t, manifestEntry(validManifest), photoList(), zipEntry{"thumbnail.jpg", thumbnail}))
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"thumbnailInvalid"}; !slices.Equal(warningKeys(res), want) || res.ThumbnailUpdatedAt != nil {
		t.Errorf("warnings = %q, thumbnail = %v, want %q", warningKeys(res), res.ThumbnailUpdatedAt, want)
	}
}

// Entry names are only keys: they never become a path on the disk.
func TestImportIgnoresPathsOfEntries(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	names := []string{"../../../evil.jpg", "/tmp/evil.jpg", `..\evil.jpg`, "photos/../../evil.jpg", "photos/a\x00.jpg", "C:/evil.jpg"}
	entries := []zipEntry{manifestEntry(validManifest)}
	var photos []string
	for i, name := range names {
		entries = append(entries, zipEntry{name, jpegBytes(t, 10+i, 10)})
		jsonName, _ := json.Marshal(name)
		photos = append(photos, fmt.Sprintf(`{"id":%d,"file":%s,"mimeType":"image/jpeg","props":{}}`, i+1, jsonName))
	}
	res, err := f.importPackage(t, f.alex, zipBytes(t, append(entries, photoList(photos...))...))
	if err != nil {
		t.Fatal(err)
	}
	if res.PhotoCount != len(names) || len(res.Warnings) != 0 {
		t.Errorf("result = %+v, want %d photos", res, len(names))
	}
	// fileNames also has the files outside of the data directory.
	prefix := fmt.Sprintf("photos/%d/", res.ID)
	for _, name := range f.fileNames(t) {
		if !strings.HasPrefix(name, prefix) || strings.Contains(name, "evil") {
			t.Errorf("unexpected file %q", name)
		}
	}
}

func TestImportUsesFirstOfDuplicateNames(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	res, err := f.importPackage(t, f.alex, zipBytes(t, manifestEntry(validManifest),
		collageEntry(`{"name":"first","settings":{}}`), collageEntry(`{"name":"second","settings":{}}`)))
	if err != nil || res.Name != "first" {
		t.Errorf("result = %+v, %v, want the first collage.json", res, err)
	}
}

func TestImportChecksStorageLimit(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.addCollage(t, f.alex, "source")
	f.addPhoto(t, f.alex, id, 100)
	data := f.export(t, f.alex, id)
	needed := f.used(t, f.alex) // the import is an equal collage
	before := f.state(t)

	f.setLimit(t, f.sam, needed-1)
	_, err := f.importPackage(t, f.sam, data)
	wantAPIError(t, err, http.StatusConflict, "quota.copy")
	if !maps.Equal(f.state(t).files, before.files) || !reflect.DeepEqual(f.state(t).rows, before.rows) {
		t.Errorf("the refused import left data, files: %q", f.fileNames(t))
	}

	f.setLimit(t, f.sam, needed)
	if _, err := f.importPackage(t, f.sam, data); err != nil {
		t.Errorf("exactly at the limit: %v", err)
	}
	if got := f.used(t, f.sam); got != needed {
		t.Errorf("used storage = %d, want %d", got, needed)
	}
}

// Parallel imports all pass the check before the transaction.
func TestImportChecksStorageLimitConcurrently(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.addCollage(t, f.alex, "source")
	f.addPhoto(t, f.alex, id, 100)
	data := f.export(t, f.alex, id)
	needed := f.used(t, f.alex)
	f.setLimit(t, f.sam, 2*needed)

	var succeeded atomic.Int32
	var wg sync.WaitGroup
	for range 6 {
		wg.Go(func() {
			if _, err := f.importPackage(t, f.sam, data); err != nil {
				wantAPIError(t, err, http.StatusConflict, "quota.copy")
				return
			}
			succeeded.Add(1)
		})
	}
	wg.Wait()
	if n := succeeded.Load(); n != 2 {
		t.Errorf("%d imports succeeded, want 2", n)
	}
	if got := f.used(t, f.sam); got != 2*needed {
		t.Errorf("used storage = %d, want %d", got, 2*needed)
	}
	if n := len(f.fileNames(t)); n != 3 {
		t.Errorf("files = %q, want the photo of the source and of 2 imports", f.fileNames(t))
	}
}

// brokenDisk gives err for the bytes from the offset start to end.
type brokenDisk struct {
	io.ReaderAt
	start, end int64
	err        error
}

func (r brokenDisk) ReadAt(p []byte, off int64) (int, error) {
	if off < r.end && off+int64(len(p)) > r.start {
		return 0, r.err
	}
	return r.ReaderAt.ReadAt(p, off)
}

// An error of the server disk is not a bad package: the import must not make a
// collage without the photo.
func TestImportStopsOnDiskError(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, _ := addFullCollage(t, f)
	data := f.export(t, f.alex, id)
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	before := f.state(t)
	broken := 0
	for _, entry := range zr.File {
		if !strings.HasPrefix(entry.Name, "photos/") && entry.Name != "thumbnail.jpg" {
			continue
		}
		broken++
		start, err := entry.DataOffset()
		if err != nil {
			t.Fatal(err)
		}
		errDisk := &fs.PathError{Op: "read", Path: "upload", Err: errors.New("input/output error")}
		disk := brokenDisk{bytes.NewReader(data), start, start + int64(entry.CompressedSize64), errDisk}
		if _, err := f.svc.Import(t.Context(), f.sam, disk, int64(len(data))); !errors.Is(err, errDisk) {
			t.Errorf("%s: err = %v, want the disk error", entry.Name, err)
		}
	}
	if broken != 3 {
		t.Errorf("%d entries tested, want 2 photos and the thumbnail", broken)
	}
	if !reflect.DeepEqual(f.state(t), before) {
		t.Errorf("rows or files are left: %q", f.fileNames(t))
	}
}

// The database fails after the photo files are written.
func TestImportErrorInTransactionLeavesNothing(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, _ := addFullCollage(t, f)
	data := f.export(t, f.alex, id)
	before := f.state(t)
	err := f.gdb.Exec(`CREATE TRIGGER fail BEFORE INSERT ON collage_shapes BEGIN SELECT RAISE(ABORT, 'test error'); END`).Error
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.importPackage(t, f.sam, data); err == nil {
		t.Fatal("no error")
	}
	if after := f.state(t); !reflect.DeepEqual(after, before) {
		t.Errorf("rows or files are left: %q", f.fileNames(t))
	}
}

func TestImportStopsOnCancel(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id, _ := addFullCollage(t, f)
	data := f.export(t, f.alex, id)
	before := f.state(t)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := f.svc.Import(ctx, f.sam, bytes.NewReader(data), int64(len(data))); !errors.Is(err, context.Canceled) {
		t.Errorf("err = %v, want canceled", err)
	}
	if !reflect.DeepEqual(f.state(t), before) {
		t.Error("the canceled import changed the data")
	}
}

func TestPackageFileName(t *testing.T) {
	t.Parallel()
	tests := map[string]struct{ in, want string }{
		"normal":           {"Ferien 2026 – Öland", "ferien_2026_–_öland.collageomat"},
		"run":              {"Demo: Fun", "demo_fun.collageomat"},
		"outer":            {" _?Demo\u00a0\ufeffFun!: ", "demo_fun!.collageomat"},
		"own underscores":  {"a__b _ c", "a__b___c.collageomat"},
		"only invalid":     {"?_/", "collage.collageomat"},
		"path":             {"../../etc/passwd", ".._.._etc_passwd.collageomat"},
		"forbidden":        {`a/b\c:d*e?f"g<h>i|j`, "a_b_c_d_e_f_g_h_i_j.collageomat"},
		"header injection": {"a\r\nSet-Cookie: x\x00\x7f", "a_set-cookie_x.collageomat"},
		"empty":            {"", "collage.collageomat"},
		"only spaces":      {"  ", "collage.collageomat"},
		"243 bytes":        {strings.Repeat("a", 243), strings.Repeat("a", 243) + ".collageomat"},
		"244 bytes":        {strings.Repeat("a", 244), strings.Repeat("a", 243) + ".collageomat"},
		"cut in a character": {
			strings.Repeat("a", 242) + "üü", strings.Repeat("a", 242) + ".collageomat",
		},
		"cut at a separator": {
			strings.Repeat("a", 242) + " b", strings.Repeat("a", 242) + ".collageomat",
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			got := collage.PackageFileName(tt.in)
			if got != tt.want {
				t.Errorf("name = %q, want %q", got, tt.want)
			}
			if len(got) > 255 {
				t.Errorf("the name has %d bytes, want at most 255", len(got))
			}
		})
	}
}

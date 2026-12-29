package photo

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"collageomat/internal/apperr"
	"collageomat/internal/connector"
)

// fakeSources is a photo source with the images of assets. An unknown asset
// gives an upstream error.
type fakeSources struct {
	assets map[string]fakeAsset
	owners map[uint]uint // connector id -> user id
	// before is called before each download (may be nil).
	before func(assetID string)

	mu        sync.Mutex
	requested []string
	sizes     []ImageSize  // of requested
	open      atomic.Int32 // bodies that are not closed
}

type fakeAsset struct {
	data        []byte
	contentType string
	fallback    bool
}

func (s *fakeSources) Source(_ context.Context, userID, connectorID uint) (Source, error) {
	if owner, ok := s.owners[connectorID]; !ok || owner != userID {
		return nil, apperr.ErrNotFound
	}
	return s, nil
}

func (s *fakeSources) Image(_ context.Context, assetID string, size ImageSize) (SourceImage, error) {
	s.mu.Lock()
	s.requested = append(s.requested, assetID)
	s.sizes = append(s.sizes, size)
	s.mu.Unlock()
	if s.before != nil {
		s.before(assetID)
	}
	a, ok := s.assets[assetID]
	if !ok {
		return SourceImage{}, apperr.Upstream("fake.unknownAsset", nil, "unknown asset")
	}
	s.open.Add(1)
	return SourceImage{
		Body: &fakeBody{Reader: bytes.NewReader(a.data), open: &s.open}, ContentType: a.contentType, Fallback: a.fallback,
	}, nil
}

type fakeBody struct {
	io.Reader
	open *atomic.Int32
}

func (b *fakeBody) Close() error {
	b.open.Add(-1)
	return nil
}

// importFixture is a fixture with a connector of alex and one of sam.
type importFixture struct {
	*fixture
	connectorID, samConnectorID uint
}

func newImportFixture(t *testing.T, assets map[string]fakeAsset) *importFixture {
	t.Helper()
	f := &importFixture{fixture: newFixture(t)}
	f.samConnectorID = f.addConnector(t, f.sam)
	f.connectorID = f.addConnector(t, f.alex)
	f.sources.owners = map[uint]uint{f.samConnectorID: f.sam, f.connectorID: f.alex}
	f.sources.assets = assets
	t.Cleanup(func() {
		if n := f.sources.open.Load(); n != 0 {
			t.Errorf("%d downloads were not closed", n)
		}
	})
	return f
}

func (f *importFixture) importAssets(t *testing.T, size ImageSize, assetIDs ...string) (ImportResult, error) {
	t.Helper()
	return f.svc.Import(t.Context(), f.alex, f.alexCollage, f.connectorID, assetIDs, size)
}

func TestImport(t *testing.T) {
	t.Parallel()
	a, b := jpegBytes(t, 30, 20), jpegBytes(t, 40, 20)
	f := newImportFixture(t, map[string]fakeAsset{
		"a": {data: a, contentType: "image/jpeg"},
		"b": {data: b, contentType: "image/jpeg; charset=binary"},
	})

	res, err := f.importAssets(t, SizePreview, "a", " a ", "a")
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Photos) != 1 || res.Skipped != 0 || res.PreviewFallbacks != 0 {
		t.Fatalf("result = %+v, want one photo", res)
	}
	p := res.Photos[0]
	if p.ConnectorID == nil || *p.ConnectorID != f.connectorID || p.SourceAssetID != "a" || p.WidthPx != 30 || p.HeightPx != 20 {
		t.Errorf("photo = %+v", p)
	}
	if f.diskFiles(t)[p.FileName] != string(a) {
		t.Error("the preview was not stored unchanged")
	}

	// A second import takes only the new asset.
	res, err = f.importAssets(t, SizePreview, "a", "b")
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Photos) != 1 || res.Photos[0].SourceAssetID != "b" || res.Skipped != 1 {
		t.Errorf("result = %+v, want photo b and 1 skipped", res)
	}
	f.wantConsistent(t, 2)
	if want := []string{"a", "b"}; !slices.Equal(f.sources.requested, want) {
		t.Errorf("downloads = %q, want %q", f.sources.requested, want)
	}
}

func TestImportRejectsConnectorOfOtherUser(t *testing.T) {
	t.Parallel()
	f := newImportFixture(t, map[string]fakeAsset{"a": {data: jpegBytes(t, 3, 2), contentType: "image/jpeg"}})
	_, err := f.svc.Import(t.Context(), f.alex, f.alexCollage, f.samConnectorID, []string{"a"}, SizePreview)
	wantNotFound(t, err)
	if len(f.sources.requested) != 0 {
		t.Errorf("downloads = %q, want none", f.sources.requested)
	}
	f.wantConsistent(t, 0)
}

// An asset is skipped only for the same collage and the same connector.
func TestImportSameAssetIDFromOtherPlace(t *testing.T) {
	t.Parallel()
	f := newImportFixture(t, map[string]fakeAsset{"a": {data: jpegBytes(t, 3, 2), contentType: "image/jpeg"}})
	secondCollage, secondConnector := f.addCollage(t, f.alex), f.addConnector(t, f.alex)
	f.sources.owners[secondConnector] = f.alex

	for i, target := range []struct{ collageID, connectorID uint }{
		{f.alexCollage, f.connectorID}, {secondCollage, f.connectorID}, {f.alexCollage, secondConnector},
	} {
		res, err := f.svc.Import(t.Context(), f.alex, target.collageID, target.connectorID, []string{"a"}, SizePreview)
		if err != nil || len(res.Photos) != 1 || res.Skipped != 0 {
			t.Errorf("import %d = %+v, %v, want one photo", i+1, res, err)
		}
	}
	f.wantConsistent(t, 3)
}

func TestImportOriginalSize(t *testing.T) {
	t.Parallel()
	preview := jpegBytes(t, 30, 20)
	f := newImportFixture(t, map[string]fakeAsset{
		"original": {data: pngBytes(t, 3000, 10), contentType: "image/png"},
		"heic":     {data: preview, contentType: "image/jpeg", fallback: true},
	})
	res, err := f.importAssets(t, SizeOriginal, "original", "heic")
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Photos) != 2 || res.PreviewFallbacks != 1 {
		t.Fatalf("result = %+v, want 2 photos and 1 fallback", res)
	}
	if want := []ImageSize{SizeOriginal, SizeOriginal}; !slices.Equal(f.sources.sizes, want) {
		t.Errorf("requested sizes = %q, want %q", f.sources.sizes, want)
	}
	files := f.diskFiles(t)
	for _, p := range res.Photos {
		if p.SourceAssetID == "original" && (p.WidthPx != 3000 || p.MimeType != "image/jpeg") {
			t.Errorf("original = %+v, want a JPEG with full width", p)
		}
		if p.SourceAssetID == "heic" && files[p.FileName] != string(preview) {
			t.Error("the preview fallback was not stored unchanged")
		}
	}
	f.wantConsistent(t, 2)
}

// The answer of an external server is not trusted.
func TestImportRejectsBadImage(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		asset   fakeAsset
		size    ImageSize
		wantKey string // reason in the error of the asset
	}{
		"HTML page":              {fakeAsset{data: []byte("<html>"), contentType: "text/html"}, SizePreview, "photo.previewTypeUnsupported"},
		"HTML with image type":   {fakeAsset{data: []byte("<html>"), contentType: "image/jpeg"}, SizePreview, "image.unreadable"},
		"other type than header": {fakeAsset{data: pngBytes(t, 1, 1), contentType: "image/webp"}, SizePreview, "image.typeMismatch"},
		"empty":                  {fakeAsset{contentType: "image/jpeg"}, SizePreview, "photo.imageEmpty"},
		"too large":              {fakeAsset{data: make([]byte, maxPreviewBytes+1), contentType: "image/jpeg"}, SizePreview, "photo.imageTooLarge"},
		"original as SVG":        {fakeAsset{data: []byte("<svg/>"), contentType: "image/svg+xml"}, SizeOriginal, "photo.originalTypeUnsupported"},
		"broken original":        {fakeAsset{data: []byte("x"), contentType: "image/png"}, SizeOriginal, "image.unsupported"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newImportFixture(t, map[string]fakeAsset{"a": tt.asset})
			_, err := f.importAssets(t, tt.size, "a")
			wantAPIError(t, err, http.StatusBadGateway, "photo.importAssetFailed")
			if u, ok := apperr.AsUpstream(err); !ok || u.Params["reasonKey"] != tt.wantKey || u.Params["assetId"] != "a" {
				t.Errorf("err = %#v, want the reason %q", err, tt.wantKey)
			}
			f.wantConsistent(t, 0)
		})
	}
}

// Photos from before the error stay, and a repeated import skips them.
func TestImportPartialFailure(t *testing.T) {
	t.Parallel()
	image := fakeAsset{data: jpegBytes(t, 3, 2), contentType: "image/jpeg"}
	f := newImportFixture(t, map[string]fakeAsset{"a": image, "b": image})
	// "missing" fails when both others have started; those are finished.
	var started sync.WaitGroup
	started.Add(2)
	f.sources.before = func(assetID string) {
		if assetID == "missing" {
			started.Wait()
			return
		}
		started.Done()
	}

	res, err := f.importAssets(t, SizePreview, "a", "missing", "b")
	wantAPIError(t, err, http.StatusBadGateway, "photo.importAssetFailed")
	if len(res.Photos) != 2 {
		t.Errorf("%d photos in the result, want 2", len(res.Photos))
	}
	f.wantConsistent(t, 2)

	f.sources.before = nil
	f.sources.assets["missing"] = image
	res, err = f.importAssets(t, SizePreview, "a", "missing", "b")
	if err != nil || res.Skipped != 2 || len(res.Photos) != 1 {
		t.Errorf("second import = %+v, %v, want 1 photo and 2 skipped", res, err)
	}
	f.wantConsistent(t, 3)
}

func TestImportStopsAfterFailure(t *testing.T) {
	t.Parallel()
	f := newImportFixture(t, nil) // each download fails
	ids := make([]string, 200)
	for i := range ids {
		ids[i] = fmt.Sprint(i)
	}
	_, err := f.importAssets(t, SizePreview, ids...)
	wantAPIError(t, err, http.StatusBadGateway, "photo.importAssetFailed")
	if n := len(f.sources.requested); n > 2*importWorkers {
		t.Errorf("%d downloads after the first failure", n)
	}
}

func TestImportStorageLimit(t *testing.T) {
	t.Parallel()
	image := fakeAsset{data: jpegBytes(t, 3, 2), contentType: "image/jpeg"}
	assets := make(map[string]fakeAsset)
	var ids []string
	for i := range 10 {
		ids = append(ids, fmt.Sprint(i))
		assets[ids[i]] = image
	}
	f := newImportFixture(t, assets)
	limit := f.used(t, f.alex) + 3*(int64(len(image.data))+rowBytes)
	f.setLimit(t, f.alex, limit)

	res, err := f.importAssets(t, SizePreview, ids...)
	wantAPIError(t, err, http.StatusConflict, "quota.photo")
	if len(res.Photos) != 3 {
		t.Errorf("%d photos imported, want 3", len(res.Photos))
	}
	f.wantConsistent(t, 3)

	// Now the storage is full: no download at all.
	f.sources.requested = nil
	_, err = f.importAssets(t, SizePreview, ids...)
	wantAPIError(t, err, http.StatusConflict, "quota.full")
	if len(f.sources.requested) != 0 {
		t.Errorf("downloads %q with a full storage", f.sources.requested)
	}
}

func TestImportRejectsBadInput(t *testing.T) {
	t.Parallel()
	tooMany := make([]string, MaxImportAssets+1)
	for i := range tooMany {
		tooMany[i] = fmt.Sprint(i)
	}
	tests := map[string]struct {
		noConnector bool
		size        ImageSize
		assetIDs    []string
		wantKey     string
	}{
		"no assets":    {size: SizePreview, wantKey: "request.invalid"},
		"empty id":     {size: SizePreview, assetIDs: []string{"a", " "}, wantKey: "request.invalid"},
		"201 bytes":    {size: SizePreview, assetIDs: []string{strings.Repeat("a", 201)}, wantKey: "request.invalid"},
		"501 assets":   {size: SizePreview, assetIDs: tooMany, wantKey: "photo.tooManyAssets"},
		"unknown size": {size: "huge", assetIDs: []string{"a"}, wantKey: "request.invalid"},
		"no connector": {noConnector: true, size: SizePreview, assetIDs: []string{"a"}, wantKey: "request.invalid"},
	}
	f := newImportFixture(t, nil)
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			connectorID := f.connectorID
			if tt.noConnector {
				connectorID = 0
			}
			_, err := f.svc.Import(t.Context(), f.alex, f.alexCollage, connectorID, tt.assetIDs, tt.size)
			wantAPIError(t, err, http.StatusBadRequest, tt.wantKey)
		})
	}
	if len(f.sources.requested) != 0 {
		t.Errorf("downloads %q for bad input", f.sources.requested)
	}
}

func TestNormalizeAssetIDsAtLimit(t *testing.T) {
	t.Parallel()
	// The limit counts different assets.
	ids := []string{strings.Repeat("a", 200), strings.Repeat("a", 200)}
	for i := range MaxImportAssets - 1 {
		ids = append(ids, fmt.Sprint(i))
	}
	got, err := normalizeAssetIDs(ids)
	if err != nil || len(got) != MaxImportAssets {
		t.Errorf("%d ids, err %v, want %d", len(got), err, MaxImportAssets)
	}
}

type fakeLoader struct{ typeName string }

func (l fakeLoader) LoadConfig(_ context.Context, userID, _ uint) (connector.Connector, json.RawMessage, error) {
	if userID != 1 {
		return connector.Connector{}, nil, apperr.ErrNotFound
	}
	return connector.Connector{Type: l.typeName}, nil, nil
}

func TestSourcesByType(t *testing.T) {
	t.Parallel()
	fake := &fakeSources{owners: map[uint]uint{5: 1}}
	byType := map[string]Sources{"fake": fake}

	got, err := NewSourcesByType(fakeLoader{"fake"}, byType).Source(t.Context(), 1, 5)
	if err != nil || got != Source(fake) {
		t.Errorf("source = %v, %v, want the source of the type", got, err)
	}
	_, err = NewSourcesByType(fakeLoader{"other"}, byType).Source(t.Context(), 1, 5)
	wantAPIError(t, err, http.StatusBadRequest, "request.invalid")
	_, err = NewSourcesByType(fakeLoader{"fake"}, byType).Source(t.Context(), 2, 5)
	wantNotFound(t, err)
}

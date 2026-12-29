package quota_test

import (
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"gorm.io/gorm"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/collage"
	"collageomat/internal/connector"
	"collageomat/internal/httpapi"
	"collageomat/internal/jsoncol"
	"collageomat/internal/photo"
	"collageomat/internal/quota"
	"collageomat/internal/settings"
	"collageomat/internal/testdb"
)

const serverDefault = 5000

// newService returns a quota service with the server default serverDefault.
func newService(t *testing.T) (*quota.Service, *gorm.DB) {
	t.Helper()
	gdb := testdb.Open(t, &auth.User{}, &collage.Collage{}, &collage.CollageText{}, &collage.CollageShape{},
		&connector.Connector{}, &photo.Photo{}, &settings.SystemSetting{})
	settingsSvc := settings.NewService(settings.NewGormStore(gdb))
	if _, err := settingsSvc.Update(t.Context(), settings.Settings{MaxUserStorageBytes: serverDefault}); err != nil {
		t.Fatal(err)
	}
	return quota.NewService(quota.NewGormStore(gdb), photo.NewGormStore(gdb), settingsSvc), gdb
}

func create(t *testing.T, gdb *gorm.DB, row any) {
	t.Helper()
	if err := gdb.Create(row).Error; err != nil {
		t.Fatal(err)
	}
}

func addUser(t *testing.T, gdb *gorm.DB, name string, limit *int64) uint {
	t.Helper()
	u := auth.User{Username: name, PasswordHash: "x", IsActive: true, MaxStorageBytes: limit}
	create(t, gdb, &u)
	return u.ID
}

// addCollage adds a collage with photos of the given sizes.
func addCollage(t *testing.T, gdb *gorm.DB, userID uint, contentBytes int64, photoSizes ...int64) {
	t.Helper()
	empty := jsoncol.JSON("{}")
	c := collage.Collage{UserID: userID, Name: "x", Settings: empty, ContentBytes: contentBytes}
	if err := gdb.Omit("User").Create(&c).Error; err != nil {
		t.Fatal(err)
	}
	for _, size := range photoSizes {
		p := photo.Photo{CollageID: c.ID, SourceAssetID: "x", FileName: "x", MimeType: "x", Props: empty, SizeBytes: size}
		if err := gdb.Omit("Collage").Create(&p).Error; err != nil {
			t.Fatal(err)
		}
	}
}

func TestUsage(t *testing.T) {
	t.Parallel()
	svc, gdb := newService(t)
	withDefault := addUser(t, gdb, "default", nil)
	unlimited := addUser(t, gdb, "unlimited", new(int64(0)))
	own := addUser(t, gdb, "own", new(int64(100)))
	empty := addUser(t, gdb, "empty", nil)
	addCollage(t, gdb, withDefault, 10, 1000, 2000)
	addCollage(t, gdb, withDefault, 20) // without photos
	addCollage(t, gdb, unlimited, 30, 7)
	addCollage(t, gdb, own, 40, 500)

	tests := map[string]struct {
		userID              uint
		wantUsed, wantLimit int64
	}{
		"server default":                {withDefault, 3030, serverDefault},
		"own limit 0 = unlimited":       {unlimited, 37, 0},
		"own limit":                     {own, 540, 100},
		"user without collages or data": {empty, 0, serverDefault},
	}
	for name, tt := range tests {
		used, limit, err := svc.Usage(t.Context(), tt.userID)
		if err != nil || used != tt.wantUsed || limit != tt.wantLimit {
			t.Errorf("%s: used %d, limit %d, err %v, want %d and %d", name, used, limit, err, tt.wantUsed, tt.wantLimit)
		}
	}

	all, err := svc.UsedBytesAllUsers(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if all[withDefault] != 3030 || all[unlimited] != 37 || all[own] != 540 || all[empty] != 0 {
		t.Errorf("used bytes of all users = %v", all)
	}

	if _, _, err := svc.Usage(t.Context(), 999); !errors.Is(err, apperr.ErrNotFound) {
		t.Errorf("unknown user: err = %v, want not found", err)
	}
}

func TestUnlimitedService(t *testing.T) {
	t.Parallel()
	_, gdb := newService(t)
	userID := addUser(t, gdb, "local", new(int64(100)))
	addCollage(t, gdb, userID, 10, 500)
	used, limit, err := quota.NewUnlimitedService(photo.NewGormStore(gdb)).Usage(t.Context(), userID)
	if err != nil || used != 510 || limit != 0 {
		t.Errorf("used %d, limit %d, err %v, want 510 and 0", used, limit, err)
	}
}

func TestExceeds(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		used, needed, limit int64
		want                bool
	}{
		"exactly the limit":    {60, 40, 100, false},
		"one byte more":        {60, 41, 100, true},
		"already over, no new": {101, 0, 100, true},
		"unlimited":            {math.MaxInt64 - 1, 1, 0, false},
	}
	for name, tt := range tests {
		if got := quota.Exceeds(tt.used, tt.needed, tt.limit); got != tt.want {
			t.Errorf("%s: %v, want %v", name, got, tt.want)
		}
	}
}

func TestFull(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		used, limit int64
		want        bool
	}{
		"one byte free":     {99, 100, false},
		"exactly the limit": {100, 100, true},
		"over the limit":    {101, 100, true},
		"unlimited":         {math.MaxInt64, 0, false},
	}
	for name, tt := range tests {
		if got := quota.Full(tt.used, tt.limit); got != tt.want {
			t.Errorf("%s: %v, want %v", name, got, tt.want)
		}
	}
}

// The frontend builds its text from the key and the numbers.
func TestErrorsAreConflictsWithNumbers(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		err  error
		want string
	}{
		"quota.full":  {quota.FullError(5, 7), `"params":{"limitBytes":7,"usedBytes":5}`},
		"quota.photo": {quota.PhotoError(5, 7, 3), `"params":{"limitBytes":7,"neededBytes":3,"usedBytes":5}`},
		"quota.copy":  {quota.CopyError(5, 7, 3), `"params":{"limitBytes":7,"neededBytes":3,"usedBytes":5}`},
	}
	for key, tt := range tests {
		rec := httptest.NewRecorder()
		httpapi.WriteServiceError(rec, tt.err)
		body := rec.Body.String()
		if rec.Code != http.StatusConflict || !strings.Contains(body, `"`+key+`"`) || !strings.Contains(body, tt.want) {
			t.Errorf("%s: response = %d %s", key, rec.Code, body)
		}
	}
}

func TestFormatBytes(t *testing.T) {
	t.Parallel()
	tests := map[int64]string{
		0: "0 B", 999: "999 B", 1000: "1 kB", 12_345: "12.35 kB", 3_100_000: "3.1 MB",
		1_950_000_000: "1.95 GB", 100_000_000_000: "100 GB", 5_000_000_000_000: "5 TB", 5_000_000_000_000_000: "5000 TB",
	}
	for n, want := range tests {
		if got := quota.FormatBytes(n); got != want {
			t.Errorf("FormatBytes(%d) = %q, want %q", n, got, want)
		}
	}
}

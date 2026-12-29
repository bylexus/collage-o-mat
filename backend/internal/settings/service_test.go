package settings

import (
	"testing"

	"collageomat/internal/apperr"
	"collageomat/internal/jsoncol"
	"collageomat/internal/testdb"
)

func newTestService(t *testing.T) (*Service, *GormStore) {
	t.Helper()
	store := NewGormStore(testdb.Open(t, &SystemSetting{}))
	return NewService(store), store
}

func wantLimit(t *testing.T, svc *Service, want int64) {
	t.Helper()
	got, err := svc.Get(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if got.MaxUserStorageBytes != want {
		t.Errorf("maxUserStorageBytes = %d, want %d", got.MaxUserStorageBytes, want)
	}
}

func TestUpdate(t *testing.T) {
	t.Parallel()
	svc, store := newTestService(t)
	wantLimit(t, svc, 2_000_000_000) // default

	// 0 (unlimited) must not become the default; large values stay exact.
	for _, limit := range []int64{0, 1, 1<<53 + 1, 1<<63 - 1} {
		got, err := svc.Update(t.Context(), Settings{MaxUserStorageBytes: limit})
		if err != nil || got.MaxUserStorageBytes != limit {
			t.Errorf("Update(%d) = %+v, %v", limit, got, err)
		}
		wantLimit(t, svc, limit)
	}
	rows, err := store.List(t.Context())
	if err != nil || len(rows) != 1 {
		t.Errorf("%d rows (err %v), want 1", len(rows), err)
	}
}

func TestUpdateRejectsNegativeLimit(t *testing.T) {
	t.Parallel()
	svc, _ := newTestService(t)
	if _, err := svc.Update(t.Context(), Settings{MaxUserStorageBytes: 5}); err != nil {
		t.Fatal(err)
	}
	_, err := svc.Update(t.Context(), Settings{MaxUserStorageBytes: -1})
	if v, ok := apperr.AsValidation(err); !ok || v.Key != "settings.maxUserStorageNegative" {
		t.Errorf("err = %v, want a validation error", err)
	}
	wantLimit(t, svc, 5)
}

// A row of a newer or older version of the app must not break the start.
func TestGetIgnoresUnknownKey(t *testing.T) {
	t.Parallel()
	svc, store := newTestService(t)
	err := store.UpsertAll(t.Context(), []SystemSetting{{Key: "removedSetting", Value: jsoncol.JSON(`{"a":1}`)}})
	if err != nil {
		t.Fatal(err)
	}
	wantLimit(t, svc, 2_000_000_000)
}

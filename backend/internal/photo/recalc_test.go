package photo

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestRecalcSizes(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	correct, wrong, missing := f.addPhoto(t), f.addPhoto(t), f.addPhoto(t)
	if err := f.store.UpdateSize(t.Context(), wrong.ID, 0); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(f.dir, missing.FileName)); err != nil {
		t.Fatal(err)
	}

	// Another user is not touched.
	if res, err := RecalcSizes(t.Context(), f.store, f.files, "sam"); err != nil || len(res) != 1 || res[0].Updated != 0 {
		t.Errorf("result for sam = %+v, %v", res, err)
	}
	if got := f.rows(t)[1].SizeBytes; got != 0 {
		t.Errorf("size = %d, want no change", got)
	}

	res, err := RecalcSizes(t.Context(), f.store, f.files, "") // all users
	if err != nil {
		t.Fatal(err)
	}
	if len(res) != 2 || res[0].Username != "alex" || res[1].Username != "sam" {
		t.Fatalf("result = %+v, want alex and sam", res)
	}
	alex := res[0]
	if alex.Updated != 1 || alex.Unchanged != 1 || alex.Missing != 1 ||
		!slices.Equal(alex.MissingFiles, []string{missing.FileName}) {
		t.Errorf("result = %+v, want 1 updated, 1 unchanged, 1 missing", alex)
	}
	if alex.UsedBytes != f.used(t, f.alex) {
		t.Errorf("used bytes = %d, want %d", alex.UsedBytes, f.used(t, f.alex))
	}
	rows := f.rows(t)
	want := []int64{correct.SizeBytes, wrong.SizeBytes, missing.SizeBytes}
	if got := []int64{rows[0].SizeBytes, rows[1].SizeBytes, rows[2].SizeBytes}; !slices.Equal(got, want) {
		t.Errorf("sizes = %v, want %v", got, want)
	}

	if _, err := RecalcSizes(t.Context(), f.store, f.files, "nobody"); err == nil {
		t.Error("no error for an unknown user")
	}
}

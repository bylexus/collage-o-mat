package photo

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"collageomat/internal/collage"
	"collageomat/internal/db"
	"collageomat/internal/jsoncol"
)

// stage adds two photos to a new staging place.
func (f *fixture) stage(t *testing.T) collage.StagedPhotos {
	t.Helper()
	staged := f.photos.StagePhotos()
	for i := range 2 {
		err := staged.Add(collage.NewPhoto{
			Data: jpegBytes(t, 10+i, 10), MimeType: "image/jpeg", Props: jsoncol.JSON(`{"n":1}`),
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	return staged
}

// storeStaged runs Store for the collage of alex in a transaction that is
// committed or rolled back.
func (f *fixture) storeStaged(t *testing.T, staged collage.StagedPhotos, commit bool) {
	t.Helper()
	errRollback := errors.New("rollback")
	err := db.NewTransactor(f.gdb).InTx(t.Context(), func(ctx context.Context) error {
		ids, err := staged.Store(ctx, f.alexCollage)
		if err != nil || len(ids) != 2 {
			t.Errorf("Store = %v, %v, want 2 ids", ids, err)
		}
		if !commit {
			return errRollback
		}
		return err
	})
	if commit != (err == nil) {
		t.Fatal(err)
	}
}

// restart does the cleanup of the app start.
func (f *fixture) restart(t *testing.T) {
	t.Helper()
	if err := RemoveStaged(t.Context(), f.store, f.files); err != nil {
		t.Fatal(err)
	}
}

func TestStagedPhotos(t *testing.T) {
	t.Parallel()
	for _, commit := range []bool{true, false} {
		// With an old photo, the directory of the collage exists already.
		for _, oldPhotos := range []int{0, 1} {
			f := newFixture(t)
			for range oldPhotos {
				f.addPhoto(t)
			}
			staged := f.stage(t)
			f.storeStaged(t, staged, commit)
			if err := staged.Close(commit); err != nil {
				t.Error(err)
			}
			want := oldPhotos
			if commit {
				want += 2
			}
			f.wantConsistent(t, want)
		}
	}
}

// The app can stop at any time; the next start must leave each photo with its
// file and no other files.
func TestRemoveStagedAfterCrash(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		crash func(t *testing.T, f *fixture)
		want  int // photos, incl. an old one
	}{
		"before the transaction": {
			func(t *testing.T, f *fixture) { f.stage(t) }, 1,
		},
		"files moved, not committed": {
			func(t *testing.T, f *fixture) { f.storeStaged(t, f.stage(t), false) }, 1,
		},
		"committed, not cleaned up": {
			func(t *testing.T, f *fixture) { f.storeStaged(t, f.stage(t), true) }, 3,
		},
		"committed, move lost": {
			func(t *testing.T, f *fixture) {
				staged := f.stage(t).(*stagedPhotos)
				f.storeStaged(t, staged, true)
				for _, p := range staged.photos {
					if err := f.files.Move(p.FileName, stagedPath(staged.dir, p.FileName)); err != nil {
						t.Fatal(err)
					}
				}
			}, 3,
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newFixture(t)
			f.addPhoto(t)
			tt.crash(t, f)
			f.restart(t)
			f.wantConsistent(t, tt.want)
			f.restart(t) // nothing to do
			f.wantConsistent(t, tt.want)
		})
	}
}

// One unreadable directory must not stop the start or the cleanup of the
// others.
func TestRemoveStagedWithBrokenMoveList(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.addPhoto(t)
	if err := f.files.Save(stagingDir+"/0broken/"+moveListName, strings.NewReader("{")); err != nil {
		t.Fatal(err)
	}
	f.stage(t)
	f.restart(t)

	entries, err := os.ReadDir(filepath.Join(f.dir, stagingDir))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "0broken" {
		t.Errorf("staging directories = %v, want only the broken one", entries)
	}
	if n := len(f.rows(t)); n != 1 {
		t.Errorf("%d photos, want 1", n)
	}
}

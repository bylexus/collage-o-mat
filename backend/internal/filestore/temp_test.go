package filestore

import (
	"os"
	"path/filepath"
	"testing"
)

func TestTempStoreCreate(t *testing.T) {
	t.Parallel()
	dir := filepath.Join(t.TempDir(), "tmp")
	s, err := NewTemp(dir)
	if err != nil {
		t.Fatal(err)
	}
	first, removeFirst, err := s.Create()
	if err != nil {
		t.Fatal(err)
	}
	_, removeSecond, err := s.Create()
	if err != nil {
		t.Fatal(err)
	}

	// Data can come in any order.
	for _, part := range []struct {
		data   string
		offset int64
	}{{"cd", 2}, {"ab", 0}} {
		if _, err := first.WriteAt([]byte(part.data), part.offset); err != nil {
			t.Fatal(err)
		}
	}
	buf := make([]byte, 4)
	if _, err := first.ReadAt(buf, 0); err != nil || string(buf) != "abcd" {
		t.Errorf("content = %q (err %v), want abcd", buf, err)
	}

	if err := removeFirst(); err != nil {
		t.Error(err)
	}
	if n := len(fileTree(t, dir)); n != 1 {
		t.Errorf("%d files after the first remove, want 1", n)
	}
	if err := removeSecond(); err != nil {
		t.Error(err)
	}
	wantTree(t, dir, map[string]string{})
}

func TestNewTempRemovesOnlyOwnFiles(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	old, err := NewTemp(dir)
	if err != nil {
		t.Fatal(err)
	}
	// The app stops without a remove.
	if _, _, err := old.Create(); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "collageomat-dir.tmp"), 0o700); err != nil {
		t.Fatal(err)
	}
	foreign := map[string]string{
		"collageomat.db":               "database",
		"other.tmp":                    "x",
		"collageomat-1.tmp.txt":        "x",
		"collageomat-dir.tmp/file.txt": "x",
	}
	for name, content := range foreign {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	if _, err := NewTemp(dir); err != nil {
		t.Fatal(err)
	}
	wantTree(t, dir, foreign)
}

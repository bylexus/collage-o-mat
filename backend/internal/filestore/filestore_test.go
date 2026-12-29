package filestore

import (
	"errors"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/iotest"
)

func newStore(t *testing.T, dir string) *Store {
	t.Helper()
	s, err := New(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func save(t *testing.T, s *Store, path, content string) {
	t.Helper()
	if err := s.Save(path, strings.NewReader(content)); err != nil {
		t.Fatal(err)
	}
}

func read(t *testing.T, s *Store, path string) string {
	t.Helper()
	f, err := s.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	b, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// fileTree returns the content of all files below dir by relative path. It
// does not follow symlinks.
func fileTree(t *testing.T, dir string) map[string]string {
	t.Helper()
	tree := make(map[string]string)
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || !d.Type().IsRegular() {
			return err
		}
		rel, _ := filepath.Rel(dir, path)
		b, err := os.ReadFile(path)
		tree[filepath.ToSlash(rel)] = string(b)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return tree
}

func wantTree(t *testing.T, dir string, want map[string]string) {
	t.Helper()
	if got := fileTree(t, dir); !maps.Equal(got, want) {
		t.Errorf("files = %q, want %q", got, want)
	}
}

func TestSave(t *testing.T) {
	t.Parallel()
	dir := filepath.Join(t.TempDir(), "not", "yet", "there")
	s := newStore(t, dir)
	save(t, s, "a/b/file.txt", "first")
	save(t, s, "a/b/file.txt", "second")
	save(t, s, "empty.txt", "")

	if got := read(t, s, "a/b/file.txt"); got != "second" {
		t.Errorf("content = %q, want %q", got, "second")
	}
	if size, err := s.Size("a/b/file.txt"); err != nil || size != 6 {
		t.Errorf("size = %d (err %v), want 6", size, err)
	}
	wantTree(t, dir, map[string]string{"a/b/file.txt": "second", "empty.txt": ""})
}

// Until the last byte is written, the old file is complete.
func TestSaveReplacesAtomically(t *testing.T) {
	t.Parallel()
	s := newStore(t, t.TempDir())
	save(t, s, "file.txt", "old")

	atEnd := readerFunc(func([]byte) (int, error) {
		if got := read(t, s, "file.txt"); got != "old" {
			t.Errorf("content during the write = %q, want %q", got, "old")
		}
		return 0, io.EOF
	})
	if err := s.Save("file.txt", io.MultiReader(strings.NewReader("new"), atEnd)); err != nil {
		t.Fatal(err)
	}
	if got := read(t, s, "file.txt"); got != "new" {
		t.Errorf("content = %q, want %q", got, "new")
	}
}

type readerFunc func(p []byte) (int, error)

func (f readerFunc) Read(p []byte) (int, error) { return f(p) }

func TestSaveErrorLeavesNoFile(t *testing.T) {
	t.Parallel()
	errRead := errors.New("connection lost")
	dir := t.TempDir()
	s := newStore(t, dir)
	save(t, s, "old.txt", "old")
	save(t, s, "dir/file.txt", "x")
	before := fileTree(t, dir)

	for _, path := range []string{"old.txt", "new.txt", "dir/new.txt"} {
		err := s.Save(path, io.MultiReader(strings.NewReader("partial"), iotest.ErrReader(errRead)))
		if !errors.Is(err, errRead) {
			t.Errorf("save %q: err = %v, want the read error", path, err)
		}
	}
	// The rename fails: the target is a directory.
	if err := s.Save("dir", strings.NewReader("x")); err == nil {
		t.Error("a directory was replaced by a file")
	}
	wantTree(t, dir, before)
}

func TestSaveConcurrently(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	s := newStore(t, dir)
	contents := []string{strings.Repeat("a", 100_000), strings.Repeat("b", 100_000), strings.Repeat("c", 100_000)}

	var wg sync.WaitGroup
	for _, content := range contents {
		wg.Go(func() {
			if err := s.Save("new/file.txt", strings.NewReader(content)); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if got := read(t, s, "new/file.txt"); !slices.Contains(contents, got) {
		t.Error("the file is a mix of several writes")
	}
	if n := len(fileTree(t, dir)); n != 1 {
		t.Errorf("%d files, want 1", n)
	}
}

func TestMove(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	s := newStore(t, dir)
	save(t, s, "from.txt", "new")
	save(t, s, "to/file.txt", "old")
	if err := s.Move("from.txt", "to/file.txt"); err != nil {
		t.Errorf("replace a file: %v", err)
	}
	if err := s.Move("to", "x/y/moved"); err != nil {
		t.Errorf("move a directory: %v", err)
	}
	wantTree(t, dir, map[string]string{"x/y/moved/file.txt": "new"})
}

func TestList(t *testing.T) {
	t.Parallel()
	s := newStore(t, t.TempDir())
	save(t, s, "dir/b.txt", "")
	save(t, s, "dir/a/x.txt", "")
	got, err := s.List("dir")
	if err != nil {
		t.Fatal(err)
	}
	slices.Sort(got)
	if want := []string{"a", "b.txt"}; !slices.Equal(got, want) {
		t.Errorf("names = %q, want %q", got, want)
	}
}

func TestRemove(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	s := newStore(t, dir)
	for _, path := range []string{"1/a.txt", "1/b.txt", "2/a.txt", "2/sub/b.txt", "22/a.txt"} {
		save(t, s, path, "")
	}
	if err := s.Remove("1/a.txt"); err != nil {
		t.Error(err)
	}
	if err := s.RemoveDir("2"); err != nil {
		t.Error(err)
	}
	wantTree(t, dir, map[string]string{"1/b.txt": "", "22/a.txt": ""})
}

func TestMissingFile(t *testing.T) {
	t.Parallel()
	s := newStore(t, t.TempDir())
	for _, path := range []string{"missing", "missing/file.txt"} {
		if _, err := s.Open(path); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("Open(%q): err = %v, want not exist", path, err)
		}
		if _, err := s.Size(path); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("Size(%q): err = %v, want not exist", path, err)
		}
		if err := s.Move(path, "to"); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("Move(%q): err = %v, want not exist", path, err)
		}
		if names, err := s.List(path); err != nil || len(names) != 0 {
			t.Errorf("List(%q) = %q, %v, want an empty list", path, names, err)
		}
		if err := s.Remove(path); err != nil {
			t.Errorf("Remove(%q): %v", path, err)
		}
		if err := s.RemoveDir(path); err != nil {
			t.Errorf("RemoveDir(%q): %v", path, err)
		}
	}
}

// No operation reads or changes a file outside the store directory.
func TestPathsCannotLeaveStore(t *testing.T) {
	t.Parallel()
	// path is a file outside of the store, dir a directory outside of it.
	operations := map[string]func(s *Store, path, dir string) error{
		"Save":      func(s *Store, path, _ string) error { return s.Save(path, strings.NewReader("hacked")) },
		"Move from": func(s *Store, path, _ string) error { return s.Move(path, "stolen.txt") },
		"Move to":   func(s *Store, path, _ string) error { return s.Move("inside.txt", path) },
		"List": func(s *Store, _, dir string) error {
			names, err := s.List(dir)
			if len(names) != 0 {
				return nil
			}
			return err
		},
		"Open": func(s *Store, path, _ string) error {
			f, err := s.Open(path)
			if err == nil {
				_ = f.Close()
			}
			return err
		},
		"Size": func(s *Store, path, _ string) error {
			_, err := s.Size(path)
			return err
		},
		"Remove":    func(s *Store, path, _ string) error { return s.Remove(path) },
		"RemoveDir": func(s *Store, _, dir string) error { return s.RemoveDir(dir) },
	}
	for opName, operation := range operations {
		for _, prefix := range []string{"..", "sub/../..", "absolute", "link"} {
			t.Run(opName+" "+prefix, func(t *testing.T) {
				t.Parallel()
				base := t.TempDir()
				s := newStore(t, filepath.Join(base, "store"))
				save(t, s, "inside.txt", "inside")
				save(t, s, "sub/inside.txt", "inside")
				if err := os.Symlink(base, filepath.Join(base, "store", "link")); err != nil {
					t.Fatal(err)
				}
				if err := os.Mkdir(filepath.Join(base, "dir"), 0o700); err != nil {
					t.Fatal(err)
				}
				for _, name := range []string{"secret.txt", "dir/secret.txt"} {
					if err := os.WriteFile(filepath.Join(base, name), []byte("secret"), 0o600); err != nil {
						t.Fatal(err)
					}
				}
				before := fileTree(t, base)

				if prefix == "absolute" {
					prefix = filepath.ToSlash(base)
				}
				if err := operation(s, prefix+"/secret.txt", prefix+"/dir"); err == nil {
					t.Error("no error")
				}
				wantTree(t, base, before)
			})
		}
	}
}

// A symlink as the last part of the path: only the link itself is changed.
func TestSymlinkTargetIsNotChanged(t *testing.T) {
	t.Parallel()
	operations := map[string]func(s *Store) error{
		"Save":      func(s *Store) error { return s.Save("link", strings.NewReader("new")) },
		"Move to":   func(s *Store) error { return s.Move("inside.txt", "link") },
		"Remove":    func(s *Store) error { return s.Remove("link") },
		"RemoveDir": func(s *Store) error { return s.RemoveDir("link") },
	}
	for name, operation := range operations {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			outside := filepath.Join(t.TempDir(), "secret.txt")
			if err := os.WriteFile(outside, []byte("secret"), 0o600); err != nil {
				t.Fatal(err)
			}
			dir := t.TempDir()
			s := newStore(t, dir)
			save(t, s, "inside.txt", "inside")
			if err := os.Symlink(outside, filepath.Join(dir, "link")); err != nil {
				t.Fatal(err)
			}

			if _, err := s.Open("link"); err == nil {
				t.Error("Open follows the link")
			}
			if err := operation(s); err != nil {
				t.Error(err)
			}
			if b, err := os.ReadFile(outside); err != nil || string(b) != "secret" {
				t.Errorf("outside file = %q (err %v), want no change", b, err)
			}
		})
	}
}

func TestPathWithNULByte(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	s := newStore(t, dir)
	save(t, s, "file.txt", "x")
	if _, err := s.Open("file.txt\x00.jpg"); err == nil {
		t.Error("Open: no error")
	}
	if err := s.Save("file.txt\x00.jpg", strings.NewReader("y")); err == nil {
		t.Error("Save: no error")
	}
	wantTree(t, dir, map[string]string{"file.txt": "x"})
}

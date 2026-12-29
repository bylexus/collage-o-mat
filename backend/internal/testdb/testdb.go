// Package testdb opens SQLite databases for tests.
package testdb

import (
	"path/filepath"
	"testing"

	"gorm.io/gorm"

	"collageomat/internal/db"
)

// Open opens a new, empty database file in a temporary directory with the
// production db.Open (pragmas and migration of models) and closes it at the
// end of the test. Give the models in the order of their foreign keys, like
// models() in package app.
func Open(t testing.TB, models ...any) *gorm.DB {
	t.Helper()
	gdb, err := db.Open(filepath.Join(t.TempDir(), "test.db"), models...)
	if err != nil {
		t.Fatalf("open test database: %v", err)
	}
	t.Cleanup(func() { db.Close(gdb) })
	return gdb
}

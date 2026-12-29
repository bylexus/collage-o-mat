package db_test

import (
	"database/sql"
	"path/filepath"
	"testing"

	"collageomat/internal/db"
	"collageomat/internal/testdb"
)

type parent struct {
	ID   uint `gorm:"primaryKey"`
	Name string
}

type child struct {
	ID       uint   `gorm:"primaryKey"`
	ParentID uint   `gorm:"not null"`
	Parent   parent `gorm:"constraint:OnDelete:CASCADE"`
}

// foreign_keys is a setting of one connection, so a pool with only one
// correct connection would lose the cascades at random.
func TestOpenEnforcesForeignKeysOnEachConnection(t *testing.T) {
	t.Parallel()
	gdb := testdb.Open(t, &parent{}, &child{})
	pool, err := gdb.DB()
	if err != nil {
		t.Fatal(err)
	}

	// The connections stay open, so that the pool must make new ones.
	conns := make([]*sql.Conn, 4)
	for i := range conns {
		if conns[i], err = pool.Conn(t.Context()); err != nil {
			t.Fatal(err)
		}
		defer conns[i].Close()
	}
	for i, conn := range conns {
		if _, err := conn.ExecContext(t.Context(), "INSERT INTO children (parent_id) VALUES (999)"); err == nil {
			t.Errorf("connection %d accepts a child without a parent", i)
		}
	}
}

func TestOpenKeepsExistingData(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "app.db")

	first, err := db.Open(path, &parent{})
	if err != nil {
		t.Fatal(err)
	}
	if err := first.Create(&parent{Name: "kept"}).Error; err != nil {
		t.Fatal(err)
	}
	db.Close(first)

	// A second start with a new model migrates the same file.
	second, err := db.Open(path, &parent{}, &child{})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close(second)
	var p parent
	if err := second.Take(&p).Error; err != nil {
		t.Fatal(err)
	}
	if p.Name != "kept" {
		t.Errorf("name = %q, want %q", p.Name, "kept")
	}
	if err := second.Create(&child{ParentID: p.ID}).Error; err != nil {
		t.Errorf("new model is not usable: %v", err)
	}
}

func TestOpenRejectsUnusableDatabase(t *testing.T) {
	t.Parallel()
	tests := map[string]string{
		"in memory (no WAL mode)": ":memory:",
		"missing directory":       filepath.Join(t.TempDir(), "missing", "app.db"),
	}
	for name, path := range tests {
		t.Run(name, func(t *testing.T) {
			gdb, err := db.Open(path)
			if err == nil {
				db.Close(gdb)
				t.Error("Open succeeded, want an error")
			}
		})
	}
}

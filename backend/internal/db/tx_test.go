package db_test

import (
	"context"
	"errors"
	"slices"
	"testing"

	"gorm.io/gorm"

	"collageomat/internal/db"
	"collageomat/internal/testdb"
)

var errTest = errors.New("test error")

// insert writes a parent row like a store does: with the connection of ctx.
func insert(t *testing.T, ctx context.Context, gdb *gorm.DB, name string) {
	t.Helper()
	if err := db.Conn(ctx, gdb).Create(&parent{Name: name}).Error; err != nil {
		t.Fatalf("insert %q: %v", name, err)
	}
}

// names returns the names of all committed rows; it does not join a
// transaction.
func names(t *testing.T, gdb *gorm.DB) []string {
	t.Helper()
	var got []string
	if err := gdb.Model(&parent{}).Order("id").Pluck("name", &got).Error; err != nil {
		t.Fatal(err)
	}
	return got
}

func wantNames(t *testing.T, gdb *gorm.DB, want ...string) {
	t.Helper()
	if got := names(t, gdb); !slices.Equal(got, want) {
		t.Errorf("rows = %q, want %q", got, want)
	}
}

func TestInTxCommits(t *testing.T) {
	t.Parallel()
	gdb := testdb.Open(t, &parent{})

	err := db.NewTransactor(gdb).InTx(t.Context(), func(ctx context.Context) error {
		insert(t, ctx, gdb, "a")
		insert(t, ctx, gdb, "b")
		// Not visible outside: the inserts really joined the transaction.
		wantNames(t, gdb)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	wantNames(t, gdb, "a", "b")
}

func TestInTxRollsBackOnError(t *testing.T) {
	t.Parallel()
	gdb := testdb.Open(t, &parent{})

	err := db.NewTransactor(gdb).InTx(t.Context(), func(ctx context.Context) error {
		insert(t, ctx, gdb, "a")
		return errTest
	})
	if !errors.Is(err, errTest) {
		t.Errorf("err = %v, want the error of the function", err)
	}
	wantNames(t, gdb)
}

func TestInTxRollsBackOnPanic(t *testing.T) {
	t.Parallel()
	gdb := testdb.Open(t, &parent{})

	func() {
		defer func() {
			if recover() == nil {
				t.Error("the panic did not reach the caller")
			}
		}()
		_ = db.NewTransactor(gdb).InTx(t.Context(), func(ctx context.Context) error {
			insert(t, ctx, gdb, "a")
			panic("test panic")
		})
	}()
	wantNames(t, gdb)
	// The write lock is free again.
	insert(t, t.Context(), gdb, "b")
}

func TestInTxNested(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		innerErr, outerErr error
		want               []string
	}{
		"both succeed":                   {want: []string{"outer", "inner", "after"}},
		"inner error undoes only itself": {innerErr: errTest, want: []string{"outer", "after"}},
		"outer error undoes everything":  {outerErr: errTest, want: nil},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			gdb := testdb.Open(t, &parent{})
			tx := db.NewTransactor(gdb)

			err := tx.InTx(t.Context(), func(ctx context.Context) error {
				insert(t, ctx, gdb, "outer")
				err := tx.InTx(ctx, func(ctx context.Context) error {
					insert(t, ctx, gdb, "inner")
					return tt.innerErr
				})
				if !errors.Is(err, tt.innerErr) {
					t.Errorf("inner err = %v, want %v", err, tt.innerErr)
				}
				insert(t, ctx, gdb, "after")
				return tt.outerErr
			})
			if !errors.Is(err, tt.outerErr) {
				t.Errorf("outer err = %v, want %v", err, tt.outerErr)
			}
			wantNames(t, gdb, tt.want...)
		})
	}
}

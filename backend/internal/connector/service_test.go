package connector_test

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"gorm.io/gorm"

	"collageomat/internal/apperr"
	"collageomat/internal/auth"
	"collageomat/internal/connector"
	"collageomat/internal/connector/immich"
	"collageomat/internal/connector/synology"
	"collageomat/internal/httpapi"
	"collageomat/internal/secretbox"
	"collageomat/internal/testdb"
)

// These tests use the real Immich kind, which imports connector. So they are
// in the package connector_test.

const apiKey = "very-secret-key"

type fixture struct {
	svc       *connector.Service
	gdb       *gorm.DB
	alex, sam uint
}

func newService(t *testing.T, gdb *gorm.DB, secret string) *connector.Service {
	t.Helper()
	box, err := secretbox.New(secret)
	if err != nil {
		t.Fatal(err)
	}
	kinds, err := connector.NewRegistry(immich.NewKind(), synology.NewKind())
	if err != nil {
		t.Fatal(err)
	}
	return connector.NewService(connector.NewGormStore(gdb), box, kinds)
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	gdb := testdb.Open(t, &auth.User{}, &connector.Connector{})
	f := &fixture{gdb: gdb, svc: newService(t, gdb, "app secret")}
	for name, id := range map[string]*uint{"alex": &f.alex, "sam": &f.sam} {
		u := auth.User{Username: name, PasswordHash: "x", IsActive: true}
		if err := gdb.Create(&u).Error; err != nil {
			t.Fatal(err)
		}
		*id = u.ID
	}
	return f
}

func config(url, key string) json.RawMessage {
	b, _ := json.Marshal(immich.Config{URL: url, APIKey: key})
	return b
}

// add creates an Immich connector of alex with apiKey.
func (f *fixture) add(t *testing.T) uint {
	t.Helper()
	sum, err := f.svc.Create(t.Context(), f.alex, connector.CreateInput{
		Type: immich.Type, Name: "Home", Config: config("https://immich.example.com", apiKey),
	})
	if err != nil {
		t.Fatal(err)
	}
	return sum.ID
}

func (f *fixture) storedConfig(t *testing.T, id uint) string {
	t.Helper()
	_, stored, err := f.svc.LoadConfig(t.Context(), f.alex, id)
	if err != nil {
		t.Fatal(err)
	}
	return string(stored)
}

func (f *fixture) rows(t *testing.T) []connector.Connector {
	t.Helper()
	var rows []connector.Connector
	if err := f.gdb.Order("id").Find(&rows).Error; err != nil {
		t.Fatal(err)
	}
	return rows
}

// wantAPIError checks the HTTP status and the error key that the client gets.
func wantAPIError(t *testing.T, err error, status int, key string) {
	t.Helper()
	if err == nil {
		t.Errorf("no error, want %d %s", status, key)
		return
	}
	rec := httptest.NewRecorder()
	httpapi.WriteServiceError(rec, err)
	if rec.Code != status || !strings.Contains(rec.Body.String(), `"errorKey":"`+key+`"`) {
		t.Errorf("response = %d %s, want %d %q", rec.Code, rec.Body, status, key)
	}
}

func TestConfigIsEncryptedInDatabase(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.add(t)
	f.add(t)
	rows := f.rows(t)
	for _, row := range rows {
		raw, err := base64.StdEncoding.DecodeString(row.Config)
		if err != nil {
			t.Fatal(err)
		}
		for _, content := range []string{row.Config, string(raw)} {
			if strings.Contains(content, apiKey) || strings.Contains(content, "example.com") {
				t.Errorf("the stored config is readable: %q", content)
			}
		}
	}
	if rows[0].Config == rows[1].Config {
		t.Error("equal configs have equal ciphertexts")
	}

	other := newService(t, f.gdb, "other secret")
	if _, _, err := other.LoadConfig(t.Context(), f.alex, rows[0].ID); err == nil {
		t.Error("the config is readable with another app secret")
	}
	if _, err := other.List(t.Context(), f.alex); err == nil {
		t.Error("List with another app secret: no error")
	}
}

func TestClientNeverGetsSecret(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	created, err := f.svc.Create(t.Context(), f.alex, connector.CreateInput{
		Type: immich.Type, Name: " Home ", Config: config("https://immich.example.com/", apiKey),
	})
	if err != nil {
		t.Fatal(err)
	}
	updated, err := f.svc.Update(t.Context(), f.alex, created.ID, connector.UpdateInput{
		Name: "Home", Config: config("https://immich.example.com", ""),
	})
	if err != nil {
		t.Fatal(err)
	}
	list, err := f.svc.List(t.Context(), f.alex)
	if err != nil || len(list) != 1 {
		t.Fatalf("list = %v, %v", list, err)
	}
	for _, sum := range []connector.Summary{created, updated, list[0]} {
		want := connector.Summary{ID: created.ID, Type: "immich", Name: "Home",
			Config: json.RawMessage(`{"url":"https://immich.example.com","apiKeySet":true}`)}
		if !reflect.DeepEqual(sum, want) {
			t.Errorf("summary = %+v %s, want %+v", sum, sum.Config, want)
		}
	}
}

func TestUpdateKeepsOrReplacesSecret(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.add(t)
	for _, tt := range []struct{ sent, want string }{{"", apiKey}, {"  ", apiKey}, {"new-key", "new-key"}} {
		_, err := f.svc.Update(t.Context(), f.alex, id, connector.UpdateInput{Name: "New", Config: config("http://nas", tt.sent)})
		if err != nil {
			t.Fatal(err)
		}
		if got := f.storedConfig(t, id); got != string(config("http://nas", tt.want)) {
			t.Errorf("key %q: stored config = %s, want the key %q", tt.sent, got, tt.want)
		}
	}
	if rows := f.rows(t); len(rows) != 1 || rows[0].Name != "New" {
		t.Errorf("rows = %+v, want one with the new name", rows)
	}
}

func TestInvalidInputIsNotStored(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.add(t)
	before := f.rows(t)
	valid := config("https://immich.example.com", apiKey)
	tests := map[string]struct {
		in      connector.CreateInput
		wantKey string
	}{
		"unknown type":    {connector.CreateInput{Type: "ftp", Name: "a", Config: valid}, "request.invalid"},
		"empty name":      {connector.CreateInput{Type: "immich", Name: " ", Config: valid}, "connector.nameRequired"},
		"101 characters":  {connector.CreateInput{Type: "immich", Name: strings.Repeat("ü", 101), Config: valid}, "connector.nameTooLong"},
		"no config":       {connector.CreateInput{Type: "immich", Name: "a"}, "request.invalid"},
		"null config":     {connector.CreateInput{Type: "immich", Name: "a", Config: json.RawMessage(" null ")}, "request.invalid"},
		"unknown field":   {connector.CreateInput{Type: "immich", Name: "a", Config: json.RawMessage(`{"admin":true}`)}, "request.invalid"},
		"config is list":  {connector.CreateInput{Type: "immich", Name: "a", Config: json.RawMessage(`[]`)}, "request.invalid"},
		"no key at first": {connector.CreateInput{Type: "immich", Name: "a", Config: config("https://a", "")}, "immich.apiKeyRequired"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			_, err := f.svc.Create(t.Context(), f.alex, tt.in)
			wantAPIError(t, err, http.StatusBadRequest, tt.wantKey)
		})
	}
	_, err := f.svc.Update(t.Context(), f.alex, id, connector.UpdateInput{Name: "a", Config: config("ftp://a", "")})
	wantAPIError(t, err, http.StatusBadRequest, "immich.urlInvalid")
	_, err = f.svc.Update(t.Context(), f.alex, id, connector.UpdateInput{Name: "", Config: valid})
	wantAPIError(t, err, http.StatusBadRequest, "connector.nameRequired")
	if after := f.rows(t); !reflect.DeepEqual(after, before) {
		t.Errorf("rows = %+v, want no change", after)
	}

	longest := connector.CreateInput{Type: "immich", Name: strings.Repeat("ü", 100), Config: valid}
	if _, err := f.svc.Create(t.Context(), f.alex, longest); err != nil {
		t.Errorf("name of 100 characters: %v", err)
	}
}

func TestConnectorBelongsToUser(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.add(t)
	before := f.rows(t)
	if list, err := f.svc.List(t.Context(), f.sam); err != nil || list == nil || len(list) != 0 {
		t.Errorf("list of sam = %v, %v, want an empty list", list, err)
	}
	for name, caller := range map[string]struct{ userID, id uint }{
		"other user": {f.sam, id}, "no user": {0, id}, "unknown id": {f.alex, id + 1}, "id 0": {f.alex, 0},
	} {
		_, _, loadErr := f.svc.LoadConfig(t.Context(), caller.userID, caller.id)
		_, testErr := f.svc.Test(t.Context(), caller.userID, caller.id)
		_, updateErr := f.svc.Update(t.Context(), caller.userID, caller.id,
			connector.UpdateInput{Name: "x", Config: config("https://evil.example", "")})
		for op, err := range map[string]error{
			"LoadConfig": loadErr, "Test": testErr, "Update": updateErr,
			"Delete": f.svc.Delete(t.Context(), caller.userID, caller.id),
		} {
			if !errors.Is(err, apperr.ErrNotFound) {
				t.Errorf("%s: %s: err = %v, want not found", name, op, err)
			}
		}
	}
	if after := f.rows(t); !reflect.DeepEqual(after, before) {
		t.Errorf("rows = %+v, want no change", after)
	}

	if err := f.svc.Delete(t.Context(), f.alex, id); err != nil || len(f.rows(t)) != 0 {
		t.Errorf("delete by the owner: %v, rows %v", err, f.rows(t))
	}
}

func TestLoadTypedChecksType(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	id := f.add(t)
	_, err := connector.LoadTyped(t.Context(), f.svc, f.alex, id, synology.Type, "a Synology")
	wantAPIError(t, err, http.StatusBadRequest, "request.invalid")
	if _, err := connector.LoadTyped(t.Context(), f.svc, f.alex, id, immich.Type, "an Immich"); err != nil {
		t.Error(err)
	}
}

func TestRegistryRejectsSameTypeTwice(t *testing.T) {
	t.Parallel()
	if _, err := connector.NewRegistry(immich.NewKind(), immich.NewKind()); err == nil {
		t.Error("no error")
	}
}

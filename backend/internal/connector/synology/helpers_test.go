package synology

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"

	"collageomat/internal/apperr"
	"collageomat/internal/connector"
	"collageomat/internal/httpapi"
)

const (
	alex, sam   = uint(1), uint(2)
	connectorID = uint(7)
	account     = "photos"
	password    = "very secret password"
	passphrase  = "share-token"
)

// fakeLoader has one Synology connector of alex.
type fakeLoader struct{ config json.RawMessage }

func (l *fakeLoader) LoadConfig(_ context.Context, userID, id uint) (connector.Connector, json.RawMessage, error) {
	if userID != alex || id != connectorID {
		return connector.Connector{}, nil, apperr.ErrNotFound
	}
	return connector.Connector{Type: Type}, l.config, nil
}

func configFor(url, password string) json.RawMessage {
	b, _ := json.Marshal(Config{URL: url, Account: account, Password: password})
	return b
}

// fakeNAS answers the login and the calls of answers ("API method"). A session
// is valid until expire.
type fakeNAS struct {
	*httptest.Server
	loader  *fakeLoader
	svc     *Service
	answers map[string]func(w http.ResponseWriter, params url.Values)

	mu     sync.Mutex
	logins int
	valid  string       // the valid session id
	calls  []url.Values // without the logins
}

func newNAS(t *testing.T) *fakeNAS {
	t.Helper()
	nas := &fakeNAS{answers: make(map[string]func(http.ResponseWriter, url.Values))}
	nas.Server = httptest.NewServer(http.HandlerFunc(nas.serve))
	t.Cleanup(nas.Close)
	nas.loader = &fakeLoader{configFor(nas.URL, password)}
	nas.svc = NewService(nas.loader, NewKind())
	return nas
}

func (n *fakeNAS) serve(w http.ResponseWriter, r *http.Request) {
	_ = r.ParseForm()
	params := r.Form
	n.mu.Lock()
	if params.Get("method") == "login" {
		defer n.mu.Unlock()
		n.logins++
		if r.URL.RawQuery != "" || params.Get("account") != account || params.Get("passwd") != password {
			fail(w, codeLoginWrongPassword)
			return
		}
		n.valid = fmt.Sprint("secret-sid-", n.logins)
		succeed(w, `{"sid":"`+n.valid+`"}`)
		return
	}
	n.calls = append(n.calls, params)
	ok := params.Get("_sid") == n.valid
	n.mu.Unlock()
	answer := n.answers[params.Get("api")+" "+params.Get("method")]
	switch {
	case r.URL.Path != "/webapi/entry.cgi":
		w.WriteHeader(http.StatusNotFound)
	case !ok:
		fail(w, codeInvalidSession)
	case answer == nil:
		fail(w, codeAPINotExist)
	default:
		answer(w, params)
	}
}

// expire makes the session id invalid.
func (n *fakeNAS) expire() {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.valid = "expired"
}

func (n *fakeNAS) loginCount() int {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.logins
}

// lastCall returns the parameters of the last call.
func (n *fakeNAS) lastCall(t *testing.T) url.Values {
	t.Helper()
	n.mu.Lock()
	defer n.mu.Unlock()
	if len(n.calls) == 0 {
		t.Fatal("no call")
	}
	return n.calls[len(n.calls)-1]
}

// wantParams checks some parameters of the last call; "" means not sent.
func (n *fakeNAS) wantParams(t *testing.T, want map[string]string) {
	t.Helper()
	call := n.lastCall(t)
	for name, value := range want {
		if call.Get(name) != value {
			t.Errorf("parameter %s = %q, want %q", name, call.Get(name), value)
		}
	}
}

func (n *fakeNAS) source(t *testing.T) imageSource {
	t.Helper()
	src, err := n.svc.Source(t.Context(), alex, connectorID)
	if err != nil {
		t.Fatal(err)
	}
	return src.(imageSource)
}

func succeed(w http.ResponseWriter, data string) {
	w.Header().Set("Content-Type", "application/json")
	_, _ = io.WriteString(w, `{"success":true,"data":`+data+`}`)
}

func fail(w http.ResponseWriter, code int) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = fmt.Fprintf(w, `{"success":false,"error":{"code":%d}}`, code)
}

func data(json string) func(http.ResponseWriter, url.Values) {
	return func(w http.ResponseWriter, _ url.Values) { succeed(w, json) }
}

func failure(code int) func(http.ResponseWriter, url.Values) {
	return func(w http.ResponseWriter, _ url.Values) { fail(w, code) }
}

func file(contentType, content string) func(http.ResponseWriter, url.Values) {
	return func(w http.ResponseWriter, _ url.Values) {
		w.Header().Set("Content-Type", contentType)
		_, _ = io.WriteString(w, content)
	}
}

// wantAPIError checks the HTTP status and the error key that the client gets,
// and that the error has no secrets.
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
	wantNoSecrets(t, err.Error()+rec.Body.String())
}

func wantNoSecrets(t *testing.T, text string) {
	t.Helper()
	secrets := []string{password, url.QueryEscape(password), "secret-sid", passphrase}
	if slices.ContainsFunc(secrets, func(s string) bool { return strings.Contains(text, s) }) {
		t.Errorf("a secret is visible: %s", text)
	}
}

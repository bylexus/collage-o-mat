package googlephotos

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestBuildConfig(t *testing.T) {
	t.Parallel()
	kind := NewKind()
	build := func(clientID, secret, uri string, stored json.RawMessage) (json.RawMessage, error) {
		input, _ := json.Marshal(Config{ClientID: clientID, ClientSecret: secret, RedirectURI: uri})
		return kind.BuildConfig(input, stored)
	}
	for _, uri := range []string{redirectURI, "http://localhost:4200" + CallbackPath, "http://127.0.0.1" + CallbackPath} {
		got, err := build(" client ", secret, " "+uri+" ", nil)
		want, _ := json.Marshal(Config{ClientID: "client", ClientSecret: secret, RedirectURI: uri})
		if err != nil || string(got) != string(want) {
			t.Errorf("%s: config = %s, %v, want %s", uri, got, err, want)
		}
	}
	for uri, wantKey := range map[string]string{
		"":                                        "googlePhotos.redirectUriRequired",
		CallbackPath:                              "googlePhotos.redirectUriNotAbsolute",
		"https:" + CallbackPath:                   "googlePhotos.redirectUriNotAbsolute",
		"http://example.com" + CallbackPath:       "googlePhotos.redirectUriScheme",
		"http://localhost.evil" + CallbackPath:    "googlePhotos.redirectUriScheme",
		"javascript://localhost" + CallbackPath:   "googlePhotos.redirectUriScheme",
		"https://a@example.com" + CallbackPath:    "googlePhotos.redirectUriExtraParts",
		redirectURI + "?x=1":                      "googlePhotos.redirectUriExtraParts",
		redirectURI + "#":                         "googlePhotos.redirectUriExtraParts",
		redirectURI + "/":                         "googlePhotos.redirectUriPath",
		"https://example.com/x/.." + CallbackPath: "googlePhotos.redirectUriPath",
		"https://example.com/":                    "googlePhotos.redirectUriPath",
	} {
		_, err := build("client", secret, uri, nil)
		wantAPIError(t, err, http.StatusBadRequest, wantKey)
	}
	_, err := build(" ", secret, redirectURI, nil)
	wantAPIError(t, err, http.StatusBadRequest, "googlePhotos.clientIdRequired")
	_, err = build("client", " ", redirectURI, nil)
	wantAPIError(t, err, http.StatusBadRequest, "googlePhotos.clientSecretRequired")

	for sent, want := range map[string]string{"": secret, "new": "new"} {
		if got, err := build("client", sent, redirectURI, configFor(secret)); err != nil || string(got) != string(configFor(want)) {
			t.Errorf("secret %q: config = %s, %v, want the secret %q", sent, got, err, want)
		}
	}
	public, err := kind.PublicConfig(configFor(secret))
	if want := `{"clientId":"client","clientSecretSet":true,"redirectUri":"` + redirectURI + `"}`; err != nil || string(public) != want {
		t.Errorf("public config = %s, %v, want %s", public, err, want)
	}
}

// Google checks the client before the dummy code of the test.
func TestConnectionTest(t *testing.T) {
	t.Parallel()
	for name, tt := range map[string]struct {
		answer  http.HandlerFunc
		wantKey string // empty = OK
	}{
		"code unknown":       {failure(400, `{"error":"invalid_grant"}`), ""},
		"wrong client":       {failure(401, `{"error":"invalid_client"}`), "googlePhotos.testClientInvalid"},
		"wrong redirect URI": {failure(400, `{"error":"redirect_uri_mismatch"}`), "googlePhotos.testRedirectUriNotRegistered"},
		"other error":        {failure(400, `{"error":"x"}`), "googlePhotos.testAnswer"},
		"Google is down":     {failure(503, ""), "googlePhotos.testHttpStatus"},
	} {
		g := newGoogle(t)
		g.setRoute("POST oauth2.googleapis.com/token", tt.answer)
		kind := NewKind()
		kind.http.Transport = g
		res, err := kind.Test(t.Context(), configFor(secret))
		if err != nil || res.OK != (tt.wantKey == "") || res.ErrorKey != tt.wantKey || strings.Contains(res.Error, secret) {
			t.Errorf("%s: result = %+v, %v, want key %q", name, res, err, tt.wantKey)
		}
	}
}

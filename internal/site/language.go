package site

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

const (
	langEnglish = "en"
	langGerman  = "de"

	// langParameter is the query parameter of the language links, and the
	// name of the cookie that keeps the choice.
	langParameter  = "lang"
	cookieLifetime = 365 * 24 * 60 * 60 // seconds
)

// home serves "/": the English page, or a redirect to the German page.
//   - "?lang=en|de" stores the choice in a cookie and redirects to the page.
//   - Else the cookie decides, else the Accept-Language header.
func (s *handler) home(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	lang := query.Get(langParameter)
	chosen := supported(lang)
	if chosen {
		http.SetCookie(w, &http.Cookie{
			Name:     langParameter,
			Value:    lang,
			Path:     "/",
			MaxAge:   cookieLifetime,
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
			Secure:   isHTTPS(r),
		})
	} else {
		lang = preferredLanguage(r)
		if lang == langEnglish {
			s.page(w, r, langEnglish)
			return
		}
	}
	// The other parameters are kept. The target is one of two fixed local
	// paths.
	query.Del(langParameter)
	target := "/"
	if lang == langGerman {
		target = "/de/"
	}
	w.Header().Set("Cache-Control", "no-store")
	redirect(w, r, target, query.Encode(), http.StatusFound)
}

func redirect(w http.ResponseWriter, r *http.Request, target string, query string, status int) {
	if query != "" {
		target += "?" + query
	}
	http.Redirect(w, r, target, status)
}

func supported(lang string) bool {
	return lang == langEnglish || lang == langGerman
}

func isHTTPS(r *http.Request) bool {
	return r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
}

// preferredLanguage returns the language of the cookie, else of the
// Accept-Language header.
func preferredLanguage(r *http.Request) string {
	if c, err := r.Cookie(langParameter); err == nil && supported(c.Value) {
		return c.Value
	}
	return acceptedLanguage(strings.Join(r.Header.Values("Accept-Language"), ","))
}

// acceptedLanguage returns German or English: the one with the higher q value
// in the Accept-Language header (subtags such as de-CH count), the first one
// for equal values. Without one of them it returns English. Malformed entries
// and entries with q=0 are ignored.
func acceptedLanguage(header string) string {
	best, bestQ := langEnglish, 0.0
	for entry := range strings.SplitSeq(header, ",") {
		tag, params, _ := strings.Cut(entry, ";")
		primary, _, _ := strings.Cut(strings.ToLower(strings.TrimSpace(tag)), "-")
		if !supported(primary) {
			continue
		}
		q := 1.0
		if params = strings.TrimSpace(params); params != "" {
			values, err := url.ParseQuery(params)
			if err != nil {
				continue
			}
			value := values.Get("q")
			if value == "" {
				value = values.Get("Q")
			}
			if q, err = strconv.ParseFloat(strings.TrimSpace(value), 64); err != nil || !(q >= 0 && q <= 1) {
				continue
			}
		}
		if q > bestQ {
			best, bestQ = primary, q
		}
	}
	return best
}

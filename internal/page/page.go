// Package page renders the HTML pages of the site.
package page

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"io/fs"
	"path"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"collageomat-site/web"
)

// Public addresses.
const (
	BaseURL = "https://collageomat.alexi.ch"
	AppURL  = "https://app.collageomat.alexi.ch"
)

const (
	repositoryURL = "https://github.com/bylexus/collage-o-mat"
	releasesURL   = repositoryURL + "/releases"

	// copyrightStartYear is the first year of the copyright range.
	copyrightStartYear = 2026
)

// Field limits of the contact form (the same as in package contact).
const (
	maxName    = 100
	maxEmail   = 254
	maxMessage = 5000
)

// language describes one language version of the page.
type language struct {
	Code   string // for "lang" and "hreflang"
	Locale string // for Open Graph
	Path   string // path of the page
}

var languages = map[string]language{
	"en": {Code: "en", Locale: "en_US", Path: "/"},
	"de": {Code: "de", Locale: "de_CH", Path: "/de/"},
}

// URL returns the canonical address of the page.
func (l language) URL() string { return BaseURL + l.Path }

// example is one collage of the gallery. The files are
// img/<Name>-<width>.avif and .webp, the texts are examples.<Key>.*.
type example struct {
	Name   string
	Key    string
	Width  int
	Height int
	Size   string // tile size: "large", "wide" or "" (see .tile in site.css)
}

// The order fits the rows of the gallery on all screen sizes.
var examples = []example{
	{Name: "center-photo", Key: "center", Width: 1600, Height: 1131, Size: "large"},
	{Name: "grid", Key: "grid", Width: 1600, Height: 1131},
	{Name: "masonry", Key: "masonry", Width: 1600, Height: 1131},
	{Name: "borders", Key: "borders", Width: 1600, Height: 1600},
	{Name: "colour-tone", Key: "tone", Width: 1600, Height: 1600},
	{Name: "text", Key: "text", Width: 1600, Height: 1131, Size: "wide"},
	{Name: "photo-heap", Key: "heap", Width: 1600, Height: 1131},
	{Name: "blocks", Key: "blocks", Width: 1600, Height: 1131},
	{Name: "shapes", Key: "shapes", Width: 1600, Height: 1131, Size: "wide"},
}

// features are the keys of the feature list: texts features.<key>.*, icon
// "icon-<key>" in icons.html.
var features = []string{"import", "arrange", "borders", "adjust", "text", "snap", "touch", "export", "selfHosted"}

// view is the data of the templates.
type view struct {
	Lang          language
	Other         language // the other language, for the language link
	English       language
	German        language
	BaseURL       string
	AppURL        string
	RepositoryURL string
	ReleasesURL   string
	Examples      []example
	Features      []string
	MaxName       int
	MaxEmail      int
	MaxMessage    int
	Years         string
}

// Render returns the landing page in the language lang ("en" or "de").
func Render(lang string) ([]byte, error) { return render(lang, "page.html") }

// NotFound returns the 404 page in the language lang ("en" or "de").
func NotFound(lang string) ([]byte, error) { return render(lang, "404.html") }

// AssetHash returns the content hash of a file below web/static (for example
// "css/site.css"), or "" if the file does not exist.
func AssetHash(name string) string { return assetHashes()[name] }

var assetHashes = sync.OnceValue(func() map[string]string {
	hashes := map[string]string{}
	err := fs.WalkDir(web.Files, "static", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		body, err := web.Files.ReadFile(name)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(body)
		hashes[strings.TrimPrefix(name, "static/")] = hex.EncodeToString(sum[:6])
		return nil
	})
	if err != nil { // not possible with embedded files
		panic(err)
	}
	return hashes
})

// render executes the template file with the texts of the language. An
// unknown text key or an unknown asset in the template is an error.
func render(lang, file string) ([]byte, error) {
	l, ok := languages[lang]
	if !ok {
		return nil, fmt.Errorf("unknown language %q", lang)
	}
	allTexts, err := loadTexts()
	if err != nil {
		return nil, err
	}
	texts := allTexts[lang]
	text := func(parts ...string) (string, error) {
		key := strings.Join(parts, "")
		value, ok := texts[key]
		if !ok {
			return "", fmt.Errorf("unknown text key %q", key)
		}
		return value, nil
	}
	tmpl, err := template.New(file).Funcs(template.FuncMap{
		"t": text,
		// The text with its placeholder {max}.
		"tmax": func(key string, limit int) (string, error) {
			value, err := text(key)
			return strings.ReplaceAll(value, "{max}", strconv.Itoa(limit)), err
		},
		"asset":      assetURL,
		"srcset":     srcset,
		"errorTexts": func() map[string]string { return withPrefix(texts, "error.") },
		"jsonLD":     func() (map[string]any, error) { return structuredData(l, text) },
	}).ParseFS(web.Files, "templates/base.html", "templates/icons.html", "templates/"+file)
	if err != nil {
		return nil, err
	}
	other := languages["de"]
	if lang == "de" {
		other = languages["en"]
	}
	var out bytes.Buffer
	err = tmpl.Execute(&out, view{
		Lang:          l,
		Other:         other,
		English:       languages["en"],
		German:        languages["de"],
		BaseURL:       BaseURL,
		AppURL:        AppURL,
		RepositoryURL: repositoryURL,
		ReleasesURL:   releasesURL,
		Examples:      examples,
		Features:      features,
		MaxName:       maxName,
		MaxEmail:      maxEmail,
		MaxMessage:    maxMessage,
		Years:         copyrightYears(time.Now().Year()),
	})
	if err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// loadTexts reads texts/<language>.json of all languages and checks that they
// have the same keys and no empty texts.
var loadTexts = sync.OnceValues(func() (map[string]map[string]string, error) {
	all := map[string]map[string]string{}
	keys := map[string]bool{}
	for lang := range languages {
		name := "texts/" + lang + ".json"
		body, err := web.Files.ReadFile(name)
		if err != nil {
			return nil, err
		}
		texts := map[string]string{}
		if err := json.Unmarshal(body, &texts); err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
		all[lang] = texts
		for key := range texts {
			keys[key] = true
		}
	}
	var problems []error
	for lang, texts := range all {
		for key := range keys {
			if strings.TrimSpace(texts[key]) == "" {
				problems = append(problems, fmt.Errorf("texts/%s.json: text %q is missing or empty", lang, key))
			}
		}
	}
	sort.Slice(problems, func(i, j int) bool { return problems[i].Error() < problems[j].Error() })
	return all, errors.Join(problems...)
})

// withPrefix returns the texts whose key starts with prefix, without it.
func withPrefix(texts map[string]string, prefix string) map[string]string {
	out := map[string]string{}
	for key, value := range texts {
		if name, ok := strings.CutPrefix(key, prefix); ok {
			out[name] = value
		}
	}
	return out
}

// assetURL returns the URL of a file below web/static with its content hash.
func assetURL(parts ...string) (string, error) {
	name := strings.Join(parts, "")
	hash := AssetHash(name)
	if hash == "" {
		return "", fmt.Errorf("unknown asset %q", name)
	}
	return "/static/" + name + "?v=" + hash, nil
}

// srcset returns the srcset value for img/<name>-<width>.<format>.
func srcset(name, format string, widths ...int) (template.Srcset, error) {
	var candidates []string
	for _, width := range widths {
		w := strconv.Itoa(width)
		url, err := assetURL(path.Join("img", name+"-"+w+"."+format))
		if err != nil {
			return "", err
		}
		candidates = append(candidates, url+" "+w+"w")
	}
	return template.Srcset(strings.Join(candidates, ", ")), nil
}

// structuredData returns the JSON-LD description for search engines.
func structuredData(l language, text func(...string) (string, error)) (map[string]any, error) {
	description, err := text("meta.description")
	if err != nil {
		return nil, err
	}
	image, err := assetURL("img/og.jpg")
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"@context":            "https://schema.org",
		"@type":               "SoftwareApplication",
		"name":                "Collage-o-mat",
		"description":         description,
		"url":                 l.URL(),
		"image":               BaseURL + image,
		"inLanguage":          l.Code,
		"applicationCategory": "MultimediaApplication",
		"operatingSystem":     "Web, Docker, Linux, macOS, Windows",
		"downloadUrl":         releasesURL,
		"sameAs":              repositoryURL,
		"author":              map[string]any{"@type": "Person", "name": "Alexander Schenkel", "url": "https://alexi.ch"},
	}, nil
}

// copyrightYears returns "2026", or "2026–<current year>" in later years.
func copyrightYears(currentYear int) string {
	if currentYear > copyrightStartYear {
		return fmt.Sprintf("%d–%d", copyrightStartYear, currentYear)
	}
	return strconv.Itoa(copyrightStartYear)
}

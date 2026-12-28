package site

import (
	"fmt"
	"strings"

	"collageomat-site/internal/page"
)

// robotsTxt allows all pages; the API is not for search engines.
func robotsTxt() string {
	return "User-agent: *\nDisallow: /api/\n\nSitemap: " + page.BaseURL + "/sitemap.xml\n"
}

// sitemapXML lists the pages of both languages, each with its alternates.
func sitemapXML() string {
	english, german := page.BaseURL+"/", page.BaseURL+"/de/"
	var b strings.Builder
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	b.WriteString(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">` + "\n")
	for _, loc := range []string{english, german} {
		fmt.Fprintf(&b, "  <url>\n    <loc>%s</loc>\n", loc)
		for _, alt := range [][2]string{{"en", english}, {"de", german}, {"x-default", english}} {
			fmt.Fprintf(&b, "    <xhtml:link rel=\"alternate\" hreflang=\"%s\" href=\"%s\"/>\n", alt[0], alt[1])
		}
		b.WriteString("  </url>\n")
	}
	b.WriteString("</urlset>\n")
	return b.String()
}

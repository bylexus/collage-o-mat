// Package web holds the embedded templates, texts and static files.
package web

import "embed"

// Files contains the directories templates, texts and static.
//
//go:embed all:templates all:texts all:static
var Files embed.FS

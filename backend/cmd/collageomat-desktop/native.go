//go:build desktop

package main

import (
	"context"
	"errors"

	"github.com/wailsapp/wails/v3/pkg/application"

	"collageomat/internal/desktop"
)

// wailsNative implements desktop.Native with Wails. app.New needs it before
// the Wails app exists, so main creates it empty and calls attach after
// application.New and the window creation, before Run. The webview sends
// requests only after Run, so the fields do not change while requests use
// them.
type wailsNative struct {
	app    *application.App
	window *application.WebviewWindow
}

var _ desktop.Native = (*wailsNative)(nil)

// errNotReady means that attach was not called yet.
var errNotReady = errors.New("desktop: Wails app is not ready")

// attach sets the Wails app and the main window (parent of the dialogs).
func (n *wailsNative) attach(app *application.App, window *application.WebviewWindow) {
	n.app = app
	n.window = window
}

// SaveFile implements desktop.Native. It shows the Wails "Save as" dialog
// as a sheet of the main window, with suggestedName as the file name.
//
// PromptForSingleSelection runs the dialog on the main thread and blocks
// until the user closes it; it gives an empty path on cancel. It must not be
// called on the main thread (the request goroutine is not the main thread).
// It runs in its own goroutine, so SaveFile can return when ctx ends; the
// goroutine ends when the user closes the dialog.
func (n *wailsNative) SaveFile(ctx context.Context, suggestedName string) (string, bool, error) {
	if n.app == nil {
		return "", false, errNotReady
	}
	dialog := n.app.Dialog.SaveFile().SetFilename(suggestedName)
	if n.window != nil {
		dialog.AttachToWindow(n.window)
	}

	type result struct {
		path string
		err  error
	}
	done := make(chan result, 1)
	go func() {
		path, err := dialog.PromptForSingleSelection()
		done <- result{path: path, err: err}
	}()

	select {
	case res := <-done:
		if res.err != nil {
			return "", false, res.err
		}
		if res.path == "" {
			return "", false, nil
		}
		return res.path, true, nil
	case <-ctx.Done():
		return "", false, ctx.Err()
	}
}

// OpenURL implements desktop.Native: it opens url in the system browser.
func (n *wailsNative) OpenURL(url string) error {
	if n.app == nil {
		return errNotReady
	}
	return n.app.Browser.OpenURL(url)
}

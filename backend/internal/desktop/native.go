// Package desktop contains the API routes that exist only in the desktop
// app (auth.ModeDesktop): native features of the OS that the webview cannot
// do itself.
//
//   - POST /api/desktop/save-file?name=<file>: show the OS "Save as" dialog
//     and write the request body (PNG or JPEG image) to the chosen file.
//   - POST /api/desktop/open-url: open a URL in the system browser.
//
// The routes call the OS through the Native interface, which the desktop
// entry point (cmd/collageomat-desktop) implements with Wails.
//
// Security: the desktop handler is in-process (Wails asset server, no TCP
// listener), so only the app's own webview can send requests. These routes
// write files and start programs on the user's computer. Never register this
// module in server mode and never serve the desktop handler on a network
// port.
package desktop

import "context"

// Native gives access to the native features of the OS (implemented by the
// desktop entry point with Wails).
type Native interface {
	// SaveFile shows the "Save as" dialog with suggestedName as the file
	// name and returns the path that the user chose. ok is false if the user
	// cancelled the dialog. It returns ctx.Err() if ctx ends before the
	// user closes the dialog.
	SaveFile(ctx context.Context, suggestedName string) (path string, ok bool, err error)
	// OpenURL opens url in the system browser.
	OpenURL(url string) error
}

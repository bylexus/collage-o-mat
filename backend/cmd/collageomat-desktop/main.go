//go:build desktop

// Command collageomat-desktop is the Collage-o-mat desktop app: a Wails v3
// window with the OS webview. The Wails asset server passes the webview
// requests in-process to the app handler (API + embedded SPA); there is no
// network listener.
package main

import (
	"fmt"
	"log/slog"
	"os"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"

	"collageomat/internal/app"
	"collageomat/internal/auth"
	"collageomat/internal/config"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func run() error {
	dataDir, err := dataDir()
	if err != nil {
		return err
	}
	secret, err := loadOrCreateSecret(dataDir)
	if err != nil {
		return err
	}
	devFrontend, err := devFrontendURL()
	if err != nil {
		return err
	}

	cfg := config.Config{
		DataDir:    dataDir,
		Secret:     secret,
		CookieName: config.DefaultCookieName,
		// The desktop mode has no login and no cookie (auth.RequireLocalUser);
		// the auth handler only needs valid cookie options.
		CookieSecure:  false,
		ImportChunkMB: config.DefaultImportChunkMB,
	}
	// The Wails app does not exist yet: native gets it later (attach).
	native := &wailsNative{}
	a, err := app.New(app.Config{Mode: auth.ModeDesktop, Config: cfg, Native: native})
	if err != nil {
		return err
	}
	// On macOS the process can exit inside the Cocoa run loop, so Run may
	// not return: close in OnShutdown, and also after Run for the other
	// platforms. sync.OnceValue makes sure Close runs only once.
	closeApp := sync.OnceValue(a.Close)
	defer closeApp()

	handler := a.Handler()
	if devFrontend != nil {
		slog.Info("desktop app: frontend from dev server", "url", devFrontend.String())
		handler = withDevFrontend(handler, devFrontend)
	} else {
		slog.Info("desktop app: embedded frontend")
	}

	wailsApp := application.New(application.Options{
		Name:        "Collage-o-mat",
		Description: "Make photo collages",
		Assets: application.AssetOptions{
			Handler:    handler,
			Middleware: wailsRuntimeFirst(handler),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		OnShutdown: func() {
			if err := closeApp(); err != nil {
				slog.Error("close app", "err", err)
			}
		},
	})
	mainWindow := wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:  "Collage-o-mat",
		Width:  1400,
		Height: 900,
		URL:    "/",
	})
	native.attach(wailsApp, mainWindow)

	slog.Info("desktop app starting", "dataDir", dataDir)
	return wailsApp.Run()
}

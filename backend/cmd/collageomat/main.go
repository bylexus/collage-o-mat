// Command collageomat is the Collage-o-mat server and admin CLI.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"gorm.io/gorm"

	"collageomat/internal/app"
	"collageomat/internal/auth"
	"collageomat/internal/config"
	"collageomat/internal/httpapi"
)

const usage = `Usage: collageomat <command> [flags]

Commands:
  serve                                   start the HTTP server
  user add --username <name> [--admin]    create a user (asks for the password)
  user passwd --username <name>           set a new password (asks for it, logs the user out)
  photos recalc-size --username <name> | --all
                                          set the stored photo sizes from the files on disk
`

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

// run dispatches to the subcommand named by the first argument.
func run(args []string) error {
	if len(args) == 0 {
		fmt.Fprint(os.Stderr, usage)
		return errors.New("no command given")
	}
	switch args[0] {
	case "serve":
		return runServe(args[1:])
	case "user":
		return runUser(args[1:])
	case "photos":
		return runPhotos(args[1:])
	case "help", "-h", "--help":
		fmt.Fprint(os.Stdout, usage)
		return nil
	default:
		fmt.Fprint(os.Stderr, usage)
		return fmt.Errorf("unknown command %q", args[0])
	}
}

// openDB loads the config from the environment and opens the database for a
// CLI command. The caller closes it with db.Close.
func openDB() (config.Config, *gorm.DB, error) {
	cfg, err := config.FromEnv()
	if err != nil {
		return cfg, nil, err
	}
	gdb, err := app.OpenDB(cfg)
	return cfg, gdb, err
}

func runServe(args []string) error {
	flags := flag.NewFlagSet("serve", flag.ContinueOnError)
	if err := flags.Parse(args); err != nil {
		return err
	}

	cfg, err := config.FromEnv()
	if err != nil {
		return err
	}
	a, err := app.New(app.Config{Mode: auth.ModeServer, Config: cfg})
	if err != nil {
		return err
	}
	defer a.Close()

	srv := &http.Server{
		Addr:              cfg.Listen,
		Handler:           httpapi.ContentSecurityPolicy(a.Handler()),
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		slog.Info("server listening", "addr", cfg.Listen, "dataDir", cfg.DataDir)
		errCh <- srv.ListenAndServe()
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}

	slog.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return err
	}
	if err := <-errCh; err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

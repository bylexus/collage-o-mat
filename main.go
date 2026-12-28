// Command collageomat-site serves the landing page of Collage-o-mat with its
// contact form. The configuration comes from the environment (see package
// config).
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"collageomat-site/internal/config"
	"collageomat-site/internal/contact"
	"collageomat-site/internal/site"
	"collageomat-site/web"
)

// shutdownTimeout lets running requests finish, also one that sends a mail.
const shutdownTimeout = 20 * time.Second

func main() {
	if err := run(); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.FromEnv()
	if err != nil {
		return fmt.Errorf("configuration: %w", err)
	}
	contactService := contact.NewService(contact.NewMailer(cfg.SMTP), time.Now)
	handler, err := site.New(web.Files, contact.NewHandler(contactService))
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	server := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		// Includes the time to send the mail of the contact form.
		WriteTimeout:   45 * time.Second,
		IdleTimeout:    2 * time.Minute,
		MaxHeaderBytes: 64 << 10,
		ErrorLog:       slog.NewLogLogger(slog.Default().Handler(), slog.LevelWarn),
	}
	listener, err := net.Listen("tcp", cfg.Listen)
	if err != nil {
		return fmt.Errorf("listen (SITE_LISTEN): %w", err)
	}
	// Never log the SMTP password.
	slog.Info("listening", "address", listener.Addr().String(),
		"smtpHost", cfg.SMTP.Host, "smtpPort", cfg.SMTP.Port, "smtpTLS", cfg.SMTP.TLS)

	failed := make(chan error, 1)
	go func() { failed <- server.Serve(listener) }()

	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	stop() // a second signal ends the process at once
	slog.Info("shutting down")
	ctx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	if err := server.Shutdown(ctx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("shutdown: %w", err)
	}
	return nil
}

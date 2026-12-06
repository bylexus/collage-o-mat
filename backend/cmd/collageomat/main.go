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

	"github.com/go-webauthn/webauthn/webauthn"
	"gorm.io/gorm"

	"collageomat/internal/admin"
	"collageomat/internal/auth"
	"collageomat/internal/collage"
	"collageomat/internal/config"
	"collageomat/internal/connector"
	"collageomat/internal/connector/googlephotos"
	"collageomat/internal/connector/immich"
	"collageomat/internal/connector/synology"
	"collageomat/internal/db"
	"collageomat/internal/httpapi"
	"collageomat/internal/imaging"
	"collageomat/internal/passkey"
	"collageomat/internal/photo"
	"collageomat/internal/profile"
	"collageomat/internal/quota"
	"collageomat/internal/secretbox"
	"collageomat/internal/settings"
	"collageomat/internal/web"
)

// maxConcurrentDecodes is the server-wide number of images (uploads) that
// are decoded and processed at the same time.
const maxConcurrentDecodes = 2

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

func runServe(args []string) error {
	flags := flag.NewFlagSet("serve", flag.ContinueOnError)
	if err := flags.Parse(args); err != nil {
		return err
	}

	cfg, err := config.FromEnv()
	if err != nil {
		return err
	}
	if err := cfg.RequireSecret(); err != nil {
		return err
	}

	gdb, err := openDB(cfg)
	if err != nil {
		return err
	}
	defer db.Close(gdb)

	// One limiter for failed logins and wrong current passwords (password
	// change): both share the counter per (username, client IP).
	loginLimiter := auth.NewLoginLimiter(time.Now)
	// One limiter for all image decodes of the server (photos, avatars and
	// collage thumbnails).
	decoder := imaging.NewDecodeLimiter(maxConcurrentDecodes)
	// The settings and quota services are created here because the profile
	// service needs the storage usage (profile.Storage).
	settingsSvc := settings.NewService(settings.NewGormStore(gdb))
	quotaSvc := quota.NewService(quota.NewGormStore(gdb), photo.NewGormStore(gdb), settingsSvc)
	// The profile service is created before the auth handler: it gives the
	// avatar version of the user DTO (auth.AvatarVersions).
	passwordChanger := auth.NewPasswordChanger(gdb, loginLimiter)
	profileSvc := profile.NewService(profile.NewGormStore(gdb), passwordChanger, quotaSvc, decoder)
	authHandler, err := auth.NewHandler(
		gdb, auth.CookieOptions{Name: cfg.CookieName, Secure: cfg.CookieSecure}, loginLimiter, profileSvc,
	)
	if err != nil {
		return err
	}
	webAuthn, err := newWebAuthn(cfg)
	if err != nil {
		return err
	}
	passkeySvc := passkey.NewService(
		passkey.NewGormStore(gdb), passwordChanger, db.NewTransactor(gdb), webAuthn, time.Now,
	)

	photoFiles, err := photo.NewDiskStorage(cfg.PhotosDir())
	if err != nil {
		return err
	}
	defer photoFiles.Close()

	thumbnailFiles, err := collage.NewDiskThumbnails(cfg.ThumbnailsDir())
	if err != nil {
		return err
	}
	defer thumbnailFiles.Close()

	domainModules, err := newDomainModules(
		cfg.Secret, gdb, photoFiles, thumbnailFiles, decoder, settingsSvc, quotaSvc, profileSvc, authHandler.RequireAdmin,
	)
	if err != nil {
		return err
	}
	// The passkey login shares the login limiter and the session start of
	// the password login.
	passkeyHandler := passkey.NewHandler(passkeySvc, loginLimiter, authHandler, profileSvc)
	modules := append([]httpapi.Module{authHandler, passkeyHandler}, domainModules...)

	static, err := web.NewHandler()
	if err != nil {
		return err
	}

	srv := &http.Server{
		Addr:              cfg.Listen,
		Handler:           httpapi.NewRouter(static, authHandler.RequireAuth, modules...),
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

// models returns all GORM models for AutoMigrate. Later steps add their
// models here.
func models() []any {
	return []any{
		&auth.User{},
		&auth.Session{},
		&passkey.Passkey{},
		&collage.Collage{},
		&collage.CollageText{},
		&connector.Connector{},
		&photo.Photo{},
		&profile.Avatar{},
		&settings.SystemSetting{},
	}
}

// newDomainModules wires the services and handlers of the domain packages
// (collages, connectors, Immich, Synology, Google Photos, photos, profile,
// admin, settings).
// Connector configs are encrypted with a key derived from secret; photo
// files are stored in photoFiles and collage thumbnails in thumbnailFiles; decoder is the server-wide image decode
// limiter; settingsSvc, quotaSvc and profileSvc are created earlier because
// the auth handler needs profileSvc too and profileSvc needs quotaSvc;
// requireAdmin protects the admin routes (behind requireAuth).
func newDomainModules(
	secret string, gdb *gorm.DB, photoFiles *photo.DiskStorage, thumbnailFiles collage.ThumbnailFiles,
	decoder *imaging.DecodeLimiter,
	settingsSvc *settings.Service, quotaSvc *quota.Service, profileSvc *profile.Service,
	requireAdmin httpapi.Middleware,
) ([]httpapi.Module, error) {
	immichKind := immich.NewKind(nil)
	synologyKind := synology.NewKind()
	googlePhotosKind := googlephotos.NewKind()
	connectorSvc, err := newConnectorService(secret, gdb, immichKind, synologyKind, googlePhotosKind)
	if err != nil {
		return nil, err
	}
	immichSvc := immich.NewService(connectorSvc, immichKind)
	synologySvc := synology.NewService(connectorSvc, synologyKind)
	googlePhotosSvc := googlephotos.NewService(connectorSvc)

	tx := db.NewTransactor(gdb)
	photoStore := photo.NewGormStore(gdb)
	collageStore := collage.NewGormStore(gdb)
	collagePhotos := photo.NewCollagePhotos(photoStore, photoFiles)
	collageSvc := collage.NewService(collageStore, collagePhotos, quotaSvc, tx, thumbnailFiles, decoder)
	photoSources := photo.NewSourcesByType(connectorSvc, map[string]photo.Sources{
		immich.Type:       immichSvc,
		synology.Type:     synologySvc,
		googlephotos.Type: googlePhotosSvc,
	})
	photoSvc := photo.NewService(photoStore, photoFiles, collageSvc, photoSources, quotaSvc, decoder)
	adminSvc := admin.NewService(
		admin.NewGormStore(gdb), collageSvc, collage.NewUserUsage(collageStore, collagePhotos), quotaSvc,
		profileSvc, tx,
	)

	return []httpapi.Module{
		collage.NewHandler(collageSvc),
		photo.NewHandler(photoSvc),
		connector.NewHandler(connectorSvc),
		immich.NewHandler(immichSvc),
		synology.NewHandler(synologySvc),
		googlephotos.NewHandler(googlePhotosSvc),
		profile.NewHandler(profileSvc),
		admin.NewHandler(adminSvc, requireAdmin),
		settings.NewHandler(settingsSvc, requireAdmin),
	}, nil
}

// newWebAuthn returns the WebAuthn relying party of the passkeys from
// COLLAGEOMAT_PUBLIC_URL. Without it, the dev default (localhost) applies and
// a warning is logged.
func newWebAuthn(cfg config.Config) (*webauthn.WebAuthn, error) {
	rp := cfg.RelyingParty()
	if rp.DevDefault {
		slog.Warn("COLLAGEOMAT_PUBLIC_URL is not set: passkeys work only on the dev default origins",
			"rpID", rp.ID, "origins", rp.Origins)
	}
	return passkey.NewWebAuthn(rp.ID, rp.Origins)
}

// newConnectorService returns the connector service with all connector
// kinds registered.
func newConnectorService(secret string, gdb *gorm.DB, kinds ...connector.Kind) (*connector.Service, error) {
	box, err := secretbox.New(secret)
	if err != nil {
		return nil, err
	}
	registry, err := connector.NewRegistry(kinds...)
	if err != nil {
		return nil, err
	}
	return connector.NewService(connector.NewGormStore(gdb), box, registry), nil
}

// openDB creates the data dir if needed, opens the database and migrates
// all models.
func openDB(cfg config.Config) (*gorm.DB, error) {
	if err := cfg.EnsureDataDir(); err != nil {
		return nil, err
	}
	return db.Open(cfg.DBPath(), models()...)
}

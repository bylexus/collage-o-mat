// Package app is the composition root of Collage-o-mat. It opens the
// database and the file storages, wires all services and handlers and
// returns the root HTTP handler (API + embedded SPA). The entry points
// (server CLI, desktop app) use it.
package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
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
	"collageomat/internal/desktop"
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

// maxConcurrentDecodes is the app-wide number of images (uploads) that
// are decoded and processed at the same time.
const maxConcurrentDecodes = 2

// Mode is the variant the app runs in. It selects the auth mode (see
// auth.Mode) and the modules.
type Mode int

const (
	// ModeServer is the web app (`collageomat serve`, Docker image):
	// password and passkey login with cookie sessions, admin area, system
	// settings, storage limits.
	ModeServer Mode = iota
	// ModeDesktop is the desktop app (native window with the OS webview):
	// one local user without login (auth.EnsureLocalUser,
	// auth.RequireLocalUser), no passkeys, no admin area, no system
	// settings, no storage limit. The handler must be reachable only
	// in-process (no TCP listener), because every request is the local user.
	ModeDesktop
)

// authMode returns the auth mode of m.
func (m Mode) authMode() (auth.Mode, error) {
	switch m {
	case ModeServer:
		return auth.ModeServer, nil
	case ModeDesktop:
		return auth.ModeDesktop, nil
	default:
		return "", fmt.Errorf("unknown app mode %d", m)
	}
}

// Config is the configuration of the app. Mode selects the auth mode and
// the modules. Config.Listen is not used by the app (the entry point owns
// the HTTP server).
type Config struct {
	Mode Mode
	config.Config
	// Native gives the native OS features (save dialog, system browser) to
	// the desktop routes (package desktop). Required in ModeDesktop; ignored
	// in ModeServer.
	Native desktop.Native
}

// App holds the wired root handler and the resources that Close releases.
type App struct {
	handler        http.Handler
	gdb            *gorm.DB
	photoFiles     *photo.DiskStorage
	thumbnailFiles *collage.DiskThumbnails
}

// New opens the database (with migration) and the disk storages and wires
// all services and handlers. If a step fails, the resources that are
// already open are closed again.
func New(cfg Config) (_ *App, err error) {
	if err := cfg.RequireSecret(); err != nil {
		return nil, err
	}
	authMode, err := cfg.Mode.authMode()
	if err != nil {
		return nil, err
	}
	if authMode == auth.ModeDesktop && cfg.Native == nil {
		return nil, errors.New("desktop mode needs Config.Native")
	}

	a := &App{}
	defer func() {
		if err != nil {
			_ = a.Close()
		}
	}()

	a.gdb, err = OpenDB(cfg.Config)
	if err != nil {
		return nil, err
	}
	gdb := a.gdb

	// One limiter for failed logins and wrong current passwords (password
	// change): both share the counter per (username, client IP).
	loginLimiter := auth.NewLoginLimiter(time.Now)
	// One limiter for all image decodes of the app (photos, avatars and
	// collage thumbnails).
	decoder := imaging.NewDecodeLimiter(maxConcurrentDecodes)
	// The settings and quota services are created here because the profile
	// service needs the storage usage (profile.Storage). The desktop mode
	// has no storage limit and no system settings.
	var settingsSvc *settings.Service
	var quotaSvc *quota.Service
	if authMode == auth.ModeDesktop {
		quotaSvc = quota.NewUnlimitedService(photo.NewGormStore(gdb))
	} else {
		settingsSvc = settings.NewService(settings.NewGormStore(gdb))
		quotaSvc = quota.NewService(quota.NewGormStore(gdb), photo.NewGormStore(gdb), settingsSvc)
	}
	// The profile service is created before the auth handler: it gives the
	// avatar version of the user DTO (auth.AvatarVersions).
	passwordChanger := auth.NewPasswordChanger(gdb, loginLimiter)
	profileSvc := profile.NewService(profile.NewGormStore(gdb), passwordChanger, quotaSvc, decoder)
	authHandler, err := auth.NewHandler(
		gdb, authMode, auth.CookieOptions{Name: cfg.CookieName, Secure: cfg.CookieSecure}, loginLimiter, profileSvc,
	)
	if err != nil {
		return nil, err
	}
	modules := []httpapi.Module{authHandler}
	requireAuth := httpapi.Middleware(authHandler.RequireAuth)
	if authMode == auth.ModeDesktop {
		localUserID, err := auth.EnsureLocalUser(context.Background(), gdb)
		if err != nil {
			return nil, err
		}
		requireAuth = auth.RequireLocalUser(gdb, localUserID)
		modules = append(modules, desktop.NewHandler(cfg.Native))
	} else {
		passkeyHandler, err := newPasskeyHandler(cfg.Config, gdb, passwordChanger, loginLimiter, authHandler, profileSvc)
		if err != nil {
			return nil, err
		}
		modules = append(modules, passkeyHandler)
	}

	a.photoFiles, err = photo.NewDiskStorage(cfg.PhotosDir())
	if err != nil {
		return nil, err
	}

	a.thumbnailFiles, err = collage.NewDiskThumbnails(cfg.ThumbnailsDir())
	if err != nil {
		return nil, err
	}

	domainModules, err := newDomainModules(
		authMode, cfg.Secret, gdb, a.photoFiles, a.thumbnailFiles, decoder, settingsSvc, quotaSvc, profileSvc,
		authHandler.RequireAdmin,
	)
	if err != nil {
		return nil, err
	}
	modules = append(modules, domainModules...)

	static, err := web.NewHandler()
	if err != nil {
		return nil, err
	}

	a.handler = httpapi.NewRouter(static, requireAuth, modules...)
	return a, nil
}

// Handler returns the root HTTP handler (API + embedded SPA).
func (a *App) Handler() http.Handler {
	return a.handler
}

// Close closes the thumbnail files, the photo files and the database (the
// reverse order of opening). Resources that are not open are skipped.
func (a *App) Close() error {
	var errs []error
	if a.thumbnailFiles != nil {
		errs = append(errs, a.thumbnailFiles.Close())
		a.thumbnailFiles = nil
	}
	if a.photoFiles != nil {
		errs = append(errs, a.photoFiles.Close())
		a.photoFiles = nil
	}
	if a.gdb != nil {
		db.Close(a.gdb)
		a.gdb = nil
	}
	return errors.Join(errs...)
}

// OpenDB creates the data dir if needed, opens the database and migrates
// all models.
func OpenDB(cfg config.Config) (*gorm.DB, error) {
	if err := cfg.EnsureDataDir(); err != nil {
		return nil, err
	}
	return db.Open(cfg.DBPath(), models()...)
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
// admin, settings). authMode is the auth mode: auth.ModeDesktop has no
// admin and settings modules (settingsSvc is nil), no password change and no
// Google Photos (no connector kind, no routes, no import source).
// Connector configs are encrypted with a key derived from secret; photo
// files are stored in photoFiles and collage thumbnails in thumbnailFiles; decoder is the app-wide image decode
// limiter; settingsSvc, quotaSvc and profileSvc are created earlier because
// the auth handler needs profileSvc too and profileSvc needs quotaSvc;
// requireAdmin protects the admin routes (behind requireAuth).
func newDomainModules(
	authMode auth.Mode, secret string, gdb *gorm.DB, photoFiles *photo.DiskStorage, thumbnailFiles collage.ThumbnailFiles,
	decoder *imaging.DecodeLimiter,
	settingsSvc *settings.Service, quotaSvc *quota.Service, profileSvc *profile.Service,
	requireAdmin httpapi.Middleware,
) ([]httpapi.Module, error) {
	immichKind := immich.NewKind(nil)
	synologyKind := synology.NewKind()
	kinds := []connector.Kind{immichKind, synologyKind}
	// Google Photos is not available in desktop mode: Google blocks its
	// sign-in in embedded webviews, and the OAuth callback needs a real
	// origin. Without the kind, a new googlephotos connector is a validation
	// error.
	var googlePhotosKind *googlephotos.Kind
	if authMode != auth.ModeDesktop {
		googlePhotosKind = googlephotos.NewKind()
		kinds = append(kinds, googlePhotosKind)
	}
	connectorSvc, err := newConnectorService(secret, gdb, kinds...)
	if err != nil {
		return nil, err
	}
	immichSvc := immich.NewService(connectorSvc, immichKind)
	synologySvc := synology.NewService(connectorSvc, synologyKind)
	sourcesByType := map[string]photo.Sources{
		immich.Type:   immichSvc,
		synology.Type: synologySvc,
	}
	var googlePhotosSvc *googlephotos.Service
	if googlePhotosKind != nil {
		googlePhotosSvc = googlephotos.NewService(connectorSvc)
		sourcesByType[googlephotos.Type] = googlePhotosSvc
	}

	tx := db.NewTransactor(gdb)
	photoStore := photo.NewGormStore(gdb)
	collageStore := collage.NewGormStore(gdb)
	collagePhotos := photo.NewCollagePhotos(photoStore, photoFiles)
	collageSvc := collage.NewService(collageStore, collagePhotos, quotaSvc, tx, thumbnailFiles, decoder)
	photoSources := photo.NewSourcesByType(connectorSvc, sourcesByType)
	photoSvc := photo.NewService(photoStore, photoFiles, collageSvc, photoSources, quotaSvc, decoder)

	modules := []httpapi.Module{
		collage.NewHandler(collageSvc),
		photo.NewHandler(photoSvc),
		connector.NewHandler(connectorSvc),
		immich.NewHandler(immichSvc),
		synology.NewHandler(synologySvc),
		profile.NewHandler(profileSvc, authMode),
	}
	if googlePhotosSvc != nil {
		modules = append(modules, googlephotos.NewHandler(googlePhotosSvc))
	}
	if authMode == auth.ModeDesktop {
		return modules, nil
	}
	adminSvc := admin.NewService(
		admin.NewGormStore(gdb), collageSvc, collage.NewUserUsage(collageStore, collagePhotos), quotaSvc,
		profileSvc, tx,
	)
	return append(modules,
		admin.NewHandler(adminSvc, requireAdmin),
		settings.NewHandler(settingsSvc, requireAdmin),
	), nil
}

// newPasskeyHandler wires the passkey service and handler (server mode
// only). The passkey login shares the login limiter and the session start
// (sessions) of the password login; avatars gives the avatar version of the
// user DTO.
func newPasskeyHandler(
	cfg config.Config, gdb *gorm.DB, passwords passkey.Passwords, limiter *auth.LoginLimiter,
	sessions passkey.SessionStarter, avatars auth.AvatarVersions,
) (*passkey.Handler, error) {
	webAuthn, err := newWebAuthn(cfg)
	if err != nil {
		return nil, err
	}
	passkeySvc := passkey.NewService(
		passkey.NewGormStore(gdb), passwords, db.NewTransactor(gdb), webAuthn, time.Now,
	)
	return passkey.NewHandler(passkeySvc, limiter, sessions, avatars), nil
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

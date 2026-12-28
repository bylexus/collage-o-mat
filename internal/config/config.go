// Package config reads the configuration from the environment.
package config

import (
	"os"
	"strings"
)

// defaultListen is the listen address if SITE_LISTEN is not set.
const defaultListen = ":8080"

// Config is the configuration of the site.
type Config struct {
	Listen string // SITE_LISTEN
	SMTP   SMTP   // SITE_SMTP_*
}

// FromEnv reads and checks the configuration.
func FromEnv() (Config, error) {
	cfg := Config{Listen: strings.TrimSpace(os.Getenv("SITE_LISTEN"))}
	if cfg.Listen == "" {
		cfg.Listen = defaultListen
	}
	smtp, err := smtpFromEnv()
	if err != nil {
		return Config{}, err
	}
	cfg.SMTP = smtp
	return cfg, nil
}

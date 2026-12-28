package config

import (
	"errors"
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"

	"collageomat-site/internal/mailaddr"
)

// SMTPTLS is the transport security of the SMTP connection.
type SMTPTLS string

// Values of SITE_SMTP_TLS.
const (
	// SMTPStartTLS upgrades the connection with STARTTLS; the send fails if
	// the server does not offer it.
	SMTPStartTLS SMTPTLS = "starttls"
	// SMTPImplicitTLS uses TLS from the first byte.
	SMTPImplicitTLS SMTPTLS = "tls"
	// SMTPNoTLS uses plain text.
	SMTPNoTLS SMTPTLS = "none"
)

// smtpDefaultPorts are the ports if SITE_SMTP_PORT is not set.
var smtpDefaultPorts = map[SMTPTLS]int{
	SMTPStartTLS:    587,
	SMTPImplicitTLS: 465,
	SMTPNoTLS:       25,
}

// SMTP is the mail server configuration of the contact form.
type SMTP struct {
	Host     string  // SITE_SMTP_HOST
	Port     int     // SITE_SMTP_PORT
	TLS      SMTPTLS // SITE_SMTP_TLS
	User     string  // SITE_SMTP_USER; "" = no login
	Password string  // SITE_SMTP_PASSWORD; never log it
	From     string  // SITE_SMTP_FROM
	To       string  // SITE_SMTP_TO
}

// smtpFromEnv reads and checks the SITE_SMTP_* variables. SITE_SMTP_HOST,
// _FROM and _TO are mandatory. An empty variable counts as not set.
func smtpFromEnv() (SMTP, error) {
	none := SMTP{}
	env := func(name string) string { return strings.TrimSpace(os.Getenv("SITE_SMTP_" + name)) }
	s := SMTP{
		Host: env("HOST"),
		TLS:  SMTPTLS(strings.ToLower(env("TLS"))),
		User: env("USER"),
		// Not trimmed: spaces can be part of a password.
		Password: os.Getenv("SITE_SMTP_PASSWORD"),
		From:     env("FROM"),
		To:       env("TO"),
	}
	port := env("PORT")
	var missing []string
	for _, v := range []struct{ name, value string }{{"HOST", s.Host}, {"FROM", s.From}, {"TO", s.To}} {
		if v.value == "" {
			missing = append(missing, "SITE_SMTP_"+v.name)
		}
	}
	if len(missing) > 0 {
		return none, fmt.Errorf("missing environment variable(s): %s", strings.Join(missing, ", "))
	}
	if strings.ContainsAny(s.Host, " \t\r\n/@[]") || (strings.Contains(s.Host, ":") && net.ParseIP(s.Host) == nil) {
		return none, fmt.Errorf("SITE_SMTP_HOST: invalid host %q (use only the host name or IP address)", s.Host)
	}
	if s.TLS == "" {
		s.TLS = SMTPStartTLS
	}
	defaultPort, ok := smtpDefaultPorts[s.TLS]
	if !ok {
		return none, fmt.Errorf("SITE_SMTP_TLS: invalid value %q (use starttls, tls or none)", s.TLS)
	}
	s.Port = defaultPort
	if port != "" {
		n, err := strconv.ParseUint(port, 10, 16)
		if err != nil || n == 0 {
			return none, fmt.Errorf("SITE_SMTP_PORT: invalid port %q (use 1-65535)", port)
		}
		s.Port = int(n)
	}
	if (s.User == "") != (s.Password == "") {
		return none, errors.New("SITE_SMTP_USER and SITE_SMTP_PASSWORD must be set together")
	}
	if s.User != "" && s.TLS == SMTPNoTLS && !isLocalhost(s.Host) {
		return none, errors.New("SITE_SMTP_USER and SITE_SMTP_PASSWORD need TLS " +
			"(SITE_SMTP_TLS=none sends the password in plain text and is allowed only for localhost)")
	}
	if err := checkMailAddress("SITE_SMTP_FROM", s.From); err != nil {
		return none, err
	}
	if err := checkMailAddress("SITE_SMTP_TO", s.To); err != nil {
		return none, err
	}
	return s, nil
}

// isLocalhost is the rule of smtp.PlainAuth for a login without TLS.
func isLocalhost(host string) bool {
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

func checkMailAddress(name, address string) error {
	if !mailaddr.Valid(address) {
		return fmt.Errorf("%s: invalid address %q (use a plain address such as info@example.com)", name, address)
	}
	return nil
}

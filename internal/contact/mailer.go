package contact

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"errors"
	"fmt"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/smtp"
	"net/textproto"
	"strconv"
	"strings"
	"time"

	"collageomat-site/internal/config"
)

// sendTimeout is the maximum time for one mail: connect and the whole SMTP
// conversation.
const sendTimeout = 15 * time.Second

// Mailer sends the messages of the contact form by SMTP.
type Mailer struct {
	cfg config.SMTP
}

// NewMailer returns a mailer for the mail server cfg (checked by package
// config).
func NewMailer(cfg config.SMTP) *Mailer {
	return &Mailer{cfg: cfg}
}

// Send sends msg to the configured recipient. It stops when ctx is done or
// after sendTimeout. The error is safe for the log: it contains no message
// content, no visitor address and no password.
func (m *Mailer) Send(ctx context.Context, msg Message) error {
	body, err := m.compose(msg, time.Now())
	if err != nil {
		return fmt.Errorf("compose mail: %w", err)
	}
	ctx, cancel := context.WithTimeout(ctx, sendTimeout)
	defer cancel()

	addr := net.JoinHostPort(m.cfg.Host, strconv.Itoa(m.cfg.Port))
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", addr)
	if err != nil {
		return fmt.Errorf("connect to the mail server: %w", err)
	}
	defer conn.Close()
	// net/smtp has no context support: a closed connection stops it.
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()

	if err := m.deliver(conn, body); err != nil {
		if ctx.Err() != nil {
			return fmt.Errorf("%w (%w)", err, ctx.Err())
		}
		return err
	}
	return nil
}

// deliver runs the SMTP conversation on conn.
func (m *Mailer) deliver(conn net.Conn, body []byte) error {
	// The certificate is verified for this host name.
	tlsConfig := &tls.Config{ServerName: m.cfg.Host}
	if m.cfg.TLS == config.SMTPImplicitTLS {
		conn = tls.Client(conn, tlsConfig)
	}
	c, err := smtp.NewClient(conn, m.cfg.Host)
	if err != nil {
		return fmt.Errorf("start of the SMTP session: %w", err)
	}
	if err := c.Hello("localhost"); err != nil {
		return fmt.Errorf("SMTP EHLO: %w", err)
	}
	if m.cfg.TLS == config.SMTPStartTLS {
		if ok, _ := c.Extension("STARTTLS"); !ok {
			return errors.New("the mail server does not offer STARTTLS")
		}
		if err := c.StartTLS(tlsConfig); err != nil {
			return fmt.Errorf("SMTP STARTTLS: %w", err)
		}
	}
	if m.cfg.User != "" {
		if err := c.Auth(smtp.PlainAuth("", m.cfg.User, m.cfg.Password, m.cfg.Host)); err != nil {
			return fmt.Errorf("SMTP login: %w", withoutReplyText(err))
		}
	}
	if err := c.Mail(m.cfg.From); err != nil {
		return fmt.Errorf("SMTP MAIL FROM: %w", err)
	}
	if err := c.Rcpt(m.cfg.To); err != nil {
		return fmt.Errorf("SMTP RCPT TO: %w", err)
	}
	w, err := c.Data()
	if err != nil {
		return fmt.Errorf("SMTP DATA: %w", err)
	}
	if _, err := w.Write(body); err != nil {
		return fmt.Errorf("send mail data: %w", err)
	}
	if err := w.Close(); err != nil {
		return fmt.Errorf("mail data not accepted: %w", withoutReplyText(err))
	}
	// The server has accepted the mail: a failed QUIT is not an error.
	_ = c.Quit()
	return nil
}

// withoutReplyText removes the text of the server reply from an SMTP error
// and keeps the status code. The reply to the login or to the mail data can
// repeat what the server received (password, visitor address, content).
func withoutReplyText(err error) error {
	if reply, ok := errors.AsType[*textproto.Error](err); ok {
		return fmt.Errorf("server reply code %d", reply.Code)
	}
	if _, ok := errors.AsType[textproto.ProtocolError](err); ok {
		return errors.New("malformed server reply")
	}
	return err
}

// compose returns the mail for msg: plain text, UTF-8. Visitor input is only
// in the encoded body, except the address in Reply-To, which mailaddr.Valid
// has checked (no line breaks, ASCII only).
func (m *Mailer) compose(msg Message, now time.Time) ([]byte, error) {
	kind := "Feedback"
	if msg.Type == TypeLogin {
		kind = "Login request"
	}
	_, domain, _ := strings.Cut(m.cfg.From, "@")

	var b bytes.Buffer
	header := func(name, value string) { fmt.Fprintf(&b, "%s: %s\r\n", name, value) }
	header("From", m.cfg.From)
	header("To", m.cfg.To)
	if msg.Email != "" {
		header("Reply-To", msg.Email)
	}
	header("Subject", mime.QEncoding.Encode("utf-8", "Collage-o-mat: "+kind))
	header("Date", now.Format(time.RFC1123Z))
	header("Message-ID", "<"+rand.Text()+"@"+domain+">")
	header("MIME-Version", "1.0")
	header("Content-Type", "text/plain; charset=utf-8")
	header("Content-Transfer-Encoding", "quoted-printable")
	b.WriteString("\r\n")

	// The writer changes all line breaks to CRLF.
	w := quotedprintable.NewWriter(&b)
	_, err := fmt.Fprintf(w, "Message from the Collage-o-mat contact form\n\nType: %s\nName: %s\nEmail: %s\n\nMessage:\n%s\n",
		kind, orNone(msg.Name), orNone(msg.Email), orNone(msg.Text))
	if err != nil {
		return nil, err
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

// orNone returns s, or "(none)" for an empty optional field.
func orNone(s string) string {
	if s == "" {
		return "(none)"
	}
	return s
}

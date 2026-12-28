package contact

import (
	"context"
	"net/http"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	altcha "github.com/altcha-org/altcha-lib-go/v2"

	"collageomat-site/internal/httpx"
	"collageomat-site/internal/mailaddr"
)

// Message types.
const (
	// TypeFeedback is a general message; the text is mandatory.
	TypeFeedback = "feedback"
	// TypeLogin is a request for a user account; the email is mandatory.
	TypeLogin = "login"
)

const (
	maxNameLength = 100  // characters
	maxTextLength = 5000 // characters
)

// Message is a message of a visitor.
type Message struct {
	Type  string // TypeFeedback or TypeLogin
	Name  string // optional
	Email string // optional for TypeFeedback
	Text  string // optional for TypeLogin
}

// Service checks the messages of the contact form and sends them by mail.
type Service struct {
	mailer  *Mailer
	captcha *captcha
	limiter *limiter
}

// NewService returns the contact service. now is the clock of the limits and
// of the used captchas (time.Now in production). The captcha key is random,
// so challenges are not valid after a restart.
func NewService(mailer *Mailer, now func() time.Time) *Service {
	return &Service{mailer: mailer, captcha: newCaptcha(now), limiter: &limiter{now: now}}
}

// Challenge returns a new captcha challenge.
func (s *Service) Challenge() (altcha.Challenge, error) {
	return s.captcha.challenge()
}

// Send checks the message, the captcha solution (which is then used up, also
// if a later step fails) and the limits, and sends the mail.
func (s *Service) Send(ctx context.Context, msg Message, solution, clientIP string) error {
	msg, err := msg.normalized()
	if err != nil {
		return err
	}
	if !s.captcha.redeem(solution) {
		return invalid("contact.captchaInvalid", nil, "the captcha is missing, invalid, expired or already used")
	}
	if !s.limiter.allow(clientIP) {
		return httpx.NewError(http.StatusTooManyRequests, "contact.tooManyMessages", nil, "too many messages, try again later")
	}
	if err := s.mailer.Send(ctx, msg); err != nil {
		// The client gets only the message of this error; the cause
		// goes into the server log (httpx.WriteError).
		failed := httpx.NewError(http.StatusBadGateway, "contact.sendFailed", nil, "the message could not be sent")
		failed.Cause = err
		return failed
	}
	return nil
}

// invalid returns a validation error (400).
func invalid(key string, params httpx.Params, format string, args ...any) error {
	return httpx.NewError(http.StatusBadRequest, key, params, format, args...)
}

// normalized returns the message with trimmed fields, or a validation error.
func (m Message) normalized() (Message, error) {
	m.Name = strings.TrimSpace(m.Name)
	m.Email = strings.TrimSpace(m.Email)
	m.Text = strings.TrimSpace(m.Text)

	if m.Type != TypeFeedback && m.Type != TypeLogin {
		return m, invalid(httpx.KeyInvalidRequest, nil, "type must be %s or %s", TypeFeedback, TypeLogin)
	}
	if utf8.RuneCountInString(m.Name) > maxNameLength || strings.ContainsFunc(m.Name, unicode.IsControl) {
		return m, invalid("contact.nameInvalid", httpx.Params{"max": maxNameLength},
			"name must be at most %d characters without control characters", maxNameLength)
	}
	if m.Email == "" && m.Type == TypeLogin {
		return m, invalid("contact.emailRequired", nil, "email is required")
	}
	if m.Email != "" && !mailaddr.Valid(m.Email) {
		return m, invalid("contact.emailInvalid", nil, "email is not a valid address")
	}
	if m.Text == "" && m.Type == TypeFeedback {
		return m, invalid("contact.messageRequired", nil, "message is required")
	}
	if utf8.RuneCountInString(m.Text) > maxTextLength {
		return m, invalid("contact.messageTooLong", httpx.Params{"max": maxTextLength},
			"message must be at most %d characters", maxTextLength)
	}
	return m, nil
}

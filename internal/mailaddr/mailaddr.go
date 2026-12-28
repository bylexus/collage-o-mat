// Package mailaddr checks email addresses.
package mailaddr

import (
	"net/mail"
	"strings"
)

// maxLength is the maximum length of an email address (RFC 5321: a path of
// 256 characters including the angle brackets).
const maxLength = 254

// Valid reports whether s is a plain email address (local@domain): no
// display name, no angle brackets, no comment, no list. Only printable ASCII
// characters without spaces are allowed, so a valid address is safe in a mail
// header. An internationalized domain must be in its ASCII form (xn--...).
func Valid(s string) bool {
	if len(s) > maxLength || strings.ContainsFunc(s, func(r rune) bool { return r <= ' ' || r > '~' }) {
		return false
	}
	addr, err := mail.ParseAddress(s)
	return err == nil && addr.Name == "" && addr.Address == s
}

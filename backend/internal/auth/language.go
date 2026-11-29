package auth

import (
	"slices"
	"strings"

	"collageomat/internal/apperr"
)

// Supported UI languages (values of users.language). The frontend has the
// same list (core/i18n); keep both in sync.
const (
	LanguageEnglish = "en"
	LanguageGerman  = "de"
)

// SupportedLanguages returns the supported UI language codes.
func SupportedLanguages() []string {
	return []string{LanguageEnglish, LanguageGerman}
}

// ValidateLanguage returns an apperr validation error if language is not a
// supported language code. nil (browser default) is valid.
func ValidateLanguage(language *string) error {
	if language == nil || slices.Contains(SupportedLanguages(), *language) {
		return nil
	}
	allowed := strings.Join(SupportedLanguages(), ", ")
	return apperr.Validation("auth.languageInvalid", apperr.Params{"allowed": allowed},
		"language must be one of %s or null", allowed)
}

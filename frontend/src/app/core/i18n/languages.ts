/**
 * UI languages of the app and how the language of a page load is chosen.
 *
 * The list must match the allowed values of `users.language` in the backend
 * (`backend/internal/auth/language.go`: `SupportedLanguages()`).
 */
export const SUPPORTED_LANGUAGES = ['en', 'de'] as const;

/** A supported UI language (primary language subtag). */
export type Language = (typeof SUPPORTED_LANGUAGES)[number];

/** Language of the source texts and the fallback if nothing else matches. */
export const DEFAULT_LANGUAGE: Language = 'en';

/** Locale for dates and numbers (`LOCALE_ID`, `DatePipe`, `Intl.NumberFormat`) per UI language. */
export const FORMAT_LOCALES: Record<Language, string> = {
  en: 'en-US',
  de: 'de-CH',
};

/**
 * Name of each language in that language itself (e.g. `Deutsch`). Not translated: a user finds the
 * own language also in a UI of a foreign language.
 */
const LANGUAGE_NAMES: Record<Language, string> = {
  en: 'English',
  de: 'Deutsch',
};

/** Name of `language` in that language itself (`English`, `Deutsch`). Not translated. */
export function languageName(language: Language): string {
  return LANGUAGE_NAMES[language];
}

/** True if `value` is a supported language code (exact match, e.g. `de`, not `de-CH`). */
export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

/**
 * First browser locale whose primary subtag is supported, e.g. `['fr-CH', 'de-CH', 'en']` → `de`.
 * `null` if no entry matches.
 */
export function browserLanguage(locales: readonly string[] = navigator.languages): Language | null {
  for (const locale of locales) {
    const primary = locale.split('-')[0].toLowerCase();
    if (isLanguage(primary)) {
      return primary;
    }
  }
  return null;
}

/**
 * UI language of this page load: the user's own setting, else the browser preference, else English.
 * `userLanguage` is `null`/`undefined` when nobody is signed in or the user has no own setting.
 */
export function resolveLanguage(userLanguage: string | null | undefined): Language {
  if (isLanguage(userLanguage)) {
    return userLanguage;
  }
  return browserLanguage() ?? DEFAULT_LANGUAGE;
}

import { Language, languageName, SUPPORTED_LANGUAGES } from '../../../core/i18n/languages';

/** Options of the language select in the user dialogs: `null` = browser default, then all languages. */
export const LANGUAGE_OPTIONS: readonly (Language | null)[] = [null, ...SUPPORTED_LANGUAGES];

/**
 * Text of a language setting in the user table and dialogs: "Browser default" for `null`, else the
 * language name in that language itself (not translated).
 */
export function userLanguageLabel(language: Language | null): string {
  return language === null
    ? $localize`:@@admin.user.languageDefault:Browser default`
    : languageName(language);
}

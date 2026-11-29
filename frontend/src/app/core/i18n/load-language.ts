import { registerLocaleData } from '@angular/common';
import { loadTranslations } from '@angular/localize';
import { FORMAT_LOCALES, Language } from './languages';

/** Shape of the translation files in `src/locale/` (output format of `ng extract-i18n --format json`). */
interface TranslationFile {
  locale: string;
  translations: Record<string, string>;
}

/**
 * Activates `language` for this page load. Must run before `bootstrapApplication`, because
 * `$localize` texts are translated when the code runs. For German it lazy-loads the translation
 * file and the `de-CH` locale data (own hashed chunks, so English users do not download them).
 * Sets `$localize.locale` and `<html lang>`. Returns the format locale for `LOCALE_ID`.
 */
export async function loadLanguage(language: Language): Promise<string> {
  const formatLocale = FORMAT_LOCALES[language];
  if (language === 'de') {
    const [messages, localeData] = await Promise.all([
      import('../../../locale/messages.de.json'),
      import('@angular/common/locales/de-CH'),
    ]);
    loadTranslations((messages.default as TranslationFile).translations);
    registerLocaleData(localeData.default, formatLocale);
  }
  $localize.locale = formatLocale;
  document.documentElement.lang = language;
  return formatLocale;
}

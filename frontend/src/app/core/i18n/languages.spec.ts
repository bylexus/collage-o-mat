import { languageName, resolveLanguage } from './languages';

describe('resolveLanguage', () => {
  const browser = (...languages: string[]) =>
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);

  it('uses the setting of the user before the browser', () => {
    browser('de-CH');
    expect(resolveLanguage('en')).toBe('en');

    browser('en-US');
    expect(resolveLanguage('de')).toBe('de');
  });

  it.each([
    [['fr-CH', 'de-CH', 'en'], 'de'],
    [['en-GB', 'de'], 'en'],
    [['DE-at'], 'de'],
  ] as const)('uses the first supported language of the browser %o: %s', (languages, expected) => {
    browser(...languages);

    expect(resolveLanguage(null)).toBe(expected);
    expect(resolveLanguage(undefined)).toBe(expected);
  });

  it('is English if nothing is supported', () => {
    browser('fr', 'it-CH');
    expect(resolveLanguage(null)).toBe('en');

    browser();
    expect(resolveLanguage(null)).toBe('en');
  });

  it.each(['fr', 'de-CH', ''])('ignores the unknown setting "%s"', (setting) => {
    browser('de');

    expect(resolveLanguage(setting)).toBe('de');
  });
});

describe('languageName', () => {
  it('is the name in the language itself', () => {
    expect([languageName('en'), languageName('de')]).toEqual(['English', 'Deutsch']);
  });
});

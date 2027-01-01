import { clearTranslations, loadTranslations } from '@angular/localize';
import english from '../../locale/messages.json';
import german from '../../locale/messages.de.json';
import { ErrorParams } from '../core/models/api-error';
import { ERROR_TEXTS, localizeError } from './error-texts';

const FALLBACK = 'English text of the server';
const keys = Object.keys(ERROR_TEXTS);
/** Has each param, with the value 5. */
const anyParams = new Proxy({}, { get: () => 5 }) as ErrorParams;

describe('ERROR_TEXTS', () => {
  it.each([
    ['English', english.translations as Record<string, string>],
    ['German', german.translations as Record<string, string>],
  ])('has a text in the %s file for each key', (_name, translations) => {
    expect(keys.filter((key) => !translations[`error.${key}`])).toEqual([]);
  });

  it('uses for each key the translation with the same id', () => {
    loadTranslations(Object.fromEntries(keys.map((key) => [`error.${key}`, `text of ${key}`])));
    try {
      for (const key of keys) {
        expect(localizeError(key, anyParams, FALLBACK)).toBe(`text of ${key}`);
      }
    } finally {
      clearTranslations();
    }
  });
});

describe('localizeError', () => {
  it.each([undefined, '', 'unknown.key', 'auth', 'constructor', 'toString', '__proto__'])(
    'gives the English text of the server for the key %s',
    (key) => {
      expect(localizeError(key, {}, FALLBACK)).toBe(FALLBACK);
    },
  );

  it('formats sizes and counts, but not codes and names', () => {
    const quota = localizeError(
      'quota.full',
      { usedBytes: 1_230_000_000, limitBytes: 500_000_000 },
      FALLBACK,
    );
    expect(quota).toContain('1.23 GB');
    expect(quota).toContain('500 MB');

    expect(localizeError('photo.tooManyAssets', { max: 1000 }, FALLBACK)).toContain('1,000');
    expect(localizeError('synology.loginFailed', { code: 1000 }, FALLBACK)).toContain('1000');
    expect(localizeError('admin.usernameTaken', { username: '<b>x</b>' }, FALLBACK)).toContain(
      '"<b>x</b>"',
    );
  });

  it('accepts 0 and an empty text as values', () => {
    expect(localizeError('auth.passwordTooShort', { min: 0 }, FALLBACK)).not.toBe(FALLBACK);
    expect(localizeError('upstream', { detail: '' }, FALLBACK)).not.toBe(FALLBACK);
  });

  it.each<[string, string, ErrorParams | undefined]>([
    ['no params', 'quota.full', undefined],
    ['one missing param', 'quota.full', { usedBytes: 5 }],
    ['a text for a size', 'quota.full', { usedBytes: '5', limitBytes: 5 }],
    ['a text for a count', 'auth.loginBlocked', { minutes: '5' }],
    ['null', 'auth.loginBlocked', { minutes: null }],
    ['an object for a name', 'admin.usernameTaken', { username: { a: 1 } }],
    ['a boolean for a name', 'admin.usernameTaken', { username: true }],
  ])('gives the English text of the server for %s', (_name, key, params) => {
    expect(localizeError(key, params, FALLBACK)).toBe(FALLBACK);
  });

  describe('with the reason of another error', () => {
    const reasonOf = (params: ErrorParams): string =>
      localizeError('collagePackage.photoInvalid', { number: 3, ...params }, FALLBACK);

    it('shows the text of the reason', () => {
      const text = reasonOf({
        detail: 'too many pixels',
        reasonKey: 'image.tooManyPixels',
        reasonParams: { maxMegapixels: 60 },
      });

      expect(text).toContain('3');
      expect(text).toContain(
        localizeError('image.tooManyPixels', { maxMegapixels: 60 }, 'not used'),
      );
      expect(text).not.toContain('too many pixels');
    });

    it.each<[string, ErrorParams]>([
      ['no key', {}],
      ['an unknown key', { reasonKey: 'unknown.key' }],
      ['a wrong key type', { reasonKey: 5 }],
      ['missing params of the reason', { reasonKey: 'image.tooManyPixels' }],
      ['wrong params of the reason', { reasonKey: 'image.tooManyPixels', reasonParams: 'x' }],
    ])('shows the English detail for %s', (_name, params) => {
      const text = reasonOf({ detail: 'too many pixels', ...params });

      expect(text).not.toBe(FALLBACK);
      expect(text).toContain('too many pixels');
    });

    it('gives the English text of the server without a detail', () => {
      expect(reasonOf({ reasonKey: 'unknown.key' })).toBe(FALLBACK);
    });
  });
});

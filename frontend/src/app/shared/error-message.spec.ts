import { HttpErrorResponse } from '@angular/common/http';
import { errorMessage } from './error-message';
import { localizeError } from './error-texts';

const httpError = (error: unknown, status = 400) => new HttpErrorResponse({ status, error });
const FALLBACK = 'Saving failed';

describe('errorMessage', () => {
  it('prefers the text of the key to the English text and the fallback', () => {
    const error = httpError({
      errorKey: 'auth.passwordTooShort',
      msg: 'too short',
      params: { min: 8 },
    });

    expect(errorMessage(error, FALLBACK)).toBe(
      localizeError('auth.passwordTooShort', { min: 8 }, 'not used'),
    );
  });

  it.each([
    ['an unknown key', { errorKey: 'new.key', msg: 'English' }],
    ['no key', { msg: 'English' }],
    ['a wrong key type', { errorKey: 7, msg: 'English' }],
    ['missing params', { errorKey: 'auth.passwordTooShort', msg: 'English' }],
    [
      'params of the wrong type',
      { errorKey: 'auth.passwordTooShort', msg: 'English', params: [8] },
    ],
  ])('uses the English text of the server for %s', (_name, body) => {
    expect(errorMessage(httpError(body), FALLBACK)).toBe('English');
  });

  it.each([
    ['an HTML page', '<html>502</html>'],
    ['no body', null],
    ['an empty object', {}],
    ['a body without an English text', { errorKey: 'auth.passwordTooShort', params: { min: 8 } }],
    ['an empty English text', { errorKey: 'notFound', msg: '' }],
    ['a wrong type of the English text', { errorKey: 'notFound', msg: 5 }],
  ])('uses the fallback for %s', (_name, body) => {
    expect(errorMessage(httpError(body, 502), FALLBACK)).toBe(FALLBACK);
  });

  it('reports a missing connection, not the fallback', () => {
    const text = errorMessage(httpError(new ProgressEvent('error'), 0), FALLBACK);

    expect(text).not.toBe(FALLBACK);
    expect(text).not.toBe(errorMessage(undefined));
    expect(text).not.toBe('');
  });

  it.each([new Error('internal detail'), 'text', null, undefined])(
    'uses the fallback for the other error %s, or a generic text',
    (error) => {
      expect(errorMessage(error, FALLBACK)).toBe(FALLBACK);
      const generic = errorMessage(error);
      expect(generic).not.toBe('');
      expect(generic).not.toContain('internal detail');
    },
  );
});

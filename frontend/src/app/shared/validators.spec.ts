import { FormControl, FormGroup, ValidatorFn } from '@angular/forms';
import { COLLAGE_NAME_MAX_LENGTH } from '../core/models/collage';
import {
  collageNameValidators,
  httpUrlRules,
  limitValidators,
  matchesPassword,
  passwordRules,
  requiredText,
  storageLimitRules,
  USERNAME_MAX_CHARS,
} from './validators';

/** Error keys of `value`, `[]` = valid. */
function errors(rules: ValidatorFn | ValidatorFn[], value: unknown): string[] {
  return Object.keys(new FormControl(value, rules).errors ?? {});
}

describe('passwordRules', () => {
  // Server: at least 8 characters (runes), at most 72 bytes (UTF-8).
  it.each([
    ['7 characters', 'a'.repeat(7), ['tooShort']],
    ['8 characters', 'a'.repeat(8), []],
    ['72 bytes', 'a'.repeat(72), []],
    ['73 bytes', 'a'.repeat(73), ['tooLong']],
    ['7 emoji (14 UTF-16 units)', '😀'.repeat(7), ['tooShort']],
    ['8 emoji (32 bytes)', '😀'.repeat(8), []],
    ['18 emoji (72 bytes)', '😀'.repeat(18), []],
    ['19 emoji (76 bytes)', '😀'.repeat(19), ['tooLong']],
    ['36 umlauts (72 bytes)', 'ü'.repeat(36), []],
    ['37 umlauts (74 bytes)', 'ü'.repeat(37), ['tooLong']],
    ['8 spaces: the server does not trim a password', ' '.repeat(8), []],
    ['an empty value: the job of Validators.required', '', []],
  ])('checks %s', (_name, value, expected) => {
    expect(errors(passwordRules, value)).toEqual(expected);
  });
});

describe('matchesPassword', () => {
  function repeatErrors(password: string, repeat: string): unknown {
    const group = new FormGroup({
      password: new FormControl(password),
      repeat: new FormControl(repeat, matchesPassword('password')),
    });
    // The first check of a control runs before it has a parent.
    group.controls.repeat.updateValueAndValidity();
    return group.controls.repeat.errors;
  }

  it('accepts the same text and two empty fields', () => {
    expect(repeatErrors('Secret 1', 'Secret 1')).toBeNull();
    expect(repeatErrors('', '')).toBeNull();
  });

  it.each([
    ['secret', 'Secret'],
    ['secret', 'secret '],
    ['secret', ''],
    ['', 'secret'],
  ])('refuses "%s" and "%s"', (password, repeat) => {
    expect(repeatErrors(password, repeat)).toEqual({ mismatch: true });
  });
});

describe('requiredText', () => {
  it.each([
    ['an empty text', '', ['required']],
    ['only spaces and line breaks', ' \t\n\u00a0', ['required']],
    ['no value', null, ['required']],
    ['the limit', 'a'.repeat(5), []],
    ['the limit and spaces around', `  ${'a'.repeat(5)}  `, []],
    ['the limit + 1', 'a'.repeat(6), ['tooLong']],
    ['emoji at the limit', '😀'.repeat(5), []],
    ['emoji at the limit + 1', '😀'.repeat(6), ['tooLong']],
  ])('checks %s', (_name, value, expected) => {
    expect(errors(requiredText(5), value)).toEqual(expected);
  });

  it('has the username limit of the server', () => {
    // maxUsernameLen in backend/internal/auth/password.go
    expect(USERNAME_MAX_CHARS).toBe(64);
  });
});

describe('collageNameValidators', () => {
  const rules = collageNameValidators(COLLAGE_NAME_MAX_LENGTH);

  // Server: trimmed, 1 to 200 characters (runes).
  it.each([
    ['200 letters', 'a'.repeat(200)],
    ['101 emoji (202 UTF-16 units)', '😀'.repeat(101)],
    ['200 emoji', '😀'.repeat(200)],
    ['200 letters and spaces around', ` ${'a'.repeat(200)} `],
  ])('accepts %s', (_name, value) => {
    expect(errors(rules, value)).toEqual([]);
  });

  it.each([
    ['201 letters', 'a'.repeat(201)],
    ['201 emoji', '😀'.repeat(201)],
  ])('refuses %s', (_name, value) => {
    expect(errors(rules, value)).not.toEqual([]);
  });

  it.each(['', '   ', '\n'])('reports the blank name %j as missing', (value) => {
    expect(errors(rules, value)).toEqual(['required']);
  });
});

describe('limitValidators', () => {
  const limits = { min: 1, max: 20, step: 1 };

  it.each([
    [1, []],
    [20, []],
    [2.5, []],
    [0.99, ['min']],
    [20.01, ['max']],
    [-5, ['min']],
    [Infinity, ['max']],
    [null, ['required']],
    ['', ['required']],
  ])('checks %s', (value, expected) => {
    expect(errors(limitValidators(limits), value)).toEqual(expected);
  });

  it('accepts 0 if it is in the range', () => {
    expect(errors(limitValidators({ min: 0, max: 5, step: 1 }), 0)).toEqual([]);
  });

  it('refuses decimals for whole numbers', () => {
    const rules = limitValidators({ ...limits, integer: true });

    expect(errors(rules, 3)).toEqual([]);
    expect(errors(rules, 3.5)).toEqual(['integer']);
  });

  it('accepts no value, but no wrong value, if the field is optional', () => {
    const rules = limitValidators({ ...limits, integer: true }, { optional: true });

    expect(errors(rules, null)).toEqual([]);
    expect(errors(rules, 0)).toEqual(['min']);
    expect(errors(rules, 1.5)).toEqual(['integer']);
  });
});

describe('httpUrlRules', () => {
  it.each([
    'http://nas.local',
    'https://immich.example.com:2283/path?x=1#y',
    'HTTPS://EXAMPLE.COM',
    'http://192.168.1.2',
    'http://[::1]:5000',
  ])('accepts %s', (value) => {
    expect(errors(httpUrlRules, value)).toEqual([]);
  });

  it.each([
    'immich.example.com',
    '//example.com',
    'ftp://example.com',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'javascript:alert("http://x")',
    'data:text/html,http://x',
    'http://',
    'http:///path',
    'http://?q',
    'http:/example.com',
    'http://exa mple.com',
    ' http://example.com',
    'http://example.com\njavascript:alert(1)',
    'javascript:alert(1)\nhttp://example.com',
  ])('refuses %j', (value) => {
    expect(errors(httpUrlRules, value)).toEqual(['pattern']);
  });

  it('reports a missing URL', () => {
    expect(errors(httpUrlRules, '')).toEqual(['required']);
  });
});

describe('storageLimitRules', () => {
  it.each([
    [0, []],
    [0.5, []],
    [-0.01, ['min']],
    [null, ['required']],
  ])('checks %s', (value, expected) => {
    expect(errors(storageLimitRules, value)).toEqual(expected);
  });
});

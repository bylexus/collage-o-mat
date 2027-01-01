import { FakePublicKeyCredential, stubWebAuthn } from '../../testing/webauthn';
import {
  createPasskeyCredential,
  getPasskeyAssertion,
  isAlreadyRegisteredError,
  isWebAuthnSupported,
} from './webauthn';

describe('isWebAuthnSupported', () => {
  it('is true if the API and its JSON helpers exist', () => {
    stubWebAuthn();
    expect(isWebAuthnSupported()).toBe(true);
  });

  const noop = () => undefined;
  const json = { parseCreationOptionsFromJSON: noop, parseRequestOptionsFromJSON: noop };
  const credentials = { create: noop, get: noop };

  it.each<[string, unknown, unknown]>([
    ['PublicKeyCredential', undefined, { credentials }],
    [
      'the JSON helper for a new passkey',
      Object.assign(() => undefined, { ...json, parseCreationOptionsFromJSON: undefined }),
      { credentials },
    ],
    [
      'the JSON helper for the sign-in',
      Object.assign(() => undefined, { ...json, parseRequestOptionsFromJSON: undefined }),
      { credentials },
    ],
    // No `credentials`: e.g. a page without HTTPS.
    ['navigator.credentials', Object.assign(() => undefined, json), {}],
    ['create', Object.assign(() => undefined, json), { credentials: { get: noop } }],
    ['get', Object.assign(() => undefined, json), { credentials: { create: noop } }],
  ])('is false without %s', (_name, publicKeyCredential, navigator) => {
    vi.stubGlobal('PublicKeyCredential', publicKeyCredential);
    vi.stubGlobal('navigator', navigator);

    expect(isWebAuthnSupported()).toBe(false);
  });
});

describe.each([
  {
    name: 'createPasskeyCredential',
    method: 'create' as const,
    run: () => createPasskeyCredential({ challenge: 'x' } as never),
    parsed: { publicKey: { parsedCreate: { challenge: 'x' } } },
  },
  {
    name: 'getPasskeyAssertion',
    method: 'get' as const,
    run: () => getPasskeyAssertion({ challenge: 'x' } as never),
    parsed: { publicKey: { parsedGet: { challenge: 'x' } } },
  },
])('$name', ({ method, run, parsed }) => {
  it('gives the JSON of the credential', async () => {
    const api = stubWebAuthn();
    api[method].mockResolvedValue(new FakePublicKeyCredential({ id: 'key-1' }));

    expect(await run()).toEqual({ id: 'key-1' });
    expect(api[method]).toHaveBeenCalledTimes(1);
    expect(api[method]).toHaveBeenCalledWith(parsed);
  });

  // The browser reports a timeout also as NotAllowedError.
  it.each(['NotAllowedError', 'AbortError'])('gives null for %s', async (errorName) => {
    stubWebAuthn()[method].mockRejectedValue(new DOMException('stopped', errorName));

    expect(await run()).toBeNull();
  });

  it.each([
    new DOMException('exists', 'InvalidStateError'),
    new DOMException('wrong site', 'SecurityError'),
    new TypeError('bad options'),
    // Same name, but no error of the browser dialog.
    Object.assign(new Error('other'), { name: 'NotAllowedError' }),
  ])('throws the other error %s', async (error) => {
    stubWebAuthn()[method].mockRejectedValue(error);

    await expect(run()).rejects.toBe(error);
  });

  it('gives null without a public key credential', async () => {
    const api = stubWebAuthn();
    api[method].mockResolvedValueOnce(null).mockResolvedValueOnce({ type: 'password' });

    expect(await run()).toBeNull();
    expect(await run()).toBeNull();
  });
});

describe('isAlreadyRegisteredError', () => {
  it('is true only for the InvalidStateError of the browser', () => {
    expect(isAlreadyRegisteredError(new DOMException('', 'InvalidStateError'))).toBe(true);
    expect(isAlreadyRegisteredError(new DOMException('', 'NotAllowedError'))).toBe(false);
    expect(isAlreadyRegisteredError(new Error('InvalidStateError'))).toBe(false);
    expect(isAlreadyRegisteredError(null)).toBe(false);
  });
});

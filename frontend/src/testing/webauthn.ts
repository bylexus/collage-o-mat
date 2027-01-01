/** Fake of the WebAuthn browser API, which jsdom does not have. Not part of the app build. */
import { vi } from 'vitest';

/** Replaces `PublicKeyCredential`; `json` is the result of `toJSON()`. */
export class FakePublicKeyCredential {
  static parseCreationOptionsFromJSON = (options: unknown): unknown => ({ parsedCreate: options });
  static parseRequestOptionsFromJSON = (options: unknown): unknown => ({ parsedGet: options });

  constructor(private readonly json: unknown) {}

  toJSON(): unknown {
    return this.json;
  }
}

/**
 * Installs the fake API. `create` and `get` are the mocks of `navigator.credentials`. The setup file
 * removes the API after the test.
 */
export function stubWebAuthn() {
  const create = vi.fn<(options: unknown) => Promise<unknown>>();
  const get = vi.fn<(options: unknown) => Promise<unknown>>();
  vi.stubGlobal('PublicKeyCredential', FakePublicKeyCredential);
  vi.stubGlobal('navigator', { credentials: { create, get } });
  return { create, get };
}

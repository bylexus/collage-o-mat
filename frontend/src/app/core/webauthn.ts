/**
 * Small wrapper around the WebAuthn browser API (`navigator.credentials`). It uses the JSON helpers
 * of the browser (`PublicKeyCredential.parseCreationOptionsFromJSON`,
 * `PublicKeyCredential.parseRequestOptionsFromJSON`, `credential.toJSON()`), so the server options
 * and responses go through as JSON without a library.
 */

/**
 * True if the browser supports passkeys with the JSON helpers that this app needs. Without them the
 * UI shows a hint instead of the passkey actions.
 */
export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential === 'function' &&
    typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function' &&
    typeof navigator.credentials?.create === 'function' &&
    typeof navigator.credentials?.get === 'function'
  );
}

/**
 * Creates a new passkey with the server options (`navigator.credentials.create()`). Resolves the
 * JSON of the new credential for the finish request, or `null` if the user cancelled (or the
 * browser timed out). Other errors are thrown, e.g. a `DOMException` `InvalidStateError` if the
 * authenticator already has a passkey of the user (see `isAlreadyRegisteredError`).
 */
export async function createPasskeyCredential(
  options: PublicKeyCredentialCreationOptionsJSON,
): Promise<RegistrationResponseJSON | null> {
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
    });
  } catch (err) {
    if (isCancelError(err)) {
      return null;
    }
    throw err;
  }
  if (!(credential instanceof PublicKeyCredential)) {
    return null;
  }
  return credential.toJSON() as RegistrationResponseJSON;
}

/**
 * Signs in with a passkey with the server options (`navigator.credentials.get()`). Resolves the
 * JSON of the assertion for the finish request, or `null` if the user cancelled (or the browser
 * timed out). Other errors are thrown.
 */
export async function getPasskeyAssertion(
  options: PublicKeyCredentialRequestOptionsJSON,
): Promise<AuthenticationResponseJSON | null> {
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
    });
  } catch (err) {
    if (isCancelError(err)) {
      return null;
    }
    throw err;
  }
  if (!(credential instanceof PublicKeyCredential)) {
    return null;
  }
  return credential.toJSON() as AuthenticationResponseJSON;
}

/**
 * True for the errors of a cancelled ceremony: the user closed the browser dialog, the timeout
 * passed or the request was aborted (`NotAllowedError`, `AbortError`).
 */
export function isCancelError(err: unknown): boolean {
  return (
    err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')
  );
}

/**
 * True if `navigator.credentials.create()` failed because the authenticator already has a passkey
 * of the user (one of `excludeCredentials`).
 */
export function isAlreadyRegisteredError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'InvalidStateError';
}

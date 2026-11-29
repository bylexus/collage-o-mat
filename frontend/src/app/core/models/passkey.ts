/** Max length of a passkey name in characters (code points), same as the server. */
export const PASSKEY_NAME_MAX_LENGTH = 64;

/** Passkey of the logged-in user (`/api/profile/passkeys`). */
export interface Passkey {
  id: number;
  name: string;
  /** Creation time (RFC 3339). */
  createdAt: string;
  /** Time of the last sign-in with the passkey (RFC 3339), `null` if never used. */
  lastUsedAt: string | null;
}

/** Answer of `POST /api/profile/passkeys/begin`. */
export interface PasskeyRegistrationStart {
  /** ID of the server-side ceremony; send it back in the finish request. */
  ceremonyId: string;
  /** Options for `navigator.credentials.create()` (the `publicKey` member, JSON form). */
  options: PublicKeyCredentialCreationOptionsJSON;
}

/** Answer of `POST /api/auth/passkey/begin`. */
export interface PasskeyLoginStart {
  /** ID of the server-side ceremony; send it back in the finish request. */
  ceremonyId: string;
  /** Options for `navigator.credentials.get()` (the `publicKey` member, JSON form). */
  options: PublicKeyCredentialRequestOptionsJSON;
}

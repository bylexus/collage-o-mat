import { Language } from '../i18n/languages';

/**
 * Mode of the backend: `server` (web app with login) or `desktop` (desktop app: one local user,
 * no login, no logout, no password, no passkeys).
 */
export type AppMode = 'server' | 'desktop';

/** Logged-in user as returned by `/api/auth/login`, `/api/auth/me` and the avatar endpoints. */
export interface User {
  id: number;
  username: string;
  isAdmin: boolean;
  /** Creation time of the account (RFC 3339). */
  createdAt: string;
  /** Version of the avatar (unix ms of its last change), `null` if the user has no avatar. */
  avatarVersion: number | null;
  /** Own UI language setting (`en`, `de`); `null` = browser default. */
  language: Language | null;
  /** `true` in the passkey-only mode: no password sign-in and no password change. */
  passwordLoginDisabled: boolean;
  /** Mode of the backend (same for all users of one backend). */
  appMode: AppMode;
}

/** Photo storage of the logged-in user (`/api/profile/storage`). */
export interface StorageUsage {
  /** Sum of the stored photo file sizes, in bytes. */
  usedBytes: number;
  /** Limit that applies, in bytes; 0 = unlimited. */
  limitBytes: number;
}

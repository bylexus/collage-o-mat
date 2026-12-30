import { InjectionToken } from '@angular/core';
import { User } from './models/user';

/**
 * Signed-in user from the `/api/auth/me` call in `main.ts` before bootstrap (`null` = not signed
 * in). `main.ts` always provides it; `AuthService` starts with it.
 */
export const INITIAL_USER = new InjectionToken<User | null>('INITIAL_USER');

/**
 * Loads the user of the session cookie with a plain `fetch` (runs before Angular starts, so no
 * `HttpClient` and no interceptor). 401 or any other error → `null` (not signed in).
 */
export async function fetchInitialUser(): Promise<User | null> {
  try {
    const res = await fetch('/api/auth/me', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      if (res.status !== 401) {
        console.error('Failed to load current user', res.status);
      }
      return null;
    }
    return (await res.json()) as User;
  } catch (err) {
    console.error('Failed to load current user', err);
    return null;
  }
}

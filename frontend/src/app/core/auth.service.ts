import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthApi } from './api/auth.api';
import { INITIAL_USER } from './initial-user';
import { User } from './models/user';
import { getPasskeyAssertion } from './webauthn';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(AuthApi);
  private readonly user = signal<User | null>(inject(INITIAL_USER));

  readonly currentUser = this.user.asReadonly();
  readonly isLoggedIn = computed(() => this.user() !== null);
  /** True in the desktop app: no logout, no password and no passkeys. */
  readonly isDesktop = computed(() => this.user()?.appMode === 'desktop');

  /**
   * Throws the `HttpErrorResponse` on failure (401 = wrong credentials). The caller reloads the
   * page after success, so that the UI language of the user is applied.
   */
  async login(username: string, password: string): Promise<User> {
    const user = await firstValueFrom(this.api.login(username, password));
    this.user.set(user);
    return user;
  }

  /**
   * Signs in with a passkey: starts the ceremony on the server, asks the browser for the passkey
   * and sends the assertion. `username` (optional, the typed username) must be the owner of the
   * passkey. Resolves `null` if the user cancelled the browser dialog. Throws the
   * `HttpErrorResponse` on failure (401 `auth.passkeyFailed`, 429 `auth.loginBlocked`). The caller
   * reloads the page after success, like after `login`.
   */
  async loginWithPasskey(username?: string): Promise<User | null> {
    const start = await firstValueFrom(this.api.beginPasskeyLogin());
    const credential = await getPasskeyAssertion(start.options);
    if (credential === null) {
      return null;
    }
    const user = await firstValueFrom(
      this.api.finishPasskeyLogin(start.ceremonyId, credential, username),
    );
    this.user.set(user);
    return user;
  }

  /**
   * Ends the session on the server. The local user is cleared also if the request fails. The
   * caller reloads the page to `/login` after it (browser language again).
   */
  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.api.logout());
    } finally {
      this.clearUser();
    }
  }

  /** Replaces the current user, e.g. with the DTO returned after an avatar change. */
  setUser(user: User): void {
    this.user.set(user);
  }

  /** Forgets the current user locally (e.g. after a 401 from the API). */
  clearUser(): void {
    this.user.set(null);
  }
}

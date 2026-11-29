import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { PasskeyLoginStart } from '../models/passkey';
import { User } from '../models/user';

/** HTTP calls of `/api/auth`. Holds no state (see `AuthService`). */
@Injectable({ providedIn: 'root' })
export class AuthApi {
  private readonly http = inject(HttpClient);

  /** Current user of the session cookie; fails with 401 without a valid session. */
  me(): Observable<User> {
    return this.http.get<User>('/api/auth/me');
  }

  /** Creates a session (sets the cookie); fails with 401 for wrong credentials. */
  login(username: string, password: string): Observable<User> {
    return this.http.post<User>('/api/auth/login', { username, password });
  }

  /** Starts a passkey login (no username needed). Returns the ceremony ID and the browser options. */
  beginPasskeyLogin(): Observable<PasskeyLoginStart> {
    return this.http.post<PasskeyLoginStart>('/api/auth/passkey/begin', {});
  }

  /**
   * Sends the passkey assertion (`PublicKeyCredential.toJSON()`) of the ceremony and creates a
   * session (sets the cookie). `username` (optional) must be the owner of the passkey. Fails with
   * 401 `auth.passkeyFailed` or 429 `auth.loginBlocked`.
   */
  finishPasskeyLogin(
    ceremonyId: string,
    credential: AuthenticationResponseJSON,
    username?: string,
  ): Observable<User> {
    return this.http.post<User>('/api/auth/passkey/finish', { ceremonyId, username, credential });
  }

  /** Deletes the session and clears the cookie. */
  logout(): Observable<void> {
    return this.http.post<void>('/api/auth/logout', {});
  }
}

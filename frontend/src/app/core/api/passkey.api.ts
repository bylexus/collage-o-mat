import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { Passkey, PasskeyRegistrationStart } from '../models/passkey';
import { User } from '../models/user';

/**
 * HTTP calls of `/api/profile/passkeys` (own passkeys: list, register, delete) and
 * `/api/profile/passkey-only`. Holds no state.
 */
@Injectable({ providedIn: 'root' })
export class PasskeyApi {
  private readonly http = inject(HttpClient);

  /** Own passkeys, oldest first. */
  list(): Observable<Passkey[]> {
    return this.http.get<Passkey[]>('/api/profile/passkeys');
  }

  /**
   * Starts the registration of a passkey with the name (trimmed, 1 to 64 characters; else 400
   * `passkey.nameInvalid`). Returns the ceremony ID and the options for the browser.
   */
  beginRegistration(name: string): Observable<PasskeyRegistrationStart> {
    return this.http.post<PasskeyRegistrationStart>('/api/profile/passkeys/begin', { name });
  }

  /**
   * Sends the new credential (`PublicKeyCredential.toJSON()`) of the ceremony. Returns the stored
   * passkey. Fails with 400 (`passkey.ceremonyExpired`, `passkey.registrationFailed`) or 409
   * (`passkey.duplicate`).
   */
  finishRegistration(
    ceremonyId: string,
    credential: RegistrationResponseJSON,
  ): Observable<Passkey> {
    return this.http.post<Passkey>('/api/profile/passkeys/finish', { ceremonyId, credential });
  }

  /**
   * Deletes an own passkey (404 for an unknown passkey, 409 `passkey.lastPasskey` for the last
   * passkey in the passkey-only mode).
   */
  delete(id: number): Observable<void> {
    return this.http.delete<void>(`/api/profile/passkeys/${id}`);
  }

  /**
   * Turns the passkey-only mode on with the current password. Returns the updated user. Fails with
   * 400 (`auth.wrongCurrentPassword`), 409 (`passkey.noPasskey`) or 429 (too many failed attempts).
   */
  enablePasskeyOnly(currentPassword: string): Observable<User> {
    return this.http.put<User>('/api/profile/passkey-only', { enabled: true, currentPassword });
  }

  /**
   * Turns the passkey-only mode off with a new password. Returns the updated user. Other sessions of
   * the user end. Fails with 400 (password rules) or 409 (`auth.passwordLoginEnabled`).
   */
  disablePasskeyOnly(newPassword: string): Observable<User> {
    return this.http.put<User>('/api/profile/passkey-only', { enabled: false, newPassword });
  }
}

import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { user } from '../../testing/builders';
import { settle } from '../../testing/helpers';
import { FakePublicKeyCredential, stubWebAuthn } from '../../testing/webauthn';
import { AuthService } from './auth.service';
import { INITIAL_USER } from './initial-user';
import { User } from './models/user';

function setup(initial: User | null = null) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: INITIAL_USER, useValue: initial },
    ],
  });
  return {
    auth: TestBed.inject(AuthService),
    backend: TestBed.inject(HttpTestingController),
  };
}

const unauthorized = { status: 401, statusText: 'Unauthorized' };

describe('AuthService', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('starts with the user that was loaded before the start of the app', () => {
    const initial = user({ username: 'eva' });
    const { auth } = setup(initial);

    expect(auth.currentUser()).toEqual(initial);
    expect(auth.isLoggedIn()).toBe(true);
  });

  it('is signed out without a start user', () => {
    const { auth } = setup(null);

    expect(auth.currentUser()).toBeNull();
    expect(auth.isLoggedIn()).toBe(false);
    expect(auth.isDesktop()).toBe(false);
  });

  it('knows the desktop mode from the user', () => {
    const { auth } = setup(user({ appMode: 'desktop' }));
    expect(auth.isDesktop()).toBe(true);

    auth.setUser(user({ appMode: 'server' }));
    expect(auth.isDesktop()).toBe(false);
  });

  describe('login', () => {
    it('sends the credentials and sets the user', async () => {
      const { auth, backend } = setup();

      const result = auth.login('anna', ' secret ');
      const request = backend.expectOne({ method: 'POST', url: '/api/auth/login' });
      expect(request.request.body).toEqual({ username: 'anna', password: ' secret ' });
      expect(auth.isLoggedIn()).toBe(false);
      request.flush(user());

      expect(await result).toEqual(user());
      expect(auth.currentUser()).toEqual(user());
    });

    it.each([401, 429, 500])('throws and stays signed out for the status %d', async (status) => {
      const { auth, backend } = setup();

      const result = auth.login('anna', 'wrong');
      backend.expectOne('/api/auth/login').flush(null, { status, statusText: 'Error' });

      await expect(result).rejects.toMatchObject({ status });
      expect(auth.currentUser()).toBeNull();
    });
  });

  describe('loginWithPasskey', () => {
    const start = { ceremonyId: 'ceremony-1', options: { challenge: 'abc' } };

    it('signs the server challenge and sets the user', async () => {
      const { get } = stubWebAuthn();
      get.mockResolvedValue(new FakePublicKeyCredential({ id: 'key-1' }));
      const { auth, backend } = setup();

      const result = auth.loginWithPasskey('anna');
      backend.expectOne({ method: 'POST', url: '/api/auth/passkey/begin' }).flush(start);
      await settle();
      const finish = backend.expectOne({ method: 'POST', url: '/api/auth/passkey/finish' });
      expect(finish.request.body).toEqual({
        ceremonyId: 'ceremony-1',
        username: 'anna',
        credential: { id: 'key-1' },
      });
      finish.flush(user());

      expect(await result).toEqual(user());
      expect(auth.currentUser()).toEqual(user());
      expect(get).toHaveBeenCalledWith({ publicKey: { parsedGet: start.options } });
    });

    it('sends no username without a typed one', async () => {
      stubWebAuthn().get.mockResolvedValue(new FakePublicKeyCredential({ id: 'key-1' }));
      const { auth, backend } = setup();

      const result = auth.loginWithPasskey();
      backend.expectOne('/api/auth/passkey/begin').flush(start);
      await settle();
      const finish = backend.expectOne('/api/auth/passkey/finish');
      expect(JSON.parse(JSON.stringify(finish.request.body))).not.toHaveProperty('username');
      finish.flush(user());
      await result;
    });

    it('gives null and sends no finish request after a cancel', async () => {
      stubWebAuthn().get.mockRejectedValue(new DOMException('cancelled', 'NotAllowedError'));
      const { auth, backend } = setup();

      const result = auth.loginWithPasskey('anna');
      backend.expectOne('/api/auth/passkey/begin').flush(start);

      expect(await result).toBeNull();
      backend.expectNone('/api/auth/passkey/finish');
      expect(auth.currentUser()).toBeNull();
    });

    it('does not ask the browser if the start fails', async () => {
      const { get } = stubWebAuthn();
      const { auth, backend } = setup();

      const result = auth.loginWithPasskey();
      backend
        .expectOne('/api/auth/passkey/begin')
        .flush(null, { status: 429, statusText: 'Too Many Requests' });

      await expect(result).rejects.toMatchObject({ status: 429 });
      expect(get).not.toHaveBeenCalled();
      expect(auth.currentUser()).toBeNull();
    });

    it('throws and stays signed out if the server refuses the passkey', async () => {
      stubWebAuthn().get.mockResolvedValue(new FakePublicKeyCredential({ id: 'key-1' }));
      const { auth, backend } = setup();

      const result = auth.loginWithPasskey();
      backend.expectOne('/api/auth/passkey/begin').flush(start);
      await settle();
      backend.expectOne('/api/auth/passkey/finish').flush(null, unauthorized);

      await expect(result).rejects.toMatchObject({ status: 401 });
      expect(auth.currentUser()).toBeNull();
    });
  });

  describe('logout', () => {
    it('ends the session and clears the user', async () => {
      const { auth, backend } = setup(user());

      const result = auth.logout();
      backend.expectOne({ method: 'POST', url: '/api/auth/logout' }).flush(null);
      await result;

      expect(auth.currentUser()).toBeNull();
    });

    it('clears the user also if the request fails', async () => {
      const { auth, backend } = setup(user());

      const result = auth.logout();
      backend.expectOne('/api/auth/logout').error(new ProgressEvent('error'));

      await expect(result).rejects.toMatchObject({ status: 0 });
      expect(auth.currentUser()).toBeNull();
      expect(auth.isLoggedIn()).toBe(false);
    });
  });
});

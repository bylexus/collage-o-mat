import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { user } from '../../testing/builders';
import type { AuthService } from './auth.service';

/**
 * The interceptor keeps in a module variable that the reload has started. Each test loads the
 * modules again, so it starts like a new page.
 */
async function setup(currentUrl = '/collages/5') {
  vi.resetModules();
  const { authInterceptor } = await import('./auth.interceptor');
  const { AuthService } = await import('./auth.service');
  const { INITIAL_USER } = await import('./initial-user');
  const assign = vi.fn();
  vi.stubGlobal('location', { assign });
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([authInterceptor])),
      provideHttpClientTesting(),
      { provide: Router, useValue: { url: currentUrl } },
      { provide: INITIAL_USER, useValue: user() },
    ],
  });
  const http = TestBed.inject(HttpClient);
  const backend = TestBed.inject(HttpTestingController);
  /** Sends a request that the server answers with `status`. Gives the status that the caller sees. */
  const fail = (url: string, status: number): unknown => {
    let seen: unknown;
    http.get(url).subscribe({
      next: () => (seen = 'success'),
      error: (err: { status?: number }) => (seen = err.status),
    });
    backend.expectOne(url).flush(null, { status, statusText: 'Error' });
    return seen;
  };
  const auth = TestBed.inject(AuthService as Type<AuthService>);
  return { assign, auth, backend, fail, http };
}

describe('authInterceptor', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('clears the user and reloads to the login page on a 401 of the API', async () => {
    const { assign, auth, fail } = await setup('/collages/5?a=1&b=x y#part');

    expect(fail('/api/collages/5', 401)).toBe(401);

    expect(auth.currentUser()).toBeNull();
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith(
      '/login?returnUrl=%2Fcollages%2F5%3Fa%3D1%26b%3Dx%20y%23part',
    );
  });

  it('reloads once if more than one request gets a 401', async () => {
    const { assign, backend, http } = await setup();
    const errors: number[] = [];
    for (const url of ['/api/a', '/api/b', '/api/c']) {
      http.get(url).subscribe({ error: (err: { status: number }) => errors.push(err.status) });
    }

    for (const url of ['/api/a', '/api/b', '/api/c']) {
      backend.expectOne(url).flush(null, { status: 401, statusText: 'Unauthorized' });
    }

    expect(errors).toEqual([401, 401, 401]);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it.each(['/api/auth/login', '/api/auth/passkey/finish', '/api/auth/logout'])(
    'only gives the error to the caller for a 401 of %s',
    async (url) => {
      const { assign, auth, fail } = await setup();

      expect(fail(url, 401)).toBe(401);

      expect(assign).not.toHaveBeenCalled();
      expect(auth.isLoggedIn()).toBe(true);
    },
  );

  it.each(['https://other.test/api/x', '/assets/file.json'])(
    'ignores a 401 of %s, which is not the API',
    async (url) => {
      const { assign, auth, fail } = await setup();

      expect(fail(url, 401)).toBe(401);

      expect(assign).not.toHaveBeenCalled();
      expect(auth.isLoggedIn()).toBe(true);
    },
  );

  it.each([400, 403, 404, 500])('keeps the user for the status %d', async (status) => {
    const { assign, auth, fail } = await setup();

    expect(fail('/api/collages', status)).toBe(status);

    expect(assign).not.toHaveBeenCalled();
    expect(auth.isLoggedIn()).toBe(true);
  });

  it('gives a network error to the caller and keeps the user', async () => {
    const { assign, auth, backend, http } = await setup();
    let status: number | undefined;
    http
      .get('/api/collages')
      .subscribe({ error: (err: { status: number }) => (status = err.status) });

    backend.expectOne('/api/collages').error(new ProgressEvent('error'));

    expect(status).toBe(0);
    expect(assign).not.toHaveBeenCalled();
    expect(auth.isLoggedIn()).toBe(true);
  });

  it.each(['/login', '/login?returnUrl=%2Fcollages'])(
    'does not reload while %s is shown',
    async (url) => {
      const { assign, auth, fail } = await setup(url);

      expect(fail('/api/collages', 401)).toBe(401);

      expect(assign).not.toHaveBeenCalled();
      expect(auth.currentUser()).toBeNull();
    },
  );

  it('does not change a successful response', async () => {
    const { assign, auth, backend, http } = await setup();
    let body: unknown;
    http.get('/api/collages').subscribe((value) => (body = value));

    backend.expectOne('/api/collages').flush([{ id: 1 }]);

    expect(body).toEqual([{ id: 1 }]);
    expect(assign).not.toHaveBeenCalled();
    expect(auth.isLoggedIn()).toBe(true);
  });
});

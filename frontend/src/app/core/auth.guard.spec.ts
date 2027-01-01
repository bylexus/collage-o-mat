import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  CanActivateFn,
  provideRouter,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { user } from '../../testing/builders';
import { adminGuard, authGuard, loginGuard } from './auth.guard';
import { INITIAL_USER } from './initial-user';
import { User } from './models/user';

/** Result of `guard` for a request of `url`: `true`, or the tree of the redirect. */
function run(guard: CanActivateFn, current: User | null, url = '/collages'): unknown {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: INITIAL_USER, useValue: current },
    ],
  });
  return TestBed.runInInjectionContext(() =>
    guard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
  );
}

describe('authGuard', () => {
  it('lets a signed-in user pass', () => {
    expect(run(authGuard, user())).toBe(true);
  });

  it('redirects a signed-out user to the login page with the requested URL', () => {
    const url = '/collages/5?tab=photos&x=a%20b#top';

    const tree = run(authGuard, null, url) as UrlTree;

    expect(tree).toBeInstanceOf(UrlTree);
    expect(tree.queryParams).toEqual({ returnUrl: url });
    // The URL is one encoded parameter: its own query and fragment do not become part of the login URL.
    const target = new URL(TestBed.inject(Router).serializeUrl(tree), 'http://app.test');
    expect(target.pathname).toBe('/login');
    expect(target.hash).toBe('');
    expect([...target.searchParams]).toEqual([['returnUrl', url]]);
  });
});

describe('loginGuard', () => {
  it('shows the login page to a signed-out user', () => {
    expect(run(loginGuard, null)).toBe(true);
  });

  it('redirects a signed-in user to the start page', () => {
    const tree = run(loginGuard, user()) as UrlTree;

    expect(tree).toBeInstanceOf(UrlTree);
    expect(tree.toString()).toBe('/');
  });
});

describe('adminGuard', () => {
  it('lets an admin pass', () => {
    expect(run(adminGuard, user({ isAdmin: true }))).toBe(true);
  });

  it.each([
    ['a user without admin rights', user({ isAdmin: false })],
    ['a signed-out user', null],
    ['a user without the admin flag', { ...user(), isAdmin: undefined } as unknown as User],
    ['a user with a wrong flag type', { ...user(), isAdmin: 'false' } as unknown as User],
  ])('redirects %s to the start page', (_name, current) => {
    const tree = run(adminGuard, current) as UrlTree;

    expect(tree).toBeInstanceOf(UrlTree);
    expect(tree.toString()).toBe('/');
  });
});

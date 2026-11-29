import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AuthService } from './auth.service';

/**
 * 401 from these URLs is an expected result, not an expired session (logout: the caller reloads
 * to `/login` anyway).
 */
const IGNORED_URLS = [
  '/api/auth/me',
  '/api/auth/login',
  '/api/auth/passkey/finish',
  '/api/auth/logout',
];

/** Set once a reload to the login page has started, so parallel 401s do not start more. */
let reloading = false;

/**
 * On 401 from the API (session missing/expired): clear the user and do a full page reload to
 * `/login?returnUrl=...`, so the new page load resolves the UI language again (browser language).
 * No reload while the login page is shown (it makes no session API calls; prevents a loop).
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return next(req).pipe(
    catchError((err: unknown) => {
      if (
        err instanceof HttpErrorResponse &&
        err.status === 401 &&
        req.url.startsWith('/api/') &&
        !IGNORED_URLS.includes(req.url)
      ) {
        auth.clearUser();
        const returnUrl = router.url;
        if (!reloading && !returnUrl.startsWith('/login')) {
          reloading = true;
          location.assign(`/login?returnUrl=${encodeURIComponent(returnUrl)}`);
        }
      }
      return throwError(() => err);
    }),
  );
};

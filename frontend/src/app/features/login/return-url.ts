/**
 * Target of the page load after a sign-in: `url` (query param `returnUrl`) if it is a path in this
 * app, else `/`. Everybody can write a login link, so a foreign target must never be accepted. The
 * browser reads some paths as another site (e.g. `//host`, `/\host`, `/<tab>/host`): the URL is
 * resolved like in `location.assign`, and its origin must be the origin of the app. The login page
 * itself is no target.
 */
export function safeReturnUrl(url: string | null): string {
  if (!url || !url.startsWith('/') || !URL.canParse(url, location.href)) {
    return '/';
  }
  const target = new URL(url, location.href);
  return target.origin === location.origin && !target.pathname.startsWith('/login') ? url : '/';
}

import { safeReturnUrl } from './return-url';

describe('safeReturnUrl', () => {
  it.each([
    '/',
    '/collages/5',
    '/collages/5?tab=photos&x=1#top',
    '/profile?next=https://other.test/',
    '/collages/M%C3%BCller%2Fx',
  ])('accepts the app path %s', (url) => {
    expect(safeReturnUrl(url)).toBe(url);
  });

  it.each([
    ['nothing', null],
    ['an empty text', ''],
    ['a relative path', 'collages/5'],
    ['a path with a space in front', ' /collages'],
    ['an absolute URL', 'https://evil.test/'],
    ['an absolute URL of the app', `${location.origin}/collages`],
    ['a scheme without slashes', 'https:evil.test'],
    ['a javascript URL', 'javascript:alert(1)'],
    ['a javascript URL with a tab', 'java\tscript:alert(1)'],
    ['a data URL', 'data:text/html,<script>alert(1)</script>'],
    ['a host without a scheme', '//evil.test/path'],
    ['a host after three slashes', '///evil.test'],
    ['a host after a backslash', '/\\evil.test'],
    ['a host after two backslashes', '\\\\evil.test'],
    ['a host after a slash and two backslashes', '/\\\\evil.test'],
    ['a host after a tab', '/\t/evil.test'],
    ['a host after a line feed', '/\n/evil.test'],
    ['a host after a carriage return', '/\r/evil.test'],
    ['a host after a tab and a backslash', '/\t\\evil.test'],
    ['a host with user info', '//app.test@evil.test/'],
    ['an invalid host', '//[evil'],
    ['the login page', '/login'],
    ['the login page with a query', '/login?returnUrl=%2Fcollages'],
    ['the login page behind a detour', '/collages/../login'],
  ])('gives the start page for %s', (_name, url) => {
    expect(safeReturnUrl(url)).toBe('/');
  });

  it('never gives a target on another origin', () => {
    // All texts of up to 4 parts that can have a special meaning at the start of a URL.
    const parts = ['/', '\\', '\t', '\n', '.', 'evil.test', '@', ':', '#', '?'];
    let urls = [''];
    for (let length = 1; length <= 4; length++) {
      urls = [...new Set([...urls, ...urls.flatMap((url) => parts.map((part) => url + part))])];
    }

    const foreign = urls.filter(
      (url) => new URL(safeReturnUrl(url), location.href).origin !== location.origin,
    );

    expect(urls.length).toBeGreaterThan(10_000);
    expect(foreign).toEqual([]);
  });
});

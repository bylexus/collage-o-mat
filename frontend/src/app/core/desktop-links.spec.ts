import { of, throwError } from 'rxjs';
import { DesktopApi } from './api/desktop.api';
import { openExternalLinksInBrowser } from './desktop-links';

describe('openExternalLinksInBrowser', () => {
  let openUrl: ReturnType<typeof vi.fn<DesktopApi['openUrl']>>;
  let remove: () => void;

  beforeEach(() => {
    openUrl = vi.fn<DesktopApi['openUrl']>(() => of(undefined));
    remove = openExternalLinksInBrowser(document, { openUrl } as Partial<DesktopApi> as DesktopApi);
  });

  afterEach(() => {
    remove();
    document.body.replaceChildren();
  });

  /** Puts `html` in the page and clicks on `selector`. True if the click was taken over. */
  function click(html: string, selector = 'a'): boolean {
    document.body.innerHTML = html;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    // jsdom cannot open a link: stop the default action after the listener of the app.
    const stop = (e: Event) => {
      taken = e.defaultPrevented;
      e.preventDefault();
    };
    let taken = false;
    window.addEventListener('click', stop, { once: true });
    document.querySelector(selector)!.dispatchEvent(event);
    return taken;
  }

  it.each([
    ['another site', 'https://other.test/a?b=1#c', 'https://other.test/a?b=1#c'],
    ['another port', 'http://localhost:9999/', 'http://localhost:9999/'],
    ['another scheme', `https://${location.host}/`, `https://${location.host}/`],
    ['a link without a scheme', '//other.test/x', 'http://other.test/x'],
  ])('opens %s in the system browser', (_name, href, url) => {
    expect(click(`<a href="${href}">x</a>`)).toBe(true);

    expect(openUrl).toHaveBeenCalledTimes(1);
    expect(openUrl).toHaveBeenCalledWith(url);
  });

  it('opens a link of the app with target _blank in the system browser', () => {
    expect(click('<a href="/about" target="_blank">x</a>')).toBe(true);

    expect(openUrl).toHaveBeenCalledWith(`${location.origin}/about`);
  });

  it('finds the link around the clicked element', () => {
    expect(click('<a href="https://other.test/"><span><b>x</b></span></a>', 'b')).toBe(true);

    expect(openUrl).toHaveBeenCalledWith('https://other.test/');
  });

  it.each([
    ['a link in the app', '<a href="/collages/5">x</a>'],
    ['a fragment link', '<a href="#top">x</a>'],
    ['an absolute link in the app', `<a href="${location.origin}/about">x</a>`],
    ['a link without an address', '<a>x</a>'],
    ['a mail link', '<a href="mailto:a@b.test">x</a>'],
    ['a mail link with _blank', '<a href="mailto:a@b.test" target="_blank">x</a>'],
    ['a javascript link', '<a href="javascript:alert(1)" target="_blank">x</a>'],
    ['a file link', '<a href="file:///etc/passwd" target="_blank">x</a>'],
    ['an invalid link', '<a href="https://[bad" target="_blank">x</a>'],
    ['another element', '<a role="none"></a><button>x</button>'],
  ])('leaves %s alone', (_name, html) => {
    expect(click(html, html.includes('button') ? 'button' : 'a')).toBe(false);

    expect(openUrl).not.toHaveBeenCalled();
  });

  it('leaves a click alone that is already handled', () => {
    document.body.innerHTML = '<a href="https://other.test/">x</a>';
    const link = document.querySelector('a')!;
    link.addEventListener('click', (event) => event.preventDefault());

    link.click();

    expect(openUrl).not.toHaveBeenCalled();
  });

  it('only logs an error of the request', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    openUrl.mockReturnValue(throwError(() => new Error('offline')));

    expect(click('<a href="https://other.test/">x</a>')).toBe(true);

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('stops after the listener is removed', () => {
    remove();

    expect(click('<a href="https://other.test/">x</a>')).toBe(false);
    expect(openUrl).not.toHaveBeenCalled();
  });
});

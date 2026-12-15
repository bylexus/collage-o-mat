import { DesktopApi } from './api/desktop.api';

/**
 * Absolute `http` / `https` URL that the desktop app must open in the system browser, or `null`.
 * Yes: another origin than the app, or `target="_blank"`. In-app links (router links, same origin
 * without `_blank`) give `null`.
 */
function externalUrl(link: HTMLAnchorElement): string | null {
  let url: URL;
  try {
    url = new URL(link.href, location.href);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }
  if (url.origin !== location.origin || link.target === '_blank') {
    return url.href;
  }
  return null;
}

/**
 * Desktop app only: the webview opens no new windows and cannot show other sites well, so a click
 * on an external link (see `externalUrl`) opens the URL in the system browser
 * (`POST /api/desktop/open-url`). One listener on `doc` covers all links, also future ones. Returns
 * the function that removes the listener.
 */
export function openExternalLinksInBrowser(doc: Document, api: DesktopApi): () => void {
  const listener = (event: MouseEvent): void => {
    if (event.defaultPrevented || !(event.target instanceof Element)) {
      return;
    }
    const link = event.target.closest('a');
    if (link === null) {
      return;
    }
    const url = externalUrl(link);
    if (url === null) {
      return;
    }
    event.preventDefault();
    api.openUrl(url).subscribe({
      error: (err: unknown) => console.warn('Opening the link in the system browser failed', err),
    });
  };
  doc.addEventListener('click', listener);
  return () => doc.removeEventListener('click', listener);
}

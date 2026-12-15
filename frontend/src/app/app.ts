import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { DesktopApi } from './core/api/desktop.api';
import { AuthService } from './core/auth.service';
import { openExternalLinksInBrowser } from './core/desktop-links';

/**
 * Root component. Renders the top-level route: the login page (own layout) or the
 * `AppShell` (toolbar layout) for all signed-in pages. In desktop mode it also sends clicks on
 * external links to the system browser (`openExternalLinksInBrowser`).
 */
@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: '<router-outlet />',
  styles: ':host { display: block; height: 100%; }',
})
export class App {
  constructor() {
    // The app mode is known at start (`INITIAL_USER`) and does not change without a page reload.
    if (inject(AuthService).isDesktop()) {
      const remove = openExternalLinksInBrowser(inject(DOCUMENT), inject(DesktopApi));
      inject(DestroyRef).onDestroy(remove);
    }
  }
}

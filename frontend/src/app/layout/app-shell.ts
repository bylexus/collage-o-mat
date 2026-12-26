import { NgTemplateOutlet } from '@angular/common';
import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { UserAvatar } from '../shared/user-avatar';
import { ToolbarSlots } from './toolbar-slots';

/** Base layout for all signed-in pages: main toolbar and the page content below it. */
@Component({
  selector: 'app-shell',
  imports: [
    NgTemplateOutlet,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatToolbarModule,
    MatButtonModule,
    MatDividerModule,
    MatIconModule,
    MatMenuModule,
    MatTooltipModule,
    UserAvatar,
  ],
  templateUrl: './app-shell.html',
  styleUrl: './app-shell.scss',
})
export class AppShell {
  protected readonly auth = inject(AuthService);
  /** Content of the current page left and right of the app title. */
  protected readonly slots = inject(ToolbarSlots);

  /** Ends the session, then a full page reload to `/login` (UI language = browser language). */
  protected async logout(): Promise<void> {
    try {
      await this.auth.logout();
    } catch (err) {
      console.error('Logout request failed', err);
    }
    location.assign('/login');
  }
}

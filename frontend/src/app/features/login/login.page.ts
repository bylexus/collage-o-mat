import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  ElementRef,
  inject,
  Injector,
  LOCALE_ID,
  signal,
  viewChild,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { isWebAuthnSupported } from '../../core/webauthn';
import { CopyrightNotice } from '../../shared/copyright-notice';
import { errorMessage } from '../../shared/error-message';

/** Login backdrop images in `public/`, each as `<name>.avif` and `<name>.webp`. */
const BACKDROP_IMAGES = [
  'login-screen',
  'login-screen-grid',
  'login-screen-heap',
  'login-screen-masonry',
];

/** Chosen once per app start (module load), so it stays the same during the session. */
const BACKDROP_IMAGE = BACKDROP_IMAGES[Math.floor(Math.random() * BACKDROP_IMAGES.length)];

/** Contact form of the landing page (separate app), per UI language. */
const REQUEST_LOGIN_URLS = {
  en: 'https://collageomat.alexi.ch/?contact=login#contact',
  de: 'https://collageomat.alexi.ch/de/?contact=login#contact',
};

/** Step of the login form: 1. username, 2. password or passkey. */
type LoginStep = 'username' | 'credentials';

/** The sign-in that is running: password or passkey. */
type LoginAction = 'password' | 'passkey';

/**
 * 2-step login: step 1 asks for the username ("Next" makes no server call) or signs in with a
 * passkey without a username; step 2 signs in with the password or with a passkey of the typed
 * user. After success the page reloads to the return URL.
 */
@Component({
  selector: 'app-login-page',
  imports: [
    CopyrightNotice,
    ReactiveFormsModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './login.page.html',
  styleUrl: './login.page.scss',
})
export class LoginPage {
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly usernameInput = viewChild<ElementRef<HTMLInputElement>>('usernameInput');
  private readonly passwordInput = viewChild<ElementRef<HTMLInputElement>>('passwordInput');

  /** Link "Request a login" in the UI language. */
  protected readonly requestLoginUrl = inject(LOCALE_ID).startsWith('de')
    ? REQUEST_LOGIN_URLS.de
    : REQUEST_LOGIN_URLS.en;
  protected readonly form = inject(NonNullableFormBuilder).group({
    username: ['', Validators.required],
    password: ['', Validators.required],
  });
  protected readonly backdrop = {
    avif: `url('/${BACKDROP_IMAGE}.avif')`,
    webp: `url('/${BACKDROP_IMAGE}.webp')`,
  };
  /** True if the browser supports passkeys; else the passkey buttons are hidden. */
  protected readonly passkeySupported = isWebAuthnSupported();
  protected readonly step = signal<LoginStep>('username');
  /** The running sign-in, or `null`. */
  protected readonly busy = signal<LoginAction | null>(null);
  protected readonly error = signal<string | null>(null);

  /** The typed username (trimmed), shown in step 2. */
  protected username(): string {
    return this.form.controls.username.getRawValue().trim();
  }

  /** Form submit: "Next" in step 1, "Sign in" (password) in step 2. */
  protected submit(): void {
    if (this.step() === 'username') {
      this.next();
    } else {
      void this.passwordLogin();
    }
  }

  /** Goes back to step 1; the typed username stays. */
  protected changeUsername(): void {
    if (this.busy()) {
      return;
    }
    this.error.set(null);
    this.form.controls.password.reset();
    this.step.set('username');
    this.focus(this.usernameInput);
  }

  /**
   * Signs in with a passkey. With `withUsername` (step 2) the typed username is sent and must be
   * the owner of the passkey; without it (step 1) any passkey of the site can be used.
   */
  protected async passkeyLogin(withUsername: boolean): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.start('passkey');
    try {
      const user = await this.auth.loginWithPasskey(withUsername ? this.username() : undefined);
      if (user === null) {
        // Cancelled in the browser dialog: no message.
        this.stop();
        return;
      }
      this.reloadToReturnUrl();
    } catch (err) {
      this.error.set(
        errorMessage(
          err,
          $localize`:@@login.errorPasskey:Passkey sign-in failed. Please try again or use your password.`,
        ),
      );
      this.stop();
    }
  }

  /** Step 1 → step 2 (no server call, so nothing tells if the username exists). */
  private next(): void {
    const username = this.form.controls.username;
    if (username.invalid || this.username() === '') {
      username.setErrors({ required: true });
      username.markAsTouched();
      return;
    }
    this.error.set(null);
    this.step.set('credentials');
    this.focus(this.passwordInput);
  }

  private async passwordLogin(): Promise<void> {
    const password = this.form.controls.password;
    if (password.invalid || this.busy()) {
      password.markAsTouched();
      return;
    }
    this.start('password');
    try {
      await this.auth.login(this.username(), password.getRawValue());
      this.reloadToReturnUrl();
    } catch (err) {
      this.error.set(
        err instanceof HttpErrorResponse && err.status === 401
          ? $localize`:@@login.errorInvalid:Invalid username or password`
          : errorMessage(
              err,
              $localize`:@@login.errorGeneric:Sign in failed. Please try again later.`,
            ),
      );
      this.stop();
      this.focus(this.passwordInput);
    }
  }

  private start(action: LoginAction): void {
    this.busy.set(action);
    this.error.set(null);
    this.form.disable();
  }

  private stop(): void {
    this.form.enable();
    this.busy.set(null);
  }

  /** Full page reload: the new page load applies the UI language of the user. */
  private reloadToReturnUrl(): void {
    location.assign(this.returnUrl());
  }

  /** Focuses the input after the next render (the input of a step is rendered on the switch). */
  private focus(input: () => ElementRef<HTMLInputElement> | undefined): void {
    afterNextRender(() => input()?.nativeElement.focus(), { injector: this.injector });
  }

  /** Only app-internal paths are accepted as return target. */
  private returnUrl(): string {
    const url = this.route.snapshot.queryParamMap.get('returnUrl');
    if (!url || !url.startsWith('/') || url.startsWith('//') || url.startsWith('/login')) {
      return '/';
    }
    return url;
  }
}

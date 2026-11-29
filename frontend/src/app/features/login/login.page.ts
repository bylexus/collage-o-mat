import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute } from '@angular/router';
import { AuthService } from '../../core/auth.service';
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

@Component({
  selector: 'app-login-page',
  imports: [
    CopyrightNotice,
    ReactiveFormsModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './login.page.html',
  styleUrl: './login.page.scss',
})
export class LoginPage {
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);

  protected readonly form = inject(NonNullableFormBuilder).group({
    username: ['', Validators.required],
    password: ['', Validators.required],
  });
  protected readonly backdrop = {
    avif: `url('/${BACKDROP_IMAGE}.avif')`,
    webp: `url('/${BACKDROP_IMAGE}.webp')`,
  };
  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async submit(): Promise<void> {
    if (this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      return;
    }
    const { username, password } = this.form.getRawValue();
    this.submitting.set(true);
    this.error.set(null);
    this.form.disable();
    try {
      await this.auth.login(username, password);
      // Full page reload: the new page load applies the UI language of the user.
      location.assign(this.returnUrl());
    } catch (err) {
      this.error.set(
        err instanceof HttpErrorResponse && err.status === 401
          ? $localize`:@@login.errorInvalid:Invalid username or password`
          : errorMessage(
              err,
              $localize`:@@login.errorGeneric:Sign in failed. Please try again later.`,
            ),
      );
      this.form.enable();
      this.submitting.set(false);
    }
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

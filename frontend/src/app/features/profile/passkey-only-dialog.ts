import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { errorMessage } from '../../shared/error-message';
import {
  matchesPassword,
  PASSWORD_MAX_BYTES,
  PASSWORD_MIN_CHARS,
  passwordRules,
} from '../../shared/password-validators';

/** Input of the passkey-only dialog. */
export interface PasskeyOnlyDialogData {
  /**
   * `true`: turn the passkey-only mode on (asks for the current password); `false`: turn it off
   * (asks for a new password and its repeat).
   */
  enable: boolean;
  /** Username of the logged-in user (hidden field for password managers). */
  username: string;
  /**
   * Saves the change (done by the page) with the current password (`enable`) or the new password.
   * A rejected promise keeps the dialog open and shows the error; on success the dialog closes with
   * `true`.
   */
  save: (password: string) => Promise<unknown>;
}

/**
 * Dialog to turn the passkey-only mode (sign in only with a passkey) on or off. On: the current
 * password confirms the change. Off: the user sets a new password. Closes with `true` on success,
 * `undefined` on cancel.
 */
@Component({
  selector: 'app-passkey-only-dialog',
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  template: `
    @if (data.enable) {
      <h2 mat-dialog-title i18n="@@profile.passkeys.only.enableTitle">
        Sign in only with a passkey?
      </h2>
    } @else {
      <h2 mat-dialog-title i18n="@@profile.passkeys.only.disableTitle">Turn on password sign-in</h2>
    }
    <form [formGroup]="form" (ngSubmit)="submit()">
      <mat-dialog-content class="fields">
        <!-- Hidden username field: helps password managers to assign the password. -->
        <input
          type="text"
          name="username"
          autocomplete="username"
          [value]="data.username"
          hidden
          readonly
        />
        @if (data.enable) {
          <p class="hint" i18n="@@profile.passkeys.only.enableHint">
            You can no longer sign in with your password. Keep your passkeys safe: if you lose all
            of them, an administrator must set a new password for you. Enter your current password
            to confirm.
          </p>
          <mat-form-field>
            <mat-label i18n="@@profile.passkeys.only.currentPassword">Current password</mat-label>
            <input
              matInput
              type="password"
              formControlName="currentPassword"
              autocomplete="current-password"
              cdkFocusInitial
              required
            />
            @if (form.controls.currentPassword.hasError('required')) {
              <mat-error i18n="@@profile.passkeys.only.currentRequired"
                >Current password is required</mat-error
              >
            }
          </mat-form-field>
        } @else {
          <p class="hint" i18n="@@profile.passkeys.only.disableHint">
            Set a new password to sign in with a password again. Your other sessions are signed out.
          </p>
          <mat-form-field>
            <mat-label i18n="@@profile.passkeys.only.newPassword">New password</mat-label>
            <input
              matInput
              type="password"
              formControlName="newPassword"
              autocomplete="new-password"
              cdkFocusInitial
              required
            />
            @if (form.controls.newPassword.hasError('required')) {
              <mat-error i18n="@@profile.passkeys.only.newRequired"
                >New password is required</mat-error
              >
            } @else if (form.controls.newPassword.hasError('tooShort')) {
              <mat-error i18n="@@profile.passkeys.only.tooShort"
                >The password must have at least {{ minChars }} characters</mat-error
              >
            } @else if (form.controls.newPassword.hasError('tooLong')) {
              <mat-error i18n="@@profile.passkeys.only.tooLong"
                >The password is too long (max. {{ maxBytes }} bytes)</mat-error
              >
            }
          </mat-form-field>
          <mat-form-field>
            <mat-label i18n="@@profile.passkeys.only.repeatPassword">Repeat new password</mat-label>
            <input
              matInput
              type="password"
              formControlName="repeatPassword"
              autocomplete="new-password"
              required
            />
            @if (form.controls.repeatPassword.hasError('required')) {
              <mat-error i18n="@@profile.passkeys.only.repeatRequired"
                >Please repeat the new password</mat-error
              >
            } @else if (form.controls.repeatPassword.hasError('mismatch')) {
              <mat-error i18n="@@profile.passkeys.only.mismatch"
                >The passwords do not match</mat-error
              >
            }
          </mat-form-field>
        }
        @if (error(); as message) {
          <p class="error" role="alert">{{ message }}</p>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button matButton type="button" mat-dialog-close [disabled]="saving()">
          <span i18n="@@profile.passkeys.only.cancel">Cancel</span>
        </button>
        <button matButton="filled" type="submit" [disabled]="saving()">
          @if (saving()) {
            <mat-spinner class="spinner" diameter="18" />
          }
          @if (data.enable) {
            <span i18n="@@profile.passkeys.only.enableSubmit">Turn off password sign-in</span>
          } @else {
            <span i18n="@@profile.passkeys.only.disableSubmit">Set password</span>
          }
        </button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .fields {
      display: flex;
      flex-direction: column;
    }

    .hint {
      margin: 0 0 16px;
      color: var(--mat-sys-on-surface-variant);
    }

    .error {
      margin: 0;
      color: var(--mat-sys-error);
    }

    .spinner {
      display: inline-block;
      margin-right: 8px;
      vertical-align: middle;
    }
  `,
})
export class PasskeyOnlyDialog {
  protected readonly data = inject<PasskeyOnlyDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<PasskeyOnlyDialog, boolean>>(MatDialogRef);

  protected readonly minChars = PASSWORD_MIN_CHARS;
  protected readonly maxBytes = PASSWORD_MAX_BYTES;
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = inject(NonNullableFormBuilder).group({
    currentPassword: ['', this.data.enable ? Validators.required : []],
    newPassword: ['', this.data.enable ? [] : [Validators.required, passwordRules]],
    repeatPassword: [
      '',
      this.data.enable ? [] : [Validators.required, matchesPassword('newPassword')],
    ],
  });

  constructor() {
    // The repeat check depends on the new password: check it again when the new password changes.
    this.form.controls.newPassword.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.form.controls.repeatPassword.updateValueAndValidity());
  }

  protected async submit(): Promise<void> {
    if (this.form.invalid || this.saving()) {
      this.form.markAllAsTouched();
      return;
    }
    const { currentPassword, newPassword } = this.form.getRawValue();
    this.setSaving(true);
    this.error.set(null);
    try {
      await this.data.save(this.data.enable ? currentPassword : newPassword);
      this.ref.close(true);
    } catch (err) {
      this.error.set(
        errorMessage(
          err,
          $localize`:@@profile.passkeys.only.error:Could not change the sign-in setting.`,
        ),
      );
      this.setSaving(false);
    }
  }

  private setSaving(saving: boolean): void {
    this.saving.set(saving);
    this.ref.disableClose = saving;
    if (saving) {
      this.form.disable();
    } else {
      this.form.enable();
    }
  }
}

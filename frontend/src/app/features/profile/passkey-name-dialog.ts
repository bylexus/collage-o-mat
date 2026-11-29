import { formatDate } from '@angular/common';
import { Component, inject, LOCALE_ID } from '@angular/core';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { PASSKEY_NAME_MAX_LENGTH } from '../../core/models/passkey';

/**
 * Asks for the name of a new passkey, prefilled with "Passkey <date>". Closes with the trimmed name,
 * or `undefined` on cancel.
 */
@Component({
  selector: 'app-passkey-name-dialog',
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
  ],
  template: `
    <h2 mat-dialog-title i18n="@@profile.passkeys.nameDialog.title">Add passkey</h2>
    <form [formGroup]="form" (ngSubmit)="submit()">
      <mat-dialog-content>
        <p class="hint" i18n="@@profile.passkeys.nameDialog.hint">
          Give the passkey a name, e.g. the device or password manager it is saved in.
        </p>
        <mat-form-field class="name-field">
          <mat-label i18n="@@profile.passkeys.nameDialog.label">Name</mat-label>
          <input
            matInput
            formControlName="name"
            autocomplete="off"
            [attr.maxlength]="maxLength"
            cdkFocusInitial
            required
          />
          @if (form.controls.name.hasError('required')) {
            <mat-error i18n="@@profile.passkeys.nameDialog.required">Name is required</mat-error>
          } @else if (form.controls.name.hasError('tooLong')) {
            <mat-error i18n="@@profile.passkeys.nameDialog.tooLong"
              >The name must have at most {{ maxLength }} characters</mat-error
            >
          }
        </mat-form-field>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button matButton type="button" mat-dialog-close>
          <span i18n="@@profile.passkeys.nameDialog.cancel">Cancel</span>
        </button>
        <button matButton="filled" type="submit">
          <span i18n="@@profile.passkeys.nameDialog.submit">Continue</span>
        </button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .hint {
      margin: 0 0 16px;
      color: var(--mat-sys-on-surface-variant);
    }

    .name-field {
      width: 100%;
    }
  `,
})
export class PasskeyNameDialog {
  private readonly dialogRef = inject<MatDialogRef<PasskeyNameDialog, string>>(MatDialogRef);
  private readonly locale = inject(LOCALE_ID);

  protected readonly maxLength = PASSKEY_NAME_MAX_LENGTH;
  protected readonly form = inject(NonNullableFormBuilder).group({
    name: [defaultName(this.locale), passkeyNameRules],
  });

  protected submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.dialogRef.close(this.form.controls.name.value.trim());
  }
}

/** Default name of a new passkey: "Passkey <today>" (date in the UI locale). */
function defaultName(locale: string): string {
  const date = formatDate(new Date(), 'mediumDate', locale);
  return $localize`:@@profile.passkeys.defaultName:Passkey ${date}:date:`;
}

/** Name rules like the server: not blank (`required`), max characters as code points (`tooLong`). */
const passkeyNameRules: ValidatorFn = (
  control: AbstractControl<string>,
): ValidationErrors | null => {
  const name = control.value.trim();
  if (name === '') {
    return { required: true };
  }
  if (Array.from(name).length > PASSKEY_NAME_MAX_LENGTH) {
    return { tooLong: true };
  }
  return null;
};

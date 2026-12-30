import { Component, input } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Language } from '../../../core/i18n/languages';
import { LANGUAGE_OPTIONS, StorageLimitControls, userLanguageLabel } from './user-fields';

/** Storage limit and language of a user (fields of the create and the edit dialog). */
@Component({
  selector: 'app-user-limit-fields',
  imports: [
    ReactiveFormsModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  template: `
    @let limit = controls().storageLimitGb;
    <mat-checkbox [formControl]="controls().useDefaultStorage" i18n="@@admin.user.useDefaultStorage"
      >Use server default ({{ defaultLimit() }})</mat-checkbox
    >
    <mat-form-field>
      <mat-label i18n="@@admin.user.storageLimit">Storage limit (GB)</mat-label>
      <input matInput type="number" [formControl]="limit" min="0" step="any" required />
      <mat-hint i18n="@@admin.user.storageLimitHint">0 = unlimited</mat-hint>
      @if (limit.hasError('required')) {
        <mat-error i18n="@@admin.user.storageLimitRequired">Enter a value</mat-error>
      } @else if (limit.hasError('min')) {
        <mat-error i18n="@@admin.user.storageLimitMin">Enter 0 or more</mat-error>
      }
    </mat-form-field>

    <mat-form-field>
      <mat-label i18n="@@admin.user.language">Language</mat-label>
      <mat-select [formControl]="controls().language" [canSelectNullableOptions]="true">
        @for (option of languageOptions; track option) {
          <mat-option [value]="option">{{ languageLabel(option) }}</mat-option>
        }
      </mat-select>
    </mat-form-field>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
  `,
})
export class UserLimitFields {
  readonly controls = input.required<
    StorageLimitControls & { language: FormControl<Language | null> }
  >();
  /** Text of the server default of the storage limit. */
  readonly defaultLimit = input.required<string>();

  protected readonly languageOptions = LANGUAGE_OPTIONS;
  protected readonly languageLabel = userLanguageLabel;
}

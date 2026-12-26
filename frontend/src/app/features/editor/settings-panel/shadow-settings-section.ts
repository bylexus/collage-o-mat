import { Component, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { defaultCollageSettings } from '../../../core/models/collage';
import type { Shadow } from '../../../core/models/shadow';
import {
  ShadowFields,
  shadowFormGroup,
  shadowFromFormValue,
  toShadowFormValue,
} from '../fields/shadow-fields';
import { syncFromInput } from '../fields/sync-from-input';
import { LengthUnit } from '../geometry/length-unit';

/**
 * Default photo shadow with "Apply to all photos" (removes the shadows of single photos). Emits each
 * valid change, and a preview while the colour is changed.
 */
@Component({
  selector: 'app-shadow-settings-section',
  imports: [MatButtonModule, MatIconModule, ShadowFields],
  template: `
    <app-shadow-fields
      [group]="form"
      [lengthUnit]="lengthUnit()"
      (colorPreview)="previewShadowColor($event)"
      (committed)="commitShadow()"
    />
    <p class="settings-note" i18n="@@editor.settings.shadowHint">
      Default shadow of all photos without an own shadow.
    </p>
    <button
      matButton="outlined"
      type="button"
      class="apply-to-all-button"
      [disabled]="!hasOverrides()"
      (click)="applyToAll.emit()"
    >
      <mat-icon>shadow</mat-icon>
      <span i18n="@@editor.settings.applyShadowToAll">Apply to all photos</span>
    </button>
    <p class="settings-note" i18n="@@editor.settings.applyShadowToAllHint">
      Removes the individual shadows of all photos.
    </p>
  `,
  styleUrl: '../fields/panel-section.scss',
})
export class ShadowSettingsSection {
  /** The default shadow of the collage. */
  readonly shadow = input.required<Shadow>();
  /** Display unit of the lengths with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  /** True if at least one photo has an own shadow ("Apply to all photos" is enabled only then). */
  readonly hasOverrides = input(false);
  readonly shadowChange = output<Shadow>();
  /** Default shadow while its colour is changed in the picker (not committed). */
  readonly shadowPreview = output<Shadow>();
  readonly applyToAll = output<void>();

  protected readonly form = shadowFormGroup(
    inject(NonNullableFormBuilder),
    defaultCollageSettings().defaultShadow,
  );

  constructor() {
    // Reset with events: the shadow fields follow the `enabled` control.
    syncFromInput(this.shadow, (shadow) => this.form.reset(toShadowFormValue(shadow)));
  }

  /** Emits the default shadow of the form with the picker colour as a preview (only if valid). */
  protected previewShadowColor(color: string): void {
    if (this.form.valid) {
      this.shadowPreview.emit({ ...shadowFromFormValue(this.form.getRawValue()), color });
    }
  }

  /** Emits the default shadow of the form; invalid fields are marked and nothing is emitted. */
  protected commitShadow(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.shadowChange.emit(shadowFromFormValue(this.form.getRawValue()));
  }
}

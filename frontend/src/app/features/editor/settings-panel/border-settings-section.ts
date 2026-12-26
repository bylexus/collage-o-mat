import { Component, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { BorderSettings, defaultCollageSettings } from '../../../core/models/collage';
import {
  BorderFields,
  borderFormGroup,
  borderFromForm,
  borderWithPreviewColor,
  toBorderFormValue,
} from '../fields/border-fields';
import { syncFromInput } from '../fields/sync-from-input';
import { LengthUnit } from '../geometry/length-unit';

/**
 * Default photo border with "Apply to all photos" (removes the borders of single photos). Emits each
 * valid change, and a preview while the colour or blur is changed.
 */
@Component({
  selector: 'app-border-settings-section',
  imports: [MatButtonModule, MatIconModule, BorderFields],
  template: `
    <app-border-fields
      [group]="form"
      [lengthUnit]="lengthUnit()"
      (colorPreview)="previewBorderColor($event)"
      (previewed)="previewBorder()"
      (committed)="commitBorder()"
    />
    <p class="settings-note" i18n="@@editor.settings.borderHint">
      Default border of all photos without an own border.
    </p>
    <button
      matButton="outlined"
      type="button"
      class="apply-to-all-button"
      [disabled]="!hasOverrides()"
      (click)="applyToAll.emit()"
    >
      <mat-icon>border_outer</mat-icon>
      <span i18n="@@editor.settings.applyBorderToAll">Apply to all photos</span>
    </button>
    <p class="settings-note" i18n="@@editor.settings.applyBorderToAllHint">
      Removes the individual borders of all photos.
    </p>
  `,
  styleUrl: '../fields/panel-section.scss',
})
export class BorderSettingsSection {
  /** The default border of the collage. */
  readonly border = input.required<BorderSettings>();
  /** Display unit of the lengths with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  /** True if at least one photo has an own border ("Apply to all photos" is enabled only then). */
  readonly hasOverrides = input(false);
  readonly borderChange = output<BorderSettings>();
  /** Default border while its colour or blur is changed (not committed). */
  readonly borderPreview = output<BorderSettings>();
  readonly applyToAll = output<void>();

  protected readonly form = borderFormGroup(
    inject(NonNullableFormBuilder),
    defaultCollageSettings().defaultBorder,
  );

  constructor() {
    // Reset with events: the border fields follow the `type` control.
    syncFromInput(this.border, (border) => this.form.reset(toBorderFormValue(border)));
  }

  /** Emits the default border of the form with the picker colour as a preview (only if valid). */
  protected previewBorderColor(color: string): void {
    const border = borderWithPreviewColor(this.form, this.border(), color);
    if (border) {
      this.borderPreview.emit(border);
    }
  }

  /** Emits the default border of the form as a preview (only if valid). */
  protected previewBorder(): void {
    const border = borderFromForm(this.form, this.border());
    if (border) {
      this.borderPreview.emit(border);
    }
  }

  /** Emits the default border of the form; invalid fields are marked and nothing is emitted. */
  protected commitBorder(): void {
    const border = borderFromForm(this.form, this.border());
    if (!border) {
      this.form.markAllAsTouched();
      return;
    }
    this.borderChange.emit(border);
  }
}

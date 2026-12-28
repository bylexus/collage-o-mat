import { Component, computed, input, output } from '@angular/core';
import {
  FormControl,
  FormGroup,
  NonNullableFormBuilder,
  ReactiveFormsModule,
} from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import type { CornerSizeMode, RadiusSettings } from '../../../core/models/collage';
import { limitValidators, NumberLimits } from '../../../shared/number-limits';
import { LengthUnit } from '../geometry/length-unit';
import { controlValue } from './control-value';
import { LengthField } from './length-field';
import { NumberField } from './number-field';

/**
 * Allowed corner radius (photo, border and shape): in mm (mode `fixed`) and in % of the shorter
 * side (mode `relative`; 50 % gives a circle or a pill shape).
 */
export const RADIUS_LIMITS = {
  sizeMm: { min: 0, max: 100, step: 0.5 },
  sizePercent: { min: 0, max: 50, step: 1 },
} as const satisfies Record<string, NumberLimits>;

/** Options of the "Corner radius" and the photo corners "Size mode" select, in display order. */
export const CORNER_SIZE_MODE_OPTIONS: readonly { value: CornerSizeMode; label: string }[] = [
  { value: 'fixed', label: $localize`:@@editor.border.cornerSizeFixed:Fixed` },
  { value: 'relative', label: $localize`:@@editor.border.cornerSizeRelative:Relative to frame` },
];

/** Form group of the radius fields (see `radiusFormGroup`). */
export type RadiusFormGroup = FormGroup<{
  sizeMode: FormControl<CornerSizeMode>;
  sizeMm: FormControl<number>;
  sizePercent: FormControl<number>;
}>;

/** A radius form group with the `RADIUS_LIMITS` validators, filled with `radius`. */
export function radiusFormGroup(
  fb: NonNullableFormBuilder,
  radius: RadiusSettings,
): RadiusFormGroup {
  return fb.group({
    sizeMode: [radius.sizeMode],
    sizeMm: [radius.sizeMm, limitValidators(RADIUS_LIMITS.sizeMm)],
    sizePercent: [radius.sizePercent, limitValidators(RADIUS_LIMITS.sizePercent)],
  });
}

/**
 * Corner radius: mode select and the radius of that mode (length in the display unit, or % of the
 * shorter side). `committed` is emitted when the mode changes or the field is committed.
 */
@Component({
  selector: 'app-radius-fields',
  imports: [ReactiveFormsModule, MatFormFieldModule, MatSelectModule, LengthField, NumberField],
  template: `
    @let radius = group().controls;
    <mat-form-field subscriptSizing="dynamic">
      <mat-label i18n="@@editor.border.radiusMode">Corner radius</mat-label>
      <mat-select [formControl]="radius.sizeMode" (selectionChange)="committed.emit()">
        @for (option of sizeModeOptions; track option.value) {
          <mat-option [value]="option.value">{{ option.label }}</mat-option>
        }
      </mat-select>
    </mat-form-field>
    @if (radiusMode() === 'fixed') {
      <app-length-field
        [control]="radius.sizeMm"
        [limits]="limits.sizeMm"
        [lengthUnit]="lengthUnit()"
        i18n-label="@@editor.border.radius"
        label="Radius"
        (committed)="committed.emit()"
      />
    } @else {
      <app-number-field
        [control]="radius.sizePercent"
        [limits]="limits.sizePercent"
        i18n-label="@@editor.border.radiusPercent"
        label="Radius (%)"
        (committed)="committed.emit()"
      />
    }
  `,
  styles: `
    :host {
      display: flex;
      align-items: flex-start;
      gap: 12px;

      > * {
        flex: 1;
        min-width: 0;
      }
    }

    mat-form-field {
      width: 100%;
    }
  `,
})
export class RadiusFields {
  readonly group = input.required<RadiusFormGroup>();
  /** Display unit of the radius with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  readonly committed = output<void>();

  protected readonly limits = RADIUS_LIMITS;
  protected readonly sizeModeOptions = CORNER_SIZE_MODE_OPTIONS;

  /** Value of the `sizeMode` control (see `controlValue`: also follows without events). */
  protected readonly radiusMode = controlValue(computed(() => this.group().controls.sizeMode));
}

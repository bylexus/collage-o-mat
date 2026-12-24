import { Component, computed, input, output } from '@angular/core';
import { FormControl, FormGroup, NonNullableFormBuilder } from '@angular/forms';
import type { GradientKind, GradientSettings } from '../../../core/models/collage';
import { limitValidators, NumberLimits } from '../../../shared/number-limits';
import { ColorField } from './color-field';
import { controlValue } from './control-value';
import { NumberField } from './number-field';
import { OpacityField } from './opacity-field';

/** Allowed direction of a linear gradient in degrees (CSS convention). */
const GRADIENT_ANGLE_LIMITS = {
  min: 0,
  max: 359,
  step: 1,
  integer: true,
} as const satisfies NumberLimits;

/** Form group of a gradient (see `gradientFormGroup`): the same shape as `GradientSettings`. */
export type GradientFormGroup = FormGroup<{
  kind: FormControl<GradientKind>;
  from: FormControl<string>;
  to: FormControl<string>;
  angleDeg: FormControl<number>;
}>;

/** A gradient form group with the angle limit validator, filled with `gradient`. */
export function gradientFormGroup(
  fb: NonNullableFormBuilder,
  gradient: GradientSettings,
): GradientFormGroup {
  return fb.group({
    kind: [gradient.kind],
    from: [gradient.from],
    to: [gradient.to],
    angleDeg: [gradient.angleDeg, limitValidators(GRADIENT_ANGLE_LIMITS)],
  });
}

/**
 * Fields of a gradient: the From and To colour side by side (with `withOpacity` each with its
 * opacity slider below) and, for a linear gradient, the angle. The kind has no field here; the owner
 * sets it (see `FillSelect`). `previewed` is emitted while a colour or opacity changes (the form
 * already has the value), `committed` when a field is committed.
 */
@Component({
  selector: 'app-gradient-fields',
  imports: [ColorField, NumberField, OpacityField],
  template: `
    @let gradient = group().controls;
    <div class="colors">
      <div
        class="color"
        role="group"
        i18n-aria-label="@@editor.settings.gradientFrom"
        aria-label="From"
      >
        <app-color-field
          [control]="gradient.from"
          i18n-label="@@editor.settings.gradientFrom"
          label="From"
          (previewed)="previewed.emit()"
          (committed)="committed.emit()"
        />
        @if (withOpacity()) {
          <app-opacity-field
            [control]="gradient.from"
            (previewed)="previewed.emit()"
            (committed)="committed.emit()"
          />
        }
      </div>
      <div
        class="color"
        role="group"
        i18n-aria-label="@@editor.settings.gradientTo"
        aria-label="To"
      >
        <app-color-field
          [control]="gradient.to"
          i18n-label="@@editor.settings.gradientTo"
          label="To"
          (previewed)="previewed.emit()"
          (committed)="committed.emit()"
        />
        @if (withOpacity()) {
          <app-opacity-field
            [control]="gradient.to"
            (previewed)="previewed.emit()"
            (committed)="committed.emit()"
          />
        }
      </div>
    </div>
    @if (kind() === 'linear') {
      <app-number-field
        [control]="gradient.angleDeg"
        [limits]="angleLimits"
        i18n-label="@@editor.settings.gradientAngleDeg"
        label="Angle (°)"
        (committed)="committed.emit()"
      />
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .colors {
      display: flex;
      align-items: flex-start;
      gap: 12px;
    }

    .color {
      display: flex;
      flex: 1;
      flex-direction: column;
      align-items: stretch;
      gap: 4px;
      min-width: 0;

      app-color-field {
        align-self: flex-start;
      }
    }
  `,
})
export class GradientFields {
  readonly group = input.required<GradientFormGroup>();
  /** Shows an opacity slider for each colour. */
  readonly withOpacity = input(false);
  /** A colour or its opacity changed in the form (not committed yet). */
  readonly previewed = output<void>();
  readonly committed = output<void>();

  protected readonly angleLimits = GRADIENT_ANGLE_LIMITS;

  /** Value of the `kind` control; follows every model change (see `controlValue`). */
  protected readonly kind = controlValue(computed(() => this.group().controls.kind));
}

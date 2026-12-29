import {
  afterRenderEffect,
  Component,
  computed,
  input,
  output,
  untracked,
  viewChild,
} from '@angular/core';
import { FormControl, FormGroup, NonNullableFormBuilder } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSliderModule, MatSliderRangeThumb } from '@angular/material/slider';
import {
  defaultGradientPosition,
  GradientKind,
  GradientSettings,
  PositionedGradientSettings,
} from '../../../core/models/collage';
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

/** Form group of a gradient with its position: the same shape as `PositionedGradientSettings`. */
export type PositionedGradientFormGroup = FormGroup<
  GradientFormGroup['controls'] & {
    startPercent: FormControl<number>;
    endPercent: FormControl<number>;
    xPercent: FormControl<number>;
    yPercent: FormControl<number>;
  }
>;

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

/** `gradientFormGroup` with the position controls. The sliders keep the values in their limits. */
export function positionedGradientFormGroup(
  fb: NonNullableFormBuilder,
  gradient: PositionedGradientSettings,
): PositionedGradientFormGroup {
  return fb.group({
    ...gradientFormGroup(fb, gradient).controls,
    startPercent: fb.control(gradient.startPercent),
    endPercent: fb.control(gradient.endPercent),
    xPercent: fb.control(gradient.xPercent),
    yPercent: fb.control(gradient.yPercent),
  });
}

/**
 * Position sliders of a gradient: for a radial gradient the two sliders of the centre, for both
 * kinds one range slider (start and end), and "Reset position" for the values of the kind in use.
 * `previewed` is emitted while a thumb moves (the form already has the value), `committed` when it
 * is released and after a reset. Part of `GradientFields`.
 */
@Component({
  selector: 'app-gradient-position-fields',
  imports: [MatButtonModule, MatIconModule, MatSliderModule],
  template: `
    @let position = controls();
    @if (kind() === 'radial') {
      <div class="slider">
        <span class="slider-label" i18n="@@editor.settings.gradientPositionX">
          Horizontal position: {{ xPercent() }} %
        </span>
        <mat-slider min="0" max="100" step="1">
          <input
            matSliderThumb
            i18n-aria-label="@@editor.settings.gradientPositionXAria"
            aria-label="Horizontal position"
            [value]="xPercent()"
            (input)="preview(position.xPercent, $event)"
            (change)="committed.emit()"
          />
        </mat-slider>
      </div>
      <div class="slider">
        <span class="slider-label" i18n="@@editor.settings.gradientPositionY">
          Vertical position: {{ yPercent() }} %
        </span>
        <mat-slider min="0" max="100" step="1">
          <input
            matSliderThumb
            i18n-aria-label="@@editor.settings.gradientPositionYAria"
            aria-label="Vertical position"
            [value]="yPercent()"
            (input)="preview(position.yPercent, $event)"
            (change)="committed.emit()"
          />
        </mat-slider>
      </div>
    }
    <div class="slider">
      <span class="slider-label" i18n="@@editor.settings.gradientTransition">
        Transition: {{ startPercent() }} % to {{ endPercent() }} %
      </span>
      <mat-slider min="0" max="100" step="1">
        <input
          matSliderStartThumb
          #startThumb="matSliderRangeThumb"
          i18n-aria-label="@@editor.settings.gradientStartAria"
          aria-label="Transition start"
          [value]="startPercent()"
          (input)="preview(position.startPercent, $event)"
          (change)="committed.emit()"
        />
        <input
          matSliderEndThumb
          i18n-aria-label="@@editor.settings.gradientEndAria"
          aria-label="Transition end"
          [value]="endPercent()"
          (input)="preview(position.endPercent, $event)"
          (change)="committed.emit()"
        />
      </mat-slider>
    </div>
    <button matButton="outlined" type="button" [disabled]="isDefault()" (click)="reset()">
      <mat-icon>restart_alt</mat-icon>
      <span i18n="@@editor.settings.gradientResetPosition">Reset position</span>
    </button>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .slider {
      display: flex;
      flex-direction: column;
    }

    .slider-label {
      font: var(--mat-sys-body-medium);
    }

    mat-slider {
      width: 100%;
      margin: 0;
    }

    button {
      align-self: flex-start;
    }
  `,
})
class GradientPositionFields {
  readonly controls = input.required<PositionedGradientFormGroup['controls']>();
  readonly kind = input.required<GradientKind>();
  readonly previewed = output<void>();
  readonly committed = output<void>();

  /** Values of the controls; follow every model change (see `controlValue`). */
  protected readonly startPercent = controlValue(computed(() => this.controls().startPercent));
  protected readonly endPercent = controlValue(computed(() => this.controls().endPercent));
  protected readonly xPercent = controlValue(computed(() => this.controls().xPercent));
  protected readonly yPercent = controlValue(computed(() => this.controls().yPercent));

  /** The values of the gradient kind in use are the default. */
  protected readonly isDefault = computed(() => {
    const defaults = defaultGradientPosition();
    const centered = this.xPercent() === defaults.xPercent && this.yPercent() === defaults.yPercent;
    return (
      this.startPercent() === defaults.startPercent &&
      this.endPercent() === defaults.endPercent &&
      (this.kind() === 'linear' || centered)
    );
  });

  private readonly startThumb = viewChild<MatSliderRangeThumb>('startThumb');

  constructor() {
    // The native inputs of a range slider limit each other (min/max). The `[value]` bindings set the
    // start first, so a start above the old end is cut to it. The end is then correct: set the start
    // again. A thumb ignores this while it is dragged.
    afterRenderEffect(() => {
      const thumb = this.startThumb();
      const percent = this.startPercent();
      if (thumb) {
        untracked(() => (thumb.value = percent));
      }
    });
  }

  protected preview(control: FormControl<number>, event: Event): void {
    control.setValue((event.target as HTMLInputElement).valueAsNumber);
    this.previewed.emit();
  }

  /** Sets the values of the gradient kind in use to their defaults and commits once. */
  protected reset(): void {
    const controls = this.controls();
    const defaults = defaultGradientPosition();
    controls.startPercent.setValue(defaults.startPercent);
    controls.endPercent.setValue(defaults.endPercent);
    if (this.kind() === 'radial') {
      controls.xPercent.setValue(defaults.xPercent);
      controls.yPercent.setValue(defaults.yPercent);
    }
    this.committed.emit();
  }
}

/**
 * Fields of a gradient: the From and To colour side by side (with `withOpacity` each with its
 * opacity slider below) and, for a linear gradient, the angle; with a positioned group also the
 * position (see `GradientPositionFields`). The kind has no field here; the owner sets it (see
 * `FillSelect`). `previewed` is emitted while a colour, opacity or position changes (the form
 * already has the value), `committed` when a field is committed.
 */
@Component({
  selector: 'app-gradient-fields',
  imports: [ColorField, GradientPositionFields, NumberField, OpacityField],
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
    @if (positionControls(); as controls) {
      <app-gradient-position-fields
        [controls]="controls"
        [kind]="kind()"
        (previewed)="previewed.emit()"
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
  readonly group = input.required<GradientFormGroup | PositionedGradientFormGroup>();
  /** Shows an opacity slider for each colour. */
  readonly withOpacity = input(false);
  /** A colour, its opacity or the position changed in the form (not committed yet). */
  readonly previewed = output<void>();
  readonly committed = output<void>();

  protected readonly angleLimits = GRADIENT_ANGLE_LIMITS;

  /** The controls of a positioned group; `null` for a group without position (borders). */
  protected readonly positionControls = computed(() => {
    const { controls } = this.group();
    return 'startPercent' in controls ? controls : null;
  });

  /** Value of the `kind` control; follows every model change (see `controlValue`). */
  protected readonly kind = controlValue(computed(() => this.group().controls.kind));
}

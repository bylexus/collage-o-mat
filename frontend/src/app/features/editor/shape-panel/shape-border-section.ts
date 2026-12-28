import { Component, computed, DestroyRef, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { defaultGradient, FillType } from '../../../core/models/collage';
import { CollageShape, ShapeBorder, ShapeProps } from '../../../core/models/shape';
import { limitValidators } from '../../../shared/number-limits';
import { BACKDROP_BLUR_LIMITS, BackdropBlurField } from '../fields/backdrop-blur-field';
import { BORDER_WIDTH_LIMITS } from '../fields/border-fields';
import { ColorField } from '../fields/color-field';
import { FillOption, fillOption, FillSelect } from '../fields/fill-select';
import { GradientFields, gradientFormGroup } from '../fields/gradient-fields';
import { LengthField } from '../fields/length-field';
import { OpacityField } from '../fields/opacity-field';
import { syncFromInput } from '../fields/sync-from-input';
import { isFillTransparent, sameFill } from '../fill';
import { LengthUnit } from '../geometry/length-unit';

/** Values of the border form. */
interface BorderFormValue extends ShapeBorder {
  backdropBlurMm: number;
}

/** Form values shown for one shape. */
interface ShownBorder {
  id: string;
  value: BorderFormValue;
}

/**
 * Border of the selected shape (presentational): on/off, width, colour or gradient and, while the
 * border is not opaque, the blur behind the shape (the same value as in `ShapeEditSection`).
 * Preview, commit and form reset as in `TextOutlineSection`.
 */
@Component({
  selector: 'app-shape-border-section',
  imports: [
    ReactiveFormsModule,
    MatCheckboxModule,
    BackdropBlurField,
    ColorField,
    FillSelect,
    GradientFields,
    LengthField,
    OpacityField,
  ],
  templateUrl: './shape-border-section.html',
  styleUrl: './shape-section.scss',
  host: {
    // Escape closes the popover and removes the fields before they can commit: commit first.
    '(keydown.escape)': 'commit()',
  },
})
export class ShapeBorderSection {
  /** The selected shape with its committed props. */
  readonly shape = input.required<CollageShape>();
  /** Display unit of the width and blur with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();

  /** Props while the border is edited (not committed). */
  readonly preview = output<ShapeProps>();
  readonly propsChange = output<ShapeProps>();

  protected readonly widthLimits = BORDER_WIDTH_LIMITS;

  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    enabled: [false],
    widthMm: [0, limitValidators(BORDER_WIDTH_LIMITS)],
    fillType: this.fb.control<FillType>('color'),
    color: [''],
    gradient: gradientFormGroup(this.fb, defaultGradient()),
    backdropBlurMm: [0, limitValidators(BACKDROP_BLUR_LIMITS)],
  });

  /** Current form values as a signal (also after a reset from the input). */
  private readonly formValue = signal<BorderFormValue>(this.form.getRawValue());
  protected readonly enabled = computed(() => this.formValue().enabled);

  protected readonly selectedFill = computed<FillOption>(() => {
    const { fillType, gradient } = this.formValue();
    return fillOption(fillType, gradient.kind);
  });

  /** True while the drawn border is not opaque: the blur slider is shown then. */
  protected readonly seeThrough = computed(() => {
    const value = this.formValue();
    return value.widthMm > 0 && isFillTransparent(value);
  });

  /** Changes only when another shape is shown or the shown values change (not on a move). */
  private readonly shownBorder = computed<ShownBorder>(
    () => ({ id: this.shape().id, value: toFormValue(this.shape().props) }),
    { equal: sameShownBorder },
  );

  constructor() {
    syncFromInput(this.shownBorder, ({ value }) => {
      // No valueChanges event: a reset is no user edit and must not emit a preview.
      this.form.reset(value, { emitEvent: false });
      this.formValue.set(this.form.getRawValue());
    });
    this.form.valueChanges.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe(() => {
      this.formValue.set(this.form.getRawValue());
      const props = this.validProps();
      if (props) {
        this.preview.emit(props);
      }
    });
  }

  /** Writes the selected option to the fill type (and gradient kind) controls and commits. */
  protected selectFill(option: FillOption): void {
    const { fillType, gradient } = this.form.controls;
    if (option === 'linear' || option === 'radial') {
      // No event of its own: the preview follows with the fill type, with both values set.
      gradient.controls.kind.setValue(option, { emitEvent: false });
      fillType.setValue('gradient');
    } else if (option === 'color') {
      fillType.setValue(option);
    }
    this.commit();
  }

  /** Emits the form values as committed props; invalid values show their error instead. */
  protected commit(): void {
    const props = this.validProps();
    if (props) {
      this.propsChange.emit(props);
    } else {
      this.form.markAllAsTouched();
    }
  }

  /**
   * The committed props of the shown shape with the form values; `null` if a value in use is
   * invalid. An invalid gradient angle counts only with a linear gradient.
   */
  private validProps(): ShapeProps | null {
    const { gradient, ...others } = this.form.controls;
    const { backdropBlurMm, ...border } = this.form.getRawValue();
    const angleValid = gradient.controls.angleDeg.valid;
    const linear = border.fillType === 'gradient' && border.gradient.kind === 'linear';
    if (Object.values(others).some((control) => control.invalid) || (linear && !angleValid)) {
      return null;
    }
    const base = this.shape().props;
    if (!angleValid) {
      border.gradient.angleDeg = base.border.gradient.angleDeg;
    }
    return { ...base, border, backdropBlurMm };
  }
}

/** Border form values of shape props. */
function toFormValue({ border, backdropBlurMm }: ShapeProps): BorderFormValue {
  return { ...border, gradient: { ...border.gradient }, backdropBlurMm };
}

function sameShownBorder(a: ShownBorder, b: ShownBorder): boolean {
  return (
    a.id === b.id &&
    a.value.enabled === b.value.enabled &&
    a.value.widthMm === b.value.widthMm &&
    a.value.backdropBlurMm === b.value.backdropBlurMm &&
    sameFill(a.value, b.value)
  );
}

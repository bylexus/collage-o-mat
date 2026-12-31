import { Component, computed, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RadiusSettings } from '../../../core/models/collage';
import { Photo } from '../../../core/models/photo';
import { CollageShape, SHAPE_FORM_LIMITS, ShapeForm, ShapeProps } from '../../../core/models/shape';
import { limitValidators, NumberLimits } from '../../../shared/validators';
import { NumberField } from '../fields/number-field';
import { RadiusFields, radiusFormGroup } from '../fields/radius-fields';
import { isFillTransparent } from '../fill';
import { LengthUnit } from '../geometry/length-unit';
import { hasCorners } from '../geometry/shape-contour';
import { withShapeForm } from '../shape-props';
import { bindElementForm } from '../fields/element-form';
import {
  ElementFillFields,
  elementFillControls,
  ElementFillFormValue,
  toElementFillFormValue,
} from '../fields/element-fill-fields';
import { SliderField } from '../fields/slider-field';

/** Limits of the corner and spike fields. */
const CORNER_LIMITS: NumberLimits = { ...SHAPE_FORM_LIMITS.corners, step: 1, integer: true };
const SPIKE_LIMITS: NumberLimits = { ...SHAPE_FORM_LIMITS.spikes, step: 1, integer: true };

/** Values of the edit form. */
interface ShapeEditFormValue extends ElementFillFormValue {
  corners: number;
  spikes: number;
  depthPercent: number;
  radius: RadiusSettings;
}

/**
 * Corners (polygon) or spikes and depth (star), corner radius (not for ovals and
 * hearts), fill (solid colour, gradient or image) and the blur behind a transparent shape of the selected shape
 * (presentational). The photo of an image fill is selected on the page or in the stash: `pickPhoto`
 * asks the owner for it, after the pending edits are committed. Preview, commit and form reset as in
 * `TextEditSection`. A box with the regular ratio stays regular when the form changes (see
 * `withShapeForm`).
 */
@Component({
  selector: 'app-shape-edit-section',
  imports: [ReactiveFormsModule, SliderField, ElementFillFields, NumberField, RadiusFields],
  templateUrl: './shape-edit-section.html',
  styleUrl: './shape-section.scss',
  host: {
    // Escape closes the popover and removes the field before it can emit `change`: commit first.
    '(keydown.escape)': 'commit()',
  },
})
export class ShapeEditSection {
  /** The selected shape with its committed props. */
  readonly shape = input.required<CollageShape>();
  /** Display unit of the radius and the blurs with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  /** Id of the collage (URL of the fill photo thumbnail). */
  readonly collageId = input.required<number>();
  /** Photos of the collage (the fill photo is one of them). */
  readonly photos = input.required<readonly Photo[]>();

  /** Props while the shape is edited (not committed). */
  readonly preview = output<ShapeProps>();
  readonly propsChange = output<ShapeProps>();
  /** "Select photo" / "Change photo": the fill photo is to be selected. */
  readonly pickPhoto = output<void>();

  protected readonly cornerLimits = CORNER_LIMITS;
  protected readonly spikeLimits = SPIKE_LIMITS;
  protected readonly depthLimits = { ...SHAPE_FORM_LIMITS.depthPercent, step: 1 };

  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    corners: [0, limitValidators(CORNER_LIMITS)],
    spikes: [0, limitValidators(SPIKE_LIMITS)],
    depthPercent: [0],
    radius: radiusFormGroup(this.fb, { sizeMode: 'relative', sizeMm: 0, sizePercent: 0 }),
    ...elementFillControls(this.fb),
  });

  private readonly elementForm = bindElementForm({
    form: this.form,
    shown: () => ({ id: this.shape().id, value: toFormValue(this.shape().props) }),
    validProps: () => this.validProps(),
    preview: this.preview,
    propsChange: this.propsChange,
  });
  protected readonly formValue = this.elementForm.value;
  protected readonly commit = this.elementForm.commit;

  protected readonly kind = computed(() => this.shape().props.form.kind);
  /** True if the corner radius applies to the shape. */
  protected readonly cornered = computed(() => hasCorners(this.shape().props.form));
  protected readonly depth = computed(() => this.formValue().depthPercent);

  /** Width / height of the area that the fill covers. */
  protected readonly fillAspect = computed(() => {
    // The form is no signal: follow its values.
    this.formValue();
    const { widthMm, heightMm } = this.validProps() ?? this.shape().props;
    return widthMm / heightMm;
  });

  /** True if the drawn border is not opaque. Same test as the glass in `ShapeView`. */
  protected readonly borderTransparent = computed(() => {
    const { border } = this.shape().props;
    return border.enabled && border.widthMm > 0 && isFillTransparent(border);
  });

  /** Commits the pending edits and asks for the fill photo; not while a value is invalid. */
  protected startPickPhoto(): void {
    if (this.commit()) {
      this.pickPhoto.emit();
    }
  }

  /**
   * The committed props of the shown shape with the form values; `null` if a value in use is
   * invalid. A hidden field (other shape type, other radius mode, angle without a linear gradient)
   * does not count; its value of the shown shape stays.
   */
  private validProps(): ShapeProps | null {
    const { corners, spikes, radius, gradient, fillType, color, backdropBlurMm } =
      this.form.controls;
    const value = this.form.getRawValue();
    const base = this.shape().props;
    const size = value.radius.sizeMode === 'fixed' ? 'sizeMm' : 'sizePercent';
    const angleValid = gradient.controls.angleDeg.valid;
    const linear = value.fillType === 'gradient' && value.gradient.kind === 'linear';
    if (
      (base.form.kind === 'polygon' && corners.invalid) ||
      (base.form.kind === 'star' && spikes.invalid) ||
      (hasCorners(base.form) && radius.controls[size].invalid) ||
      [fillType, color, backdropBlurMm].some((control) => control.invalid) ||
      (linear && !angleValid)
    ) {
      return null;
    }
    const shapeRadius: RadiusSettings = {
      sizeMode: value.radius.sizeMode,
      sizeMm: radius.controls.sizeMm.valid ? value.radius.sizeMm : base.radius.sizeMm,
      sizePercent: radius.controls.sizePercent.valid
        ? value.radius.sizePercent
        : base.radius.sizePercent,
    };
    return {
      ...withShapeForm(base, formOf(base.form, value)),
      radius: hasCorners(base.form) ? shapeRadius : base.radius,
      fillType: value.fillType,
      color: value.color,
      gradient: angleValid
        ? value.gradient
        : { ...value.gradient, angleDeg: base.gradient.angleDeg },
      imageFill: { ...base.imageFill, ...value.imageFill },
      backdropBlurMm: value.backdropBlurMm,
    };
  }
}

/** The form of the same type as `form` with the form values. */
function formOf(form: ShapeForm, value: ShapeEditFormValue): ShapeForm {
  switch (form.kind) {
    case 'oval':
    case 'heart':
      return form;
    case 'polygon':
      return { kind: 'polygon', corners: value.corners };
    case 'star':
      return { kind: 'star', spikes: value.spikes, depthPercent: value.depthPercent };
  }
}

/** Edit form values of shape props; values of other shape types have their start values. */
function toFormValue(props: ShapeProps): ShapeEditFormValue {
  const { corners, spikes, depthPercent } = SHAPE_FORM_LIMITS;
  const { form } = props;
  return {
    corners: form.kind === 'polygon' ? form.corners : corners.initial,
    spikes: form.kind === 'star' ? form.spikes : spikes.initial,
    depthPercent: form.kind === 'star' ? form.depthPercent : depthPercent.initial,
    radius: { ...props.radius },
    ...toElementFillFormValue(props),
  };
}

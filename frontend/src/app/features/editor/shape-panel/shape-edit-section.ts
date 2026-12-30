import { Component, computed, DestroyRef, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatSliderModule } from '@angular/material/slider';
import {
  defaultPositionedGradient,
  defaultImageFill,
  ElementFillSettings,
  ImageFillSettings,
  RadiusSettings,
} from '../../../core/models/collage';
import { isPlaced, Photo, photoFileUrl } from '../../../core/models/photo';
import { CollageShape, SHAPE_FORM_LIMITS, ShapeForm, ShapeProps } from '../../../core/models/shape';
import { limitValidators, NumberLimits } from '../../../shared/validators';
import { BackdropBlurField } from '../fields/backdrop-blur-field';
import { ColorField } from '../fields/color-field';
import { FillOption, fillOption, FillSelect } from '../fields/fill-select';
import { GradientFields, positionedGradientFormGroup } from '../fields/gradient-fields';
import {
  ImageFillFields,
  imageFillFormGroup,
  toImageFillFormValue,
} from '../fields/image-fill-fields';
import { NumberField } from '../fields/number-field';
import { OpacityField } from '../fields/opacity-field';
import { RadiusFields, radiusFormGroup } from '../fields/radius-fields';
import { syncFromInput } from '../fields/form-signals';
import { isElementFillTransparent, isFillTransparent, sameElementFill } from '../fill';
import { imageAspect } from '../geometry/crop';
import { canMoveImageFill } from '../geometry/image-fill';
import { LengthUnit } from '../geometry/length-unit';
import { withShapeForm } from '../shape-props';
import { BACKDROP_BLUR_LIMITS } from '../limits';

/** Limits of the corner and spike fields. */
const CORNER_LIMITS: NumberLimits = { ...SHAPE_FORM_LIMITS.corners, step: 1, integer: true };
const SPIKE_LIMITS: NumberLimits = { ...SHAPE_FORM_LIMITS.spikes, step: 1, integer: true };

/** Values of the edit form; the fill photo is not edited here (pick mode, see the owner). */
interface ShapeEditFormValue extends Omit<ElementFillSettings, 'imageFill'> {
  imageFill: Omit<ImageFillSettings, 'photoId'>;
  corners: number;
  spikes: number;
  depthPercent: number;
  radius: RadiusSettings;
  backdropBlurMm: number;
}

/** Form values shown for one shape. */
interface ShownShape {
  id: string;
  value: ShapeEditFormValue;
}

/**
 * Corners (polygon) or spikes and depth (star), corner radius (not for ovals), fill (solid colour,
 * gradient or image) and the blur behind a transparent shape of the selected shape
 * (presentational). The photo of an image fill is selected on the page: `pickPhoto` asks the owner
 * for it, after the pending edits are committed. Preview, commit and form reset as in
 * `TextEditSection`. A box with the regular ratio stays regular when the form changes (see
 * `withShapeForm`).
 */
@Component({
  selector: 'app-shape-edit-section',
  imports: [
    ReactiveFormsModule,
    MatSliderModule,
    BackdropBlurField,
    ColorField,
    FillSelect,
    GradientFields,
    ImageFillFields,
    NumberField,
    OpacityField,
    RadiusFields,
  ],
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
  /** "Select photo" / "Change photo": the fill photo is to be selected on the page. */
  readonly pickPhoto = output<void>();

  protected readonly cornerLimits = CORNER_LIMITS;
  protected readonly spikeLimits = SPIKE_LIMITS;
  protected readonly depthLimits = SHAPE_FORM_LIMITS.depthPercent;

  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    corners: [0, limitValidators(CORNER_LIMITS)],
    spikes: [0, limitValidators(SPIKE_LIMITS)],
    depthPercent: [0],
    radius: radiusFormGroup(this.fb, { sizeMode: 'relative', sizeMm: 0, sizePercent: 0 }),
    fillType: this.fb.control<ElementFillSettings['fillType']>('color'),
    color: [''],
    gradient: positionedGradientFormGroup(this.fb, defaultPositionedGradient()),
    imageFill: imageFillFormGroup(this.fb, defaultImageFill()),
    backdropBlurMm: [0, limitValidators(BACKDROP_BLUR_LIMITS)],
  });

  /** Current form values as a signal (also after a reset from the input). */
  private readonly formValue = signal<ShapeEditFormValue>(this.form.getRawValue());

  protected readonly kind = computed(() => this.shape().props.form.kind);
  protected readonly depth = computed(() => this.formValue().depthPercent);

  /** Option of the fill select: the solid colour, the kind of the gradient, or the image. */
  protected readonly selectedFill = computed<FillOption>(() => {
    const { fillType, gradient } = this.formValue();
    return fillOption(fillType, gradient.kind);
  });

  /** Photo of the image fill; `null` without one, also if it is not in the collage (any more). */
  private readonly fillPhoto = computed(() => {
    const { photoId } = this.shape().props.imageFill;
    return this.photos().find((photo) => photo.id === photoId) ?? null;
  });

  protected readonly fillPhotoUrl = computed(() => {
    const photo = this.fillPhoto();
    return photo ? photoFileUrl(this.collageId(), photo.id) : null;
  });

  /** A photo can be selected on the page only if one is placed. */
  protected readonly canPickPhoto = computed(() =>
    this.photos().some((photo) => isPlaced(photo.props)),
  );

  /** The solid colour field is shown: for a colour fill, and for an image fill without a photo. */
  protected readonly showsColor = computed(() => {
    const option = this.selectedFill();
    return option === 'color' || (option === 'image' && !this.fillPhoto());
  });

  /** Axes on which the image of the fill has free space, so that its position can change. */
  protected readonly canMoveImage = computed(() => {
    const { fillType, imageFill } = this.formValue();
    const photo = this.fillPhoto();
    if (fillType !== 'image' || !photo) {
      return { x: false, y: false };
    }
    const { widthMm, heightMm } = this.validProps() ?? this.shape().props;
    return canMoveImageFill(
      imageFill.zoom,
      imageAspect(photo.widthPx, photo.heightPx),
      widthMm / heightMm,
    );
  });

  /**
   * True if something shows through the shape: the fill in use (form value) or the drawn border is
   * not opaque. Same test as the glass in `ShapeView`; the blur slider is shown only then.
   */
  protected readonly seeThrough = computed(() => {
    const { border } = this.shape().props;
    const bordered = border.enabled && border.widthMm > 0;
    const fill = withPhotoId(this.formValue(), this.fillPhoto()?.id ?? null);
    return isElementFillTransparent(fill) || (bordered && isFillTransparent(border));
  });

  /** Changes only when another shape is shown or the shown values change (not on a move). */
  private readonly shownShape = computed<ShownShape>(
    () => ({ id: this.shape().id, value: toFormValue(this.shape().props) }),
    { equal: sameShownShape },
  );

  constructor() {
    syncFromInput(this.shownShape, ({ value }) => {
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

  /** The depth slider moves (not committed yet). */
  protected previewDepth(event: Event): void {
    this.form.controls.depthPercent.setValue((event.target as HTMLInputElement).valueAsNumber);
  }

  /** Writes the selected option to the fill type (and gradient kind) controls and commits. */
  protected selectFill(option: FillOption): void {
    const { fillType, gradient } = this.form.controls;
    if (option === 'linear' || option === 'radial') {
      // No event of its own: the preview follows with the fill type, with both values set.
      gradient.controls.kind.setValue(option, { emitEvent: false });
      fillType.setValue('gradient');
    } else {
      fillType.setValue(option);
    }
    this.commit();
  }

  /** Commits the pending edits and asks for the fill photo; not while a value is invalid. */
  protected startPickPhoto(): void {
    const valid = this.validProps() !== null;
    this.commit();
    if (valid) {
      this.pickPhoto.emit();
    }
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
      (base.form.kind !== 'oval' && radius.controls[size].invalid) ||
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
      radius: base.form.kind === 'oval' ? base.radius : shapeRadius,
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
    fillType: props.fillType,
    color: props.color,
    gradient: { ...props.gradient },
    imageFill: toImageFillFormValue(props.imageFill),
    backdropBlurMm: props.backdropBlurMm,
  };
}

/** The fill of the form value with the photo `photoId` (the form does not have it). */
function withPhotoId(value: ShapeEditFormValue, photoId: number | null): ElementFillSettings {
  return { ...value, imageFill: { ...value.imageFill, photoId } };
}

/**
 * True for the same shape with the same form values. The values without the fill are compared as
 * JSON: both are built by `toFormValue`, so the key order is the same.
 */
function sameShownShape(a: ShownShape, b: ShownShape): boolean {
  return (
    a.id === b.id &&
    sameElementFill(withPhotoId(a.value, null), withPhotoId(b.value, null)) &&
    JSON.stringify(withoutFill(a.value)) === JSON.stringify(withoutFill(b.value))
  );
}

/** The form value with the fill values left out of its JSON. */
function withoutFill(value: ShapeEditFormValue) {
  return {
    ...value,
    fillType: undefined,
    color: undefined,
    gradient: undefined,
    imageFill: undefined,
  };
}

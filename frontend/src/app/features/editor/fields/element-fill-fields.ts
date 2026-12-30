import { booleanAttribute, Component, computed, input, output, Signal } from '@angular/core';
import { FormControl, NonNullableFormBuilder } from '@angular/forms';
import {
  defaultImageFill,
  defaultPositionedGradient,
  ElementFillSettings,
  ElementFillType,
  ImageFillSettings,
} from '../../../core/models/collage';
import { isPlaced, Photo, photoFileUrl } from '../../../core/models/photo';
import { limitValidators } from '../../../shared/validators';
import { isElementFillTransparent } from '../fill';
import { imageAspect } from '../geometry/crop';
import { canMoveImageFill } from '../geometry/image-fill';
import { LengthUnit } from '../geometry/length-unit';
import { BACKDROP_BLUR_LIMITS } from '../limits';
import { BackdropBlurField } from './backdrop-blur-field';
import { ColorField } from './color-field';
import { FillOption, fillOption, FillSelect } from './fill-select';
import { GradientFields, positionedGradientFormGroup } from './gradient-fields';
import { ImageFillFields, imageFillFormGroup, toImageFillFormValue } from './image-fill-fields';
import { OpacityField } from './opacity-field';

/** Fill and backdrop blur in the edit form; the photo is not edited there (pick mode). */
export interface ElementFillFormValue extends Omit<ElementFillSettings, 'imageFill'> {
  imageFill: Omit<ImageFillSettings, 'photoId'>;
  backdropBlurMm: number;
}

/** Form values of the fill of a text or shape. */
export function toElementFillFormValue(
  props: ElementFillSettings & { backdropBlurMm: number },
): ElementFillFormValue {
  return {
    fillType: props.fillType,
    color: props.color,
    gradient: { ...props.gradient },
    imageFill: toImageFillFormValue(props.imageFill),
    backdropBlurMm: props.backdropBlurMm,
  };
}

/** The controls of `ElementFillFields`, to be spread into the form of the owner. */
export function elementFillControls(fb: NonNullableFormBuilder) {
  return {
    fillType: fb.control<ElementFillType>('color'),
    color: fb.control(''),
    gradient: positionedGradientFormGroup(fb, defaultPositionedGradient()),
    imageFill: imageFillFormGroup(fb, defaultImageFill()),
    backdropBlurMm: fb.control(0, limitValidators(BACKDROP_BLUR_LIMITS)) as FormControl<number>,
  };
}

/**
 * Fill of a text or shape (solid colour, gradient or image) and the blur behind it (frosted glass;
 * the slider shows only while something shows through, its value is kept while hidden).
 * Presentational: the owner has the form. The photo of an image fill is selected on the page:
 * `pickPhoto` asks the owner for it.
 */
@Component({
  selector: 'app-element-fill-fields',
  imports: [
    BackdropBlurField,
    ColorField,
    FillSelect,
    GradientFields,
    ImageFillFields,
    OpacityField,
  ],
  template: `
    <app-fill-select
      [value]="selectedFill()"
      [withImage]="true"
      i18n-label="@@editor.fill.label"
      label="Fill"
      (selected)="selectFill($event)"
    />
    @if (selectedFill() === 'image') {
      <app-image-fill-fields
        [forShape]="forShape()"
        [group]="controls().imageFill"
        [imageUrl]="fillPhotoUrl()"
        [canPick]="canPickPhoto()"
        [canMove]="canMoveImage()"
        [lengthUnit]="lengthUnit()"
        (pick)="pickPhoto.emit()"
        (committed)="committed.emit()"
      />
    }
    @if (showsColor()) {
      <app-color-field
        [control]="controls().color"
        i18n-label="@@editor.text.color"
        label="Colour"
        (committed)="committed.emit()"
      />
      <app-opacity-field [control]="controls().color" (committed)="committed.emit()" />
    } @else if (selectedFill() !== 'image') {
      <app-gradient-fields
        [group]="controls().gradient"
        [withOpacity]="true"
        (committed)="committed.emit()"
      />
    }
    @if (seeThrough()) {
      <app-backdrop-blur-field
        [behindLetters]="!forShape()"
        [control]="controls().backdropBlurMm"
        [lengthUnit]="lengthUnit()"
        (committed)="committed.emit()"
      />
    }
  `,
  styleUrl: './panel-section.scss',
})
export class ElementFillFields {
  readonly controls = input.required<ReturnType<typeof elementFillControls>>();
  /** Current values of the controls (live while a field is edited). */
  readonly value = input.required<ElementFillFormValue>();
  /** Photo of the image fill in the committed props. */
  readonly photoId = input.required<number | null>();
  /** Width / height of the filled area. A signal: it is read only for an image fill. */
  readonly areaAspect = input.required<Signal<number>>();
  /** The drawn outline or border is not opaque: the blur slider is shown also with an opaque fill. */
  readonly outlineTransparent = input.required<boolean>();
  /** Texts of the fields name the shape, not the letters. */
  readonly forShape = input(false, { transform: booleanAttribute });
  /** Id of the collage (URL of the fill photo thumbnail). */
  readonly collageId = input.required<number>();
  /** Photos of the collage (the fill photo is one of them). */
  readonly photos = input.required<readonly Photo[]>();
  /** Display unit of the blurs with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();

  readonly committed = output<void>();
  /** "Select photo" / "Change photo": the fill photo is to be selected on the page. */
  readonly pickPhoto = output<void>();

  /** Option of the fill select: the solid colour, the kind of the gradient, or the image. */
  protected readonly selectedFill = computed<FillOption>(() => {
    const { fillType, gradient } = this.value();
    return fillOption(fillType, gradient.kind);
  });

  /** Photo of the image fill; `null` without one, also if it is not in the collage (any more). */
  private readonly fillPhoto = computed(
    () => this.photos().find((photo) => photo.id === this.photoId()) ?? null,
  );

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
    const { fillType, imageFill } = this.value();
    const photo = this.fillPhoto();
    if (fillType !== 'image' || !photo) {
      return { x: false, y: false };
    }
    return canMoveImageFill(
      imageFill.zoom,
      imageAspect(photo.widthPx, photo.heightPx),
      this.areaAspect()(),
    );
  });

  /** True if the fill in use or the outline is not opaque. Same test as the glass on the canvas. */
  protected readonly seeThrough = computed(() => {
    const value = this.value();
    const photoId = this.fillPhoto()?.id ?? null;
    return (
      this.outlineTransparent() ||
      isElementFillTransparent({ ...value, imageFill: { ...value.imageFill, photoId } })
    );
  });

  /** Writes the selected option to the fill type (and gradient kind) controls and commits. */
  protected selectFill(option: FillOption): void {
    const { fillType, gradient } = this.controls();
    if (option === 'linear' || option === 'radial') {
      // No event of its own: the preview follows with the fill type, with both values set.
      gradient.controls.kind.setValue(option, { emitEvent: false });
      fillType.setValue('gradient');
    } else {
      fillType.setValue(option);
    }
    this.committed.emit();
  }
}

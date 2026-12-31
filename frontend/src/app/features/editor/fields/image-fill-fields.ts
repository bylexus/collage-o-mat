import { booleanAttribute, Component, computed, input, output } from '@angular/core';
import { FormControl, FormGroup, NonNullableFormBuilder } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import type { ImageFillSettings } from '../../../core/models/collage';
import { IMAGE_FILL_LIMITS } from '../geometry/image-fill';
import { LengthUnit, toDisplayLength } from '../geometry/length-unit';
import { controlValue } from './form-signals';
import { SliderField } from './slider-field';

/** Form group of the image fill values without the photo (see `imageFillFormGroup`). */
type ImageFillFormGroup = FormGroup<{
  zoom: FormControl<number>;
  xPercent: FormControl<number>;
  yPercent: FormControl<number>;
  opacityPercent: FormControl<number>;
  blurMm: FormControl<number>;
}>;

/** The values of an image fill without the photo (the values of the form group). */
export function toImageFillFormValue({
  zoom,
  xPercent,
  yPercent,
  opacityPercent,
  blurMm,
}: ImageFillSettings): Omit<ImageFillSettings, 'photoId'> {
  return { zoom, xPercent, yPercent, opacityPercent, blurMm };
}

/** An image fill form group, filled with `fill`. The sliders keep the values in their limits. */
export function imageFillFormGroup(
  fb: NonNullableFormBuilder,
  fill: ImageFillSettings,
): ImageFillFormGroup {
  return fb.group({
    zoom: [fill.zoom],
    xPercent: [fill.xPercent],
    yPercent: [fill.yPercent],
    opacityPercent: [fill.opacityPercent],
    blurMm: [fill.blurMm],
  });
}

/**
 * Fields of an image fill: the thumbnail of the photo with "Change photo", or a hint with "Select
 * photo"; with a photo the sliders zoom, horizontal and vertical position, opacity and photo blur
 * (label in the display unit). The owner selects the photo (`pick`). `previewed` is emitted while a slider moves (the form already has the
 * value), `committed` when its thumb is released. Presentational.
 */
@Component({
  selector: 'app-image-fill-fields',
  imports: [MatButtonModule, MatIconModule, SliderField],
  template: `
    @if (imageUrl(); as url) {
      <div class="image-row">
        <img class="thumbnail" [src]="url" alt="" />
        <button matButton="outlined" type="button" [disabled]="!canPick()" (click)="pick.emit()">
          <mat-icon>image</mat-icon>
          <span i18n="@@editor.imageFill.change">Change photo</span>
        </button>
      </div>
    } @else {
      @if (forShape()) {
        <p class="settings-note" i18n="@@editor.shape.noPhoto">
          Without a photo the shape shows the colour below.
        </p>
      } @else {
        <p class="settings-note" i18n="@@editor.imageFill.noPhoto">
          Without a photo the letters show the colour below.
        </p>
      }
      <button
        matButton="outlined"
        type="button"
        class="select-button"
        [disabled]="!canPick()"
        (click)="pick.emit()"
      >
        <mat-icon>image</mat-icon>
        <span i18n="@@editor.imageFill.select">Select photo</span>
      </button>
    }
    @if (!canPick()) {
      <p class="settings-note" i18n="@@editor.imageFill.noCollagePhoto">
        To select a photo, the collage must have at least one photo.
      </p>
    }
    @if (imageUrl()) {
      <app-slider-field
        i18n-label="@@editor.imageFill.zoom"
        label="Zoom: {{ zoom() }} ×"
        i18n-ariaLabel="@@editor.imageFill.zoomAria"
        ariaLabel="Zoom"
        [limits]="limits.zoom"
        [value]="zoom()"
        (moved)="preview(group().controls.zoom, $event)"
        (committed)="committed.emit()"
      />
      <app-slider-field
        i18n-label="@@editor.imageFill.positionX"
        label="Horizontal position: {{ xPercent() }} %"
        i18n-ariaLabel="@@editor.imageFill.positionXAria"
        ariaLabel="Horizontal position"
        [limits]="limits.positionPercent"
        [value]="xPercent()"
        [disabled]="!canMove().x"
        (moved)="preview(group().controls.xPercent, $event)"
        (committed)="committed.emit()"
      />
      <app-slider-field
        i18n-label="@@editor.imageFill.positionY"
        label="Vertical position: {{ yPercent() }} %"
        i18n-ariaLabel="@@editor.imageFill.positionYAria"
        ariaLabel="Vertical position"
        [limits]="limits.positionPercent"
        [value]="yPercent()"
        [disabled]="!canMove().y"
        (moved)="preview(group().controls.yPercent, $event)"
        (committed)="committed.emit()"
      />
      <app-slider-field
        i18n-label="@@editor.imageFill.opacity"
        label="Opacity: {{ opacityPercent() }} %"
        i18n-ariaLabel="@@editor.imageFill.opacityAria"
        ariaLabel="Image opacity"
        [limits]="limits.opacityPercent"
        [value]="opacityPercent()"
        (moved)="preview(group().controls.opacityPercent, $event)"
        (committed)="committed.emit()"
      />
      <app-slider-field
        i18n-label="@@editor.imageFill.blur"
        label="Photo blur: {{ blur() }} {{ lengthUnit().unit }}"
        i18n-ariaLabel="@@editor.imageFill.blurAria"
        ariaLabel="Photo blur"
        [limits]="limits.blurMm"
        [value]="blurMm()"
        (moved)="preview(group().controls.blurMm, $event)"
        (committed)="committed.emit()"
      />
    }
  `,
  styleUrl: './panel-section.scss',
  styles: `
    .image-row {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .thumbnail {
      width: 64px;
      height: 64px;
      object-fit: cover;
      border-radius: var(--mat-sys-corner-small);
    }

    .select-button {
      align-self: flex-start;
    }
  `,
})
export class ImageFillFields {
  readonly group = input.required<ImageFillFormGroup>();
  /** File URL of the photo (thumbnail); `null` without a photo. */
  readonly imageUrl = input.required<string | null>();
  /** For a shape: the hint without a photo names the shape, not the letters. */
  readonly forShape = input(false, { transform: booleanAttribute });
  /** A photo can be selected (else the button is disabled with a hint). */
  readonly canPick = input.required<boolean>();
  /** Axes with free image space; the position slider of another axis is disabled. */
  readonly canMove = input.required<{ x: boolean; y: boolean }>();
  /** Display unit of the photo blur with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  /** "Select photo" / "Change photo". */
  readonly pick = output<void>();
  /** A slider changed the form (not committed yet). */
  readonly previewed = output<void>();
  readonly committed = output<void>();

  protected readonly limits = IMAGE_FILL_LIMITS;

  /** Values of the controls; follow every model change (see `controlValue`). */
  protected readonly zoom = controlValue(computed(() => this.group().controls.zoom));
  protected readonly xPercent = controlValue(computed(() => this.group().controls.xPercent));
  protected readonly yPercent = controlValue(computed(() => this.group().controls.yPercent));
  protected readonly opacityPercent = controlValue(
    computed(() => this.group().controls.opacityPercent),
  );
  protected readonly blurMm = controlValue(computed(() => this.group().controls.blurMm));

  /** The photo blur in the display unit for the label. */
  protected readonly blur = computed(() => toDisplayLength(this.blurMm(), this.lengthUnit()));

  protected preview(control: FormControl<number>, value: number): void {
    control.setValue(value);
    this.previewed.emit();
  }
}

import { booleanAttribute, Component, computed, input, output } from '@angular/core';
import { FormControl, FormGroup, NonNullableFormBuilder } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSliderModule } from '@angular/material/slider';
import type { ImageFillSettings } from '../../../core/models/collage';
import { IMAGE_FILL_LIMITS } from '../geometry/image-fill';
import { LengthUnit, toDisplayLength } from '../geometry/length-unit';
import { controlValue } from './control-value';

/** Form group of the image fill values without the photo (see `imageFillFormGroup`). */
export type ImageFillFormGroup = FormGroup<{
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
  imports: [MatButtonModule, MatIconModule, MatSliderModule],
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
      <p class="settings-note" i18n="@@editor.imageFill.noPlacedPhoto">
        To select a photo, at least one photo must be on the canvas.
      </p>
    }
    @if (imageUrl()) {
      <div class="slider">
        <span class="slider-label" i18n="@@editor.imageFill.zoom">Zoom: {{ zoom() }} ×</span>
        <mat-slider
          [min]="limits.zoom.min"
          [max]="limits.zoom.max"
          [step]="limits.zoom.step"
          i18n-aria-label="@@editor.imageFill.zoomAria"
          aria-label="Zoom"
        >
          <input
            matSliderThumb
            [value]="zoom()"
            (input)="preview(group().controls.zoom, $event)"
            (change)="committed.emit()"
          />
        </mat-slider>
      </div>
      <div class="slider">
        <span class="slider-label" i18n="@@editor.imageFill.positionX">
          Horizontal position: {{ xPercent() }} %
        </span>
        <mat-slider
          [min]="limits.positionPercent.min"
          [max]="limits.positionPercent.max"
          [step]="limits.positionPercent.step"
          [disabled]="!canMove().x"
          i18n-aria-label="@@editor.imageFill.positionXAria"
          aria-label="Horizontal position"
        >
          <input
            matSliderThumb
            [value]="xPercent()"
            (input)="preview(group().controls.xPercent, $event)"
            (change)="committed.emit()"
          />
        </mat-slider>
      </div>
      <div class="slider">
        <span class="slider-label" i18n="@@editor.imageFill.positionY">
          Vertical position: {{ yPercent() }} %
        </span>
        <mat-slider
          [min]="limits.positionPercent.min"
          [max]="limits.positionPercent.max"
          [step]="limits.positionPercent.step"
          [disabled]="!canMove().y"
          i18n-aria-label="@@editor.imageFill.positionYAria"
          aria-label="Vertical position"
        >
          <input
            matSliderThumb
            [value]="yPercent()"
            (input)="preview(group().controls.yPercent, $event)"
            (change)="committed.emit()"
          />
        </mat-slider>
      </div>
      <div class="slider">
        <span class="slider-label" i18n="@@editor.imageFill.opacity">
          Opacity: {{ opacityPercent() }} %
        </span>
        <mat-slider
          [min]="limits.opacityPercent.min"
          [max]="limits.opacityPercent.max"
          [step]="limits.opacityPercent.step"
          i18n-aria-label="@@editor.imageFill.opacityAria"
          aria-label="Image opacity"
        >
          <input
            matSliderThumb
            [value]="opacityPercent()"
            (input)="preview(group().controls.opacityPercent, $event)"
            (change)="committed.emit()"
          />
        </mat-slider>
      </div>
      <div class="slider">
        <span class="slider-label" i18n="@@editor.imageFill.blur">
          Photo blur: {{ blur() }} {{ lengthUnit().unit }}
        </span>
        <mat-slider
          [min]="limits.blurMm.min"
          [max]="limits.blurMm.max"
          [step]="limits.blurMm.step"
          i18n-aria-label="@@editor.imageFill.blurAria"
          aria-label="Photo blur"
        >
          <input
            matSliderThumb
            [value]="blurMm()"
            (input)="preview(group().controls.blurMm, $event)"
            (change)="committed.emit()"
          />
        </mat-slider>
      </div>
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

  protected preview(control: FormControl<number>, event: Event): void {
    control.setValue((event.target as HTMLInputElement).valueAsNumber);
    this.previewed.emit();
  }
}

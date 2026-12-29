import { Component, computed, inject, input, output, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSliderModule } from '@angular/material/slider';
import {
  BackgroundSettings,
  defaultCollageSettings,
  ImageBackgroundSettings,
} from '../../../core/models/collage';
import { ColorField } from '../fields/color-field';
import { FillOption, fillOption, FillSelect } from '../fields/fill-select';
import { GradientFields, positionedGradientFormGroup } from '../fields/gradient-fields';
import { syncFromInput } from '../fields/sync-from-input';
import { LengthUnit, toDisplayLength } from '../geometry/length-unit';
import { SETTINGS_LIMITS } from './settings-limits';

/**
 * Page background (type with its fields). Emits each valid change, and a preview while a colour is
 * changed in a picker or a slider moves.
 */
@Component({
  selector: 'app-background-settings-section',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatSliderModule,
    ColorField,
    FillSelect,
    GradientFields,
  ],
  template: `
    @let bg = form.controls;
    <app-fill-select
      [value]="selectedFill()"
      [withImage]="true"
      i18n-label="@@editor.settings.backgroundType"
      label="Background"
      (selected)="selectFill($event)"
    />
    @switch (selectedType()) {
      @case ('color') {
        <app-color-field
          [control]="bg.color"
          i18n-label="@@editor.settings.backgroundColor"
          label="Background colour"
          (previewed)="previewBackground({ color: $event })"
          (committed)="commitBackground()"
        />
      }
      @case ('gradient') {
        <app-gradient-fields
          [group]="bg.gradient"
          (previewed)="previewBackground()"
          (committed)="commitBackground()"
        />
      }
      @case ('image') {
        @if (backgroundImageUrl(); as url) {
          <div class="background-image-row">
            <img class="background-thumbnail" [src]="url" alt="" />
            <button matButton="outlined" type="button" (click)="removeImage()">
              <mat-icon>hide_image</mat-icon>
              <span i18n="@@editor.settings.backgroundImageRemove">Remove image</span>
            </button>
          </div>
        } @else {
          <p class="settings-note" i18n="@@editor.settings.backgroundImageHint">
            Select a photo on the page and click "Use as background".
          </p>
        }
        <app-color-field
          [control]="bg.overlayColor"
          i18n-label="@@editor.settings.overlayColor"
          label="Overlay colour"
          (previewed)="previewImage({ overlayColor: $event })"
          (committed)="commitBackground()"
        />
        <div class="overlay-opacity">
          <span class="slider-label" i18n="@@editor.settings.overlayOpacity">
            Overlay opacity: {{ overlayOpacity() }} %
          </span>
          <mat-slider
            [min]="limits.overlayOpacityPercent.min"
            [max]="limits.overlayOpacityPercent.max"
            [step]="limits.overlayOpacityPercent.step"
            i18n-aria-label="@@editor.settings.overlayOpacityAria"
            aria-label="Overlay opacity"
          >
            <input
              matSliderThumb
              [value]="overlayOpacity()"
              (input)="previewOverlayOpacity($event)"
              (change)="commitBackground()"
            />
          </mat-slider>
        </div>
        <div class="background-blur">
          <span class="slider-label" i18n="@@editor.settings.backgroundBlur">
            Blur: {{ blurDisplay() }} {{ lengthUnit().unit }}
          </span>
          <mat-slider
            [min]="limits.backgroundBlurMm.min"
            [max]="limits.backgroundBlurMm.max"
            [step]="limits.backgroundBlurMm.step"
            i18n-aria-label="@@editor.settings.backgroundBlurAria"
            aria-label="Background blur"
          >
            <input
              matSliderThumb
              [value]="blurMm()"
              (input)="previewBlur($event)"
              (change)="commitBackground()"
            />
          </mat-slider>
        </div>
      }
    }
  `,
  styleUrl: '../fields/panel-section.scss',
  styles: `
    .background-image-row {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .background-thumbnail {
      width: 64px;
      height: 64px;
      object-fit: cover;
      border-radius: var(--mat-sys-corner-small);
    }

    .overlay-opacity,
    .background-blur {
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
export class BackgroundSettingsSection {
  readonly background = input.required<BackgroundSettings>();
  /** Display unit of the lengths with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  /** File URL of the bg photo (thumbnail); `null` without a bg photo (the hint is shown). */
  readonly backgroundImageUrl = input<string | null>(null);
  /** The whole background with the changed values (values of other types stay). */
  readonly backgroundChange = output<BackgroundSettings>();
  /**
   * The whole background while a colour is changed in a picker or the overlay opacity or blur
   * slider moves (not committed).
   */
  readonly backgroundPreview = output<BackgroundSettings>();

  protected readonly limits = SETTINGS_LIMITS;

  private readonly fb = inject(NonNullableFormBuilder);
  private readonly defaults = defaultCollageSettings();
  protected readonly form = this.fb.group({
    type: [this.defaults.background.type],
    color: [this.defaults.background.color],
    gradient: positionedGradientFormGroup(this.fb, this.defaults.background.gradient),
    overlayColor: [this.defaults.background.image.overlayColor],
  });

  /** Selected background type (equals `background().type` after each commit). */
  protected readonly selectedType = toSignal(this.form.controls.type.valueChanges, {
    initialValue: this.form.controls.type.value,
  });
  private readonly selectedGradientKind = toSignal(
    this.form.controls.gradient.controls.kind.valueChanges,
    { initialValue: this.form.controls.gradient.controls.kind.value },
  );

  /** Option of the fill select: the background type, for a gradient its kind. */
  protected readonly selectedFill = computed<FillOption>(() => {
    const type = this.selectedType();
    return type === 'image' ? 'image' : fillOption(type, this.selectedGradientKind());
  });

  /** Overlay opacity (%) shown by the slider; follows the thumb while it moves. */
  protected readonly overlayOpacity = signal(this.defaults.background.image.overlayOpacityPercent);
  /** Blur radius (mm) of the bg photo shown by the slider; follows the thumb while it moves. */
  protected readonly blurMm = signal(this.defaults.background.image.blurMm);
  /** Blur radius in the display unit for the slider label (the slider itself stays in mm). */
  protected readonly blurDisplay = computed(() =>
    toDisplayLength(this.blurMm(), this.lengthUnit()),
  );

  constructor() {
    syncFromInput(this.background, ({ type, color, gradient, image }) => {
      this.form.reset({
        type,
        color,
        gradient,
        overlayColor: image.overlayColor,
      });
      this.overlayOpacity.set(image.overlayOpacityPercent);
      this.blurMm.set(image.blurMm);
    });
  }

  /** Emits the background of the form; an invalid angle is marked and nothing is emitted. */
  protected commitBackground(change: Partial<BackgroundSettings> = {}): void {
    const { angleDeg } = this.form.controls.gradient.controls;
    if (angleDeg.invalid) {
      angleDeg.markAsTouched();
      return;
    }
    this.backgroundChange.emit({ ...this.formBackground(), ...change });
  }

  /** Writes the selected option to the type (and gradient kind) controls and commits. */
  protected selectFill(option: FillOption): void {
    const { type, gradient } = this.form.controls;
    if (option === 'linear' || option === 'radial') {
      gradient.controls.kind.setValue(option);
      type.setValue('gradient');
    } else {
      type.setValue(option);
    }
    this.commitBackground();
  }

  /** "Remove image": commits the background without a bg photo (the type stays `image`). */
  protected removeImage(): void {
    const { image } = this.formBackground();
    this.commitBackground({ image: { ...image, photoId: null } });
  }

  /** Emits the background of the form with a changed image value as a preview (not committed). */
  protected previewImage(change: Partial<ImageBackgroundSettings>): void {
    const background = this.formBackground();
    this.previewBackground({ image: { ...background.image, ...change } });
  }

  /** The slider thumb moves: shows the value and previews it (committed on release). */
  protected previewOverlayOpacity(event: Event): void {
    const percent = (event.target as HTMLInputElement).valueAsNumber;
    this.overlayOpacity.set(percent);
    this.previewImage({ overlayOpacityPercent: percent });
  }

  /** The blur slider thumb moves: shows the value and previews it (committed on release). */
  protected previewBlur(event: Event): void {
    const blurMm = (event.target as HTMLInputElement).valueAsNumber;
    this.blurMm.set(blurMm);
    this.previewImage({ blurMm });
  }

  /** Emits the background of the form, with the changed values, as a preview (not committed). */
  protected previewBackground(change: Partial<BackgroundSettings> = {}): void {
    this.backgroundPreview.emit({ ...this.formBackground(), ...change });
  }

  /**
   * The input background with the values of the form and the slider (the bg photo is not edited
   * here and stays). An invalid angle keeps the angle of the input.
   */
  private formBackground(): BackgroundSettings {
    const current = this.background();
    const { type, color, gradient, overlayColor } = this.form.getRawValue();
    const angleValid = this.form.controls.gradient.controls.angleDeg.valid;
    return {
      ...current,
      type,
      color,
      gradient: {
        ...gradient,
        angleDeg: angleValid ? gradient.angleDeg : current.gradient.angleDeg,
      },
      image: {
        ...current.image,
        overlayColor,
        overlayOpacityPercent: this.overlayOpacity(),
        blurMm: this.blurMm(),
      },
    };
  }
}

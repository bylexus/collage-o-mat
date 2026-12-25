import { booleanAttribute, Component, computed, input, output } from '@angular/core';
import { FormControl } from '@angular/forms';
import { MatSliderModule } from '@angular/material/slider';
import type { NumberLimits } from '../../../shared/number-limits';
import { LengthUnit, toDisplayLength } from '../geometry/length-unit';
import { controlValue } from './control-value';

/** Allowed blur radius in mm behind a transparent colour (frosted glass; 0 = no blur). */
export const BACKDROP_BLUR_LIMITS = { min: 0, max: 10, step: 0.5 } as const satisfies NumberLimits;

/**
 * Slider for the blur behind a transparent colour ("Blur: N mm", 0–10 mm, step 0.5), bound to a
 * `FormControl<number>` in mm. The label shows the value in the display unit (like the background
 * image blur); the slider itself stays in mm. Emits `previewed` with the value while the thumb moves
 * (the control is updated too) and `committed` when the thumb is released.
 *
 * The slider follows every model change of the control (`controlValue`, also a reset with
 * `emitEvent: false`), so it shows a reset or a change from outside (other photo, undo).
 */
@Component({
  selector: 'app-backdrop-blur-field',
  imports: [MatSliderModule],
  template: `
    @if (behindLetters()) {
      <span class="slider-label" i18n="@@editor.text.backdropBlur">
        Blur behind the letters: {{ display() }} {{ lengthUnit().unit }}
      </span>
    } @else {
      <span class="slider-label" i18n="@@editor.color.backdropBlur">
        Blur: {{ display() }} {{ lengthUnit().unit }}
      </span>
    }
    <mat-slider
      [min]="limits.min"
      [max]="limits.max"
      [step]="limits.step"
      i18n-aria-label="@@editor.color.backdropBlurAria"
      aria-label="Blur behind the colour"
    >
      <input
        matSliderThumb
        [value]="value()"
        (input)="preview($event)"
        (change)="committed.emit()"
      />
    </mat-slider>
  `,
  styles: `
    :host {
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
export class BackdropBlurField {
  readonly control = input.required<FormControl<number>>();
  /** Display unit of the label with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  /** For a text: the label says "Blur behind the letters" (an image fill has its own photo blur). */
  readonly behindLetters = input(false, { transform: booleanAttribute });
  /** The blur in mm while the slider moves (not committed yet). */
  readonly previewed = output<number>();
  readonly committed = output<void>();

  protected readonly limits = BACKDROP_BLUR_LIMITS;

  /** Value of the control in mm; follows every model change (see `controlValue`). */
  protected readonly value = controlValue(this.control);

  /** The blur in the display unit for the label. */
  protected readonly display = computed(() => toDisplayLength(this.value(), this.lengthUnit()));

  protected preview(event: Event): void {
    const blurMm = (event.target as HTMLInputElement).valueAsNumber;
    this.control().setValue(blurMm);
    this.value.set(blurMm);
    this.previewed.emit(blurMm);
  }
}

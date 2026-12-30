import { booleanAttribute, Component, computed, input, output } from '@angular/core';
import { FormControl } from '@angular/forms';
import { LengthUnit, toDisplayLength } from '../geometry/length-unit';
import { controlValue } from './form-signals';
import { BACKDROP_BLUR_LIMITS } from '../limits';
import { SliderField } from './slider-field';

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
  imports: [SliderField],
  template: `
    @if (behindLetters()) {
      <app-slider-field
        i18n-label="@@editor.text.backdropBlur"
        label="Blur behind the letters: {{ display() }} {{ lengthUnit().unit }}"
        i18n-ariaLabel="@@editor.color.backdropBlurAria"
        ariaLabel="Blur behind the colour"
        [limits]="limits"
        [value]="value()"
        (moved)="preview($event)"
        (committed)="committed.emit()"
      />
    } @else {
      <app-slider-field
        i18n-label="@@editor.color.backdropBlur"
        label="Blur: {{ display() }} {{ lengthUnit().unit }}"
        i18n-ariaLabel="@@editor.color.backdropBlurAria"
        ariaLabel="Blur behind the colour"
        [limits]="limits"
        [value]="value()"
        (moved)="preview($event)"
        (committed)="committed.emit()"
      />
    }
  `,
  styles: `
    :host {
      display: block;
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

  protected preview(blurMm: number): void {
    this.control().setValue(blurMm);
    this.value.set(blurMm);
    this.previewed.emit(blurMm);
  }
}

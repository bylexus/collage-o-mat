import { Component, computed, input, output } from '@angular/core';
import { FormControl } from '@angular/forms';
import { colorOpacityPercent, colorRgb, joinColorAlpha } from '../fill';
import { controlValue } from './form-signals';
import { SliderField } from './slider-field';

const OPACITY_LIMITS = { min: 0, max: 100, step: 1 };

/**
 * Opacity slider (0–100 %) for the colour string in `control` (`#rrggbb` or `#rrggbbaa`). The slider
 * changes only the alpha part, the RGB part stays. Emits `previewed` with the full colour value while
 * the thumb moves (the control is updated too) and `committed` when the thumb is released.
 *
 * The slider follows every model change of the control (`controlValue`, also a reset with
 * `emitEvent: false`), so it shows a reset or a change from outside (other photo, undo).
 */
@Component({
  selector: 'app-opacity-field',
  imports: [SliderField],
  template: `
    <app-slider-field
      i18n-label="@@editor.color.opacity"
      label="Opacity: {{ opacity() }} %"
      i18n-ariaLabel="@@editor.color.opacityAria"
      ariaLabel="Opacity"
      [limits]="limits"
      [value]="opacity()"
      (moved)="preview($event)"
      (committed)="committed.emit()"
    />
  `,
  styles: `
    :host {
      display: block;
    }
  `,
})
export class OpacityField {
  readonly control = input.required<FormControl<string>>();
  /** The full colour value while the slider moves (not committed yet). */
  readonly previewed = output<string>();
  readonly committed = output<void>();

  protected readonly limits = OPACITY_LIMITS;

  /** Value of the control; follows every model change (see `controlValue`). */
  private readonly value = controlValue(this.control);

  /** Opacity (%) of the control value. */
  protected readonly opacity = computed(() => colorOpacityPercent(this.value()));

  protected preview(percent: number): void {
    const value = joinColorAlpha(colorRgb(this.value()), percent);
    this.control().setValue(value);
    this.value.set(value);
    this.previewed.emit(value);
  }
}

import { Component, computed, input, output } from '@angular/core';
import { FormControl } from '@angular/forms';
import { MatSliderModule } from '@angular/material/slider';
import { colorOpacityPercent, colorRgb, joinColorAlpha } from './color-alpha';
import { controlValue } from './control-value';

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
  imports: [MatSliderModule],
  template: `
    <span class="slider-label" i18n="@@editor.color.opacity">Opacity: {{ opacity() }} %</span>
    <mat-slider
      [min]="0"
      [max]="100"
      [step]="1"
      i18n-aria-label="@@editor.color.opacityAria"
      aria-label="Opacity"
    >
      <input
        matSliderThumb
        [value]="opacity()"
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
export class OpacityField {
  readonly control = input.required<FormControl<string>>();
  /** The full colour value while the slider moves (not committed yet). */
  readonly previewed = output<string>();
  readonly committed = output<void>();

  /** Value of the control; follows every model change (see `controlValue`). */
  private readonly value = controlValue(this.control);

  /** Opacity (%) of the control value. */
  protected readonly opacity = computed(() => colorOpacityPercent(this.value()));

  protected preview(event: Event): void {
    const percent = Number((event.target as HTMLInputElement).value);
    const value = joinColorAlpha(colorRgb(this.value()), percent);
    this.control().setValue(value);
    this.value.set(value);
    this.previewed.emit(value);
  }
}

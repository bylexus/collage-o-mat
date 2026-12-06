import { Component, computed, input, output } from '@angular/core';
import { FormControl } from '@angular/forms';
import { colorRgb } from './color-alpha';
import { controlValue } from './control-value';

/**
 * Native colour picker with a label. Emits `previewed` with the colour while it is changed in the
 * picker (native `input` event) and `committed` on the native `change` event (when the picker
 * value is confirmed).
 *
 * The native input accepts only `#rrggbb`. It shows the RGB part of the control value; a change
 * writes the new RGB plus the alpha part of the control value (`#rrggbbaa`) back, so an opacity set
 * with `OpacityField` stays. A value without alpha stays `#rrggbb`. The shown value follows every
 * model change of the control (`controlValue`), also a reset with `emitEvent: false`.
 */
@Component({
  selector: 'app-color-field',
  template: `
    <label class="color-field">
      <input
        type="color"
        [value]="rgb()"
        (input)="onInput($event)"
        (change)="committed.emit()"
      />
      <span>{{ label() }}</span>
    </label>
  `,
  styles: `
    .color-field {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      cursor: pointer;
    }

    input {
      width: 40px;
      height: 32px;
      padding: 0 2px;
      border: 1px solid var(--mat-sys-outline);
      border-radius: 4px;
      background: none;
      cursor: pointer;
    }
  `,
})
export class ColorField {
  readonly control = input.required<FormControl<string>>();
  readonly label = input.required<string>();
  /** The colour while it is changed in the picker (not committed yet). */
  readonly previewed = output<string>();
  readonly committed = output<void>();

  /** Value of the control; follows every model change (see `controlValue`). */
  private readonly value = controlValue(this.control);

  /** RGB part (`#rrggbb`) of the control value. */
  protected readonly rgb = computed(() => colorRgb(this.value()));

  protected onInput(event: Event): void {
    const control = this.control();
    const picked = (event.target as HTMLInputElement).value;
    const alpha = /^#[0-9a-f]{6}([0-9a-f]{2})$/i.exec(this.value())?.[1];
    const value = alpha ? `${colorRgb(picked)}${alpha.toLowerCase()}` : colorRgb(picked);
    control.setValue(value);
    this.value.set(value);
    control.markAsDirty();
    this.previewed.emit(value);
  }
}

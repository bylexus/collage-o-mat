import { Component, input, output } from '@angular/core';
import { MatSliderModule } from '@angular/material/slider';

/**
 * Slider with a label above it (presentational). The owner puts the value into the label. `moved` is
 * emitted while the thumb moves, `committed` when it is released.
 */
@Component({
  selector: 'app-slider-field',
  imports: [MatSliderModule],
  template: `
    <span class="slider-label">{{ label() }}</span>
    <mat-slider
      [min]="limits().min"
      [max]="limits().max"
      [step]="limits().step"
      [disabled]="disabled()"
    >
      <input
        matSliderThumb
        [attr.aria-label]="ariaLabel()"
        [value]="value()"
        (input)="moved.emit(valueOf($event))"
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
export class SliderField {
  /** Text above the slider with the current value. */
  readonly label = input.required<string>();
  /** Accessible name of the slider, without the value. */
  readonly ariaLabel = input.required<string>();
  readonly limits = input.required<{ min: number; max: number; step: number }>();
  readonly value = input.required<number>();
  readonly disabled = input(false);
  readonly moved = output<number>();
  readonly committed = output<void>();

  protected valueOf(event: Event): number {
    return (event.target as HTMLInputElement).valueAsNumber;
  }
}

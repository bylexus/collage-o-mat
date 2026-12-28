import { Component, computed, input, output } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import type { GradientKind, ElementFillType } from '../../../core/models/collage';

/** Options of the fill select: a solid colour, a gradient of a kind, or an image. */
export type FillOption = 'color' | 'linear' | 'radial' | 'image';

/** Options of the select, in display order. */
const FILL_OPTIONS: readonly { value: FillOption; label: string }[] = [
  { value: 'color', label: $localize`:@@editor.settings.backgroundTypeColor:Colour` },
  { value: 'linear', label: $localize`:@@editor.fill.linear:Linear gradient` },
  { value: 'radial', label: $localize`:@@editor.fill.radial:Radial gradient` },
  { value: 'image', label: $localize`:@@editor.settings.backgroundTypeImage:Image` },
];

/** The option of a fill type: a gradient is shown by its kind. */
export function fillOption(fillType: ElementFillType, kind: GradientKind): FillOption {
  return fillType === 'gradient' ? kind : fillType;
}

/**
 * Select Colour / Linear gradient / Radial gradient and, with `withImage`, Image. Presentational:
 * it shows `value` and emits `selected`; the owner writes the choice.
 */
@Component({
  selector: 'app-fill-select',
  imports: [MatFormFieldModule, MatSelectModule],
  template: `
    <mat-form-field subscriptSizing="dynamic">
      <mat-label>{{ label() }}</mat-label>
      <mat-select [value]="value()" (selectionChange)="selected.emit($event.value)">
        @for (option of options(); track option.value) {
          <mat-option [value]="option.value">{{ option.label }}</mat-option>
        }
      </mat-select>
    </mat-form-field>
  `,
  styles: `
    :host {
      display: block;
    }

    mat-form-field {
      width: 100%;
    }
  `,
})
export class FillSelect {
  readonly value = input.required<FillOption>();
  /** Also offers "Image". */
  readonly withImage = input(false);
  readonly label = input.required<string>();
  readonly selected = output<FillOption>();

  protected readonly options = computed(() =>
    this.withImage() ? FILL_OPTIONS : FILL_OPTIONS.filter((option) => option.value !== 'image'),
  );
}

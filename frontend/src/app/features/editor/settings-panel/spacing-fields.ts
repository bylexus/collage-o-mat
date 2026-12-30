import { Component, input } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { LengthField } from '../fields/length-field';
import { LengthUnit } from '../geometry/length-unit';
import { SETTINGS_LIMITS } from '../limits';

/** Gap, margin and "Random order" of an arrangement mode (part of the arrangement dialog). */
@Component({
  selector: 'app-spacing-fields',
  imports: [ReactiveFormsModule, MatCheckboxModule, LengthField],
  template: `
    <div class="field-row">
      <app-length-field
        [control]="controls().gapMm"
        [limits]="limits.gapMm"
        [lengthUnit]="lengthUnit()"
        i18n-label="@@editor.settings.gap"
        label="Gap"
      />
      <app-length-field
        [control]="controls().marginMm"
        [limits]="limits.marginMm"
        [lengthUnit]="lengthUnit()"
        i18n-label="@@editor.settings.margin"
        label="Margin"
      />
    </div>
    <mat-checkbox [formControl]="controls().randomOrder" i18n="@@editor.settings.randomOrder">
      Random order
    </mat-checkbox>
  `,
  styleUrl: '../fields/panel-section.scss',
})
export class SpacingFields {
  readonly controls = input.required<{
    gapMm: FormControl<number>;
    marginMm: FormControl<number>;
    randomOrder: FormControl<boolean>;
  }>();
  /** Display unit of the gap and margin with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();

  protected readonly limits = SETTINGS_LIMITS;
}

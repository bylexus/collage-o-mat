import { Component, computed, input, output } from '@angular/core';
import { FormControl } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { HelperLineOrientation, PageSize } from '../../../core/models/collage';
import { limitValidators } from '../../../shared/number-limits';
import { LengthField } from '../fields/length-field';
import { syncFromInput } from '../fields/sync-from-input';
import { LengthUnit } from '../geometry/length-unit';
import { helperLineLimits } from './helper-lines';

/**
 * Popup of the selected helper line: position field and delete button (presentational; the owner
 * sets the place). The field follows `positionMm`, also during a drag, and emits only what the user
 * enters. Use one instance per line: a value that is committed when the field loses the focus then
 * always belongs to the line it was entered for.
 */
@Component({
  selector: 'app-helper-line-popup',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, LengthField],
  template: `
    <app-length-field
      class="position"
      [control]="position"
      [limits]="limits()"
      [lengthUnit]="lengthUnit()"
      i18n-label="@@editor.helperLines.position"
      label="Position"
      (committed)="commitPosition()"
    />
    <!-- No focus change on the press: it would commit an entered value and move the popup away. -->
    <button
      matIconButton
      type="button"
      (mousedown)="$event.preventDefault()"
      (click)="delete.emit()"
      [attr.aria-label]="deleteLabel"
      [matTooltip]="deleteLabel"
    >
      <mat-icon>delete</mat-icon>
    </button>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 4px;
      box-sizing: border-box;
      width: max-content;
      padding: 8px 4px 8px 8px;
      border-radius: var(--mat-sys-corner-medium);
      background-color: var(--mat-sys-surface-container);
      box-shadow: var(--mat-sys-level2);
      color: var(--mat-sys-on-surface);
    }

    .position {
      width: 144px;
    }
  `,
  host: {
    role: 'group',
    '[attr.aria-label]': 'popupLabel',
  },
})
export class HelperLinePopup {
  readonly orientation = input.required<HelperLineOrientation>();
  /** Position of the line; during a drag the live position. */
  readonly positionMm = input.required<number>();
  /** Page of the collage (for the limits of the position). */
  readonly page = input.required<PageSize>();
  /** Display unit of the position with the collage DPI. */
  readonly lengthUnit = input.required<LengthUnit>();
  /** A valid position (mm) entered by the user. */
  readonly positionChange = output<number>();
  readonly delete = output<void>();

  protected readonly popupLabel = $localize`:@@editor.helperLines.popup:Helper line`;
  protected readonly deleteLabel = $localize`:@@editor.helperLines.delete:Delete line`;

  protected readonly limits = computed(() => helperLineLimits(this.orientation(), this.page()));
  protected readonly position = new FormControl(0, { nonNullable: true });

  constructor() {
    syncFromInput(this.limits, (limits) => {
      this.position.setValidators(limitValidators(limits));
      this.position.updateValueAndValidity();
    });
    syncFromInput(this.positionMm, (positionMm) => this.position.reset(positionMm));
  }

  protected commitPosition(): void {
    if (this.position.invalid) {
      this.position.markAsTouched();
      return;
    }
    this.positionChange.emit(this.position.value);
  }
}

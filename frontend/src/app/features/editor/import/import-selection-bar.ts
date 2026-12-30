import { Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { ImportSize } from '../../../core/models/photo';

/** Row above the asset grid: number of selected photos, select all / none, image size. */
@Component({
  selector: 'app-import-selection-bar',
  imports: [MatButtonModule, MatButtonToggleModule],
  template: `
    <span class="selection-count" i18n="@@import.assets.selectedCount">
      {selectedCount(), plural,
        =0 {No photos selected}
        =1 {1 photo selected}
        other {{{ selectedCount() }} photos selected}
      }
    </span>
    <button
      matButton
      type="button"
      [disabled]="disabled() || empty()"
      (click)="selectAll.emit()"
      i18n="@@import.assets.selectAll"
    >
      Select all
    </button>
    <button
      matButton
      type="button"
      [disabled]="disabled() || selectedCount() === 0"
      (click)="selectNone.emit()"
      i18n="@@import.assets.selectNone"
    >
      Select none
    </button>
    <span class="size-choice">
      <span class="size-label" i18n="@@import.size.label">Size</span>
      <mat-button-toggle-group
        hideSingleSelectionIndicator
        [value]="size()"
        [disabled]="disabled()"
        (change)="sizeChange.emit($event.value)"
        i18n-aria-label="@@import.size.ariaLabel"
        aria-label="Image size"
      >
        <mat-button-toggle value="preview" i18n="@@import.size.preview">
          Preview
        </mat-button-toggle>
        <mat-button-toggle value="original" i18n="@@import.size.original">
          Original
        </mat-button-toggle>
      </mat-button-toggle-group>
    </span>
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 8px;
      margin-bottom: 8px;
    }

    .selection-count {
      flex: 1;
      min-width: 140px;
    }

    .size-choice {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }

    .size-label {
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-label-large);
    }
  `,
})
export class ImportSelectionBar {
  readonly selectedCount = input.required<number>();
  /** No photos are loaded: nothing to select. */
  readonly empty = input.required<boolean>();
  readonly size = input.required<ImportSize>();
  readonly disabled = input.required<boolean>();

  readonly selectAll = output<void>();
  readonly selectNone = output<void>();
  readonly sizeChange = output<ImportSize>();
}

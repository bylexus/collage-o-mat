import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { ImportWarning } from '../../core/models/collage';
import { localizeError } from '../../shared/error-texts';

/** Input of the import report dialog. */
export interface CollageImportReportData {
  warnings: readonly ImportWarning[];
}

/** Problems of a package import. Closes with `true` for "Open collage". */
@Component({
  selector: 'app-collage-import-report-dialog',
  imports: [MatDialogModule, MatButtonModule],
  template: `
    <h2 mat-dialog-title i18n="@@collages.importReport.title">Collage imported with problems</h2>
    <mat-dialog-content>
      <ul class="warnings">
        @for (message of messages; track $index) {
          <li>{{ message }}</li>
        }
      </ul>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton type="button" [mat-dialog-close]="false">
        <ng-container i18n="@@collages.importReport.close">Close</ng-container>
      </button>
      <button matButton="filled" type="button" cdkFocusInitial [mat-dialog-close]="true">
        <ng-container i18n="@@collages.importReport.open">Open collage</ng-container>
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .warnings {
      margin: 0;
      padding-left: 20px;
    }
  `,
})
export class CollageImportReportDialog {
  private readonly data = inject<CollageImportReportData>(MAT_DIALOG_DATA);

  protected readonly messages = this.data.warnings.map(({ key, params }) =>
    localizeError(
      key,
      params,
      $localize`:@@collages.importReport.unknown:A part of the package could not be imported (${key}:key:).`,
    ),
  );
}

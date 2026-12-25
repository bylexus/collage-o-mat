import { Component, inject, input, output } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { map, startWith } from 'rxjs';
import {
  FrameRatioFields,
  frameRatioFormGroup,
  frameRatioFromForm,
} from '../fields/frame-ratio-fields';
import { defaultFrameRatio, FrameRatio } from '../geometry/frame-ratio';

/**
 * Frame ratio for all photos: the ratio fields and "Apply to all photos". The ratio is not a
 * collage setting: the fields alone change nothing, only the button emits the ratio. It is
 * disabled without placed photos and with invalid custom numbers.
 */
@Component({
  selector: 'app-frame-ratio-settings-section',
  imports: [MatButtonModule, MatIconModule, FrameRatioFields],
  template: `
    <app-frame-ratio-fields [group]="form" />
    <button
      matButton="outlined"
      type="button"
      class="apply-to-all-button"
      [disabled]="!hasPlacedPhotos() || ratio() === null"
      (click)="apply()"
    >
      <mat-icon>aspect_ratio</mat-icon>
      <span i18n="@@editor.frameRatio.applyToAll">Apply to all photos</span>
    </button>
    <p class="settings-note" i18n="@@editor.frameRatio.applyToAllHint">
      Changes the frames of all photos once. Re-arranging sets the ratios again.
    </p>
  `,
  styleUrl: '../fields/panel-section.scss',
  styles: `
    .apply-to-all-button {
      align-self: flex-start;
    }
  `,
})
export class FrameRatioSettingsSection {
  /** True if at least one photo has a frame on the page (enables "Apply to all photos"). */
  readonly hasPlacedPhotos = input(false);

  /** "Apply to all photos": give the frames of all photos this ratio. */
  readonly applyToAll = output<FrameRatio>();

  protected readonly form = frameRatioFormGroup(
    inject(NonNullableFormBuilder),
    defaultFrameRatio(),
  );

  /** The ratio of the fields; `null` with invalid custom numbers. */
  protected readonly ratio = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => frameRatioFromForm(this.form)),
    ),
    { requireSync: true },
  );

  protected apply(): void {
    const ratio = this.ratio();
    if (ratio) {
      this.applyToAll.emit(ratio);
    }
  }
}

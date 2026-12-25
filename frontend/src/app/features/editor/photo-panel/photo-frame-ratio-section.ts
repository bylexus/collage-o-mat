import { Component, computed, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder } from '@angular/forms';
import { imageOrientation, isPlaced, Photo } from '../../../core/models/photo';
import {
  FrameRatioFields,
  frameRatioFormGroup,
  frameRatioFromForm,
} from '../fields/frame-ratio-fields';
import { syncFromInput } from '../fields/sync-from-input';
import {
  defaultFrameRatio,
  detectFrameRatio,
  FrameRatio,
  matchesFrameRatio,
} from '../geometry/frame-ratio';

/**
 * Frame ratio of the selected photo (presentational). It shows the ratio which agrees with the
 * frame. Emits `frameRatioChange` on a selection, a committed custom number and Escape.
 */
@Component({
  selector: 'app-photo-frame-ratio-section',
  imports: [FrameRatioFields],
  template: `
    <h3 class="panel-heading" i18n="@@editor.frameRatio.heading">Frame ratio</h3>

    <app-frame-ratio-fields [group]="form" (committed)="commit()" />
  `,
  styleUrl: './photo-section.scss',
  host: {
    // Escape closes the popover and removes the fields before they can commit: commit first.
    '(keydown.escape)': 'commitPending()',
  },
})
export class PhotoFrameRatioSection {
  readonly photo = input.required<Photo>();

  readonly frameRatioChange = output<FrameRatio>();

  protected readonly form = frameRatioFormGroup(
    inject(NonNullableFormBuilder),
    defaultFrameRatio(),
  );

  /** Changes only when the frame shape or the image in it changes (not when the photo is moved). */
  private readonly formSource = computed(() => this.photo(), { equal: sameFrameRatioSource });
  /** Photo whose ratio the form shows. */
  private shownPhotoId: number | null = null;

  constructor() {
    syncFromInput(this.formSource, (photo) => this.showRatio(photo));
  }

  /** Emits the ratio of the form; invalid fields are marked and nothing is emitted. */
  protected commit(): void {
    const ratio = frameRatioFromForm(this.form);
    if (ratio === null) {
      this.form.markAllAsTouched();
      return;
    }
    this.frameRatioChange.emit(ratio);
  }

  /** Escape: commits only edited fields (e.g. a custom number which is not committed yet). */
  protected commitPending(): void {
    if (this.form.dirty) {
      this.commit();
    }
  }

  /**
   * Shows the ratio of the frame. The selection of the user stays if the frame of the same photo
   * agrees with it (e.g. "Custom" 3 : 4 does not change to the preset 3:4).
   */
  private showRatio(photo: Photo): void {
    const { props } = photo;
    if (!isPlaced(props)) {
      return;
    }
    const detected = detectFrameRatio(props, photo);
    const current = this.shownPhotoId === photo.id ? frameRatioFromForm(this.form) : null;
    this.shownPhotoId = photo.id;
    if (current === null || !matchesFrameRatio(props, photo, current)) {
      this.form.reset(detected);
    } else if (current.kind === 'custom') {
      this.form.reset(current);
    } else {
      // A later switch to "Custom" starts with the ratio of the frame and does not change it.
      const { customWidth, customHeight } = detected;
      this.form.reset({ ...current, customWidth, customHeight });
    }
  }
}

/** True if both photos give the same ratio fields (see `formSource`). */
function sameFrameRatioSource(a: Photo, b: Photo): boolean {
  if (a.id !== b.id || a.widthPx !== b.widthPx || a.heightPx !== b.heightPx) {
    return false;
  }
  if (!isPlaced(a.props) || !isPlaced(b.props)) {
    return isPlaced(a.props) === isPlaced(b.props);
  }
  return (
    a.props.widthMm === b.props.widthMm &&
    a.props.heightMm === b.props.heightMm &&
    imageOrientation(a.props).rotationDeg === imageOrientation(b.props).rotationDeg
  );
}

import { CdkDrag, CdkDragEnd, CdkDragPreview, CdkDropList } from '@angular/cdk/drag-drop';
import { Component, computed, DestroyRef, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { isPlaced, Photo, photoThumbUrl } from '../../../core/models/photo';
import type { Point } from '../canvas/viewport';

/** A photo dragged out of the stash and the pointer position (client px) at the end of the drag. */
export interface StashDrop {
  id: number;
  point: Point;
}

/** Touch: press time (ms) before a drag starts, so that a swipe still scrolls the stash. */
const TOUCH_DRAG_DELAY_MS = 300;

/** One cell of the stash. */
interface StashItem {
  id: number;
  thumbUrl: string;
  /** The photo is on the canvas (on or beside the page). */
  onCanvas: boolean;
  /** Text alternative; the photos have no names, so the position in the stash. */
  label: string;
  selectLabel: string;
  addLabel: string;
  deleteLabel: string;
}

/**
 * Photo stash of the side panel (presentational): thumbs of all photos of the collage in import
 * order. Photos on the canvas are dimmed and marked; a click selects them on the canvas. The other
 * photos have an "Add to canvas" button and can be dragged out of the stash: the thumb stays in the
 * grid, the owner decides what the drop does. Escape cancels the drag. The order never changes.
 */
@Component({
  selector: 'app-photo-stash',
  imports: [CdkDrag, CdkDragPreview, CdkDropList, MatButtonModule, MatIconModule, MatTooltipModule],
  templateUrl: './photo-stash.html',
  styleUrl: './photo-stash.scss',
})
export class PhotoStash {
  /** All photos of the collage, also those that are not on the canvas. */
  readonly photos = input.required<readonly Photo[]>();
  readonly collageId = input.required<number>();
  /** Photo that is selected on the canvas; `null` if none. */
  readonly selectedPhotoId = input<number | null>(null);

  /** Click on a photo that is on the canvas: select it there. */
  readonly selectPhoto = output<number>();
  /** Add button of a photo that is not on the canvas: put it there. */
  readonly addPhoto = output<number>();
  /** A drag of a photo has started (`true`), or it has ended or was cancelled (`false`). */
  readonly dragActive = output<boolean>();
  /** A dragged photo was dropped, anywhere in the window. Not emitted for a cancelled drag. */
  readonly dropPhoto = output<StashDrop>();
  /** Delete button: delete the photo permanently (the owner asks for confirmation). */
  readonly deletePhoto = output<number>();

  protected readonly dragStartDelay = { touch: TOUCH_DRAG_DELAY_MS, mouse: 0 };
  /**
   * Escape was pressed during the running drag. The CDK cannot end a drag, so the preview is hidden
   * and the drop ignored.
   */
  protected readonly dragCancelled = signal(false);

  protected readonly addTooltip = $localize`:@@editor.stash.add:Add to canvas`;
  protected readonly deleteTooltip = $localize`:@@editor.stash.delete:Delete photo`;

  protected readonly items = computed<StashItem[]>(() =>
    this.photos().map((photo, index) => {
      const number = index + 1;
      return {
        id: photo.id,
        thumbUrl: photoThumbUrl(this.collageId(), photo.id),
        onCanvas: isPlaced(photo.props),
        label: $localize`:@@editor.stash.photoLabel:Photo ${number}:number:`,
        selectLabel: $localize`:@@editor.stash.selectLabel:Select photo ${number}:number: on the canvas`,
        addLabel: $localize`:@@editor.stash.addLabel:Add photo ${number}:number: to the canvas`,
        deleteLabel: $localize`:@@editor.stash.deleteLabel:Delete photo ${number}:number:`,
      };
    }),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stopListeningForEscape());
  }

  protected startDrag(): void {
    this.dragCancelled.set(false);
    // Capture phase on the window: before the shortcuts of the page (e.g. end of the swap mode).
    window.addEventListener('keydown', this.cancelOnEscape, true);
    this.dragActive.emit(true);
  }

  /** The pointer was released, or the system has taken over the touch (then nothing is dropped). */
  protected endDrag(id: number, { dropPoint, event }: CdkDragEnd): void {
    this.stopListeningForEscape();
    if (this.dragCancelled()) {
      return;
    }
    if (event.type !== 'touchcancel') {
      this.dropPhoto.emit({ id, point: dropPoint });
    }
    this.dragActive.emit(false);
  }

  private readonly cancelOnEscape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!this.dragCancelled()) {
      this.dragCancelled.set(true);
      this.dragActive.emit(false);
    }
  };

  private stopListeningForEscape(): void {
    window.removeEventListener('keydown', this.cancelOnEscape, true);
  }
}

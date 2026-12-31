import { CdkDrag, CdkDragEnd, CdkDragPreview, CdkDropList } from '@angular/cdk/drag-drop';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { isPlaced, Photo, photoThumbUrl } from '../../../core/models/photo';
import type { Point } from '../geometry/rect';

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
  /** Selection mode: the photo is the one that is to be selected. */
  pickLabel: string;
  menuLabel: string;
}

/**
 * Photo stash of the side panel (presentational): thumbs of all photos of the collage in import
 * order. Photos on the canvas are dimmed and marked; a click selects them on the canvas. The other
 * photos can be dragged out of the stash: the thumb stays in the grid, the owner decides what the
 * drop does. Escape cancels the drag. Each photo has a menu: "Add to canvas" (only if it is not on
 * the canvas), "Copy photo" and "Delete photo". The order never changes.
 *
 * Selection mode (`selectionHint` is set): the owner needs a photo. A bar at the top shows the hint
 * and "Cancel". Each photo, except the excluded one, is one button that emits `pickPhoto`; there
 * are no menus and no drag.
 */
@Component({
  selector: 'app-photo-stash',
  imports: [
    CdkDrag,
    CdkDragPreview,
    CdkDropList,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatTooltipModule,
  ],
  templateUrl: './photo-stash.html',
  styleUrl: './photo-stash.scss',
})
export class PhotoStash {
  /** All photos of the collage, also those that are not on the canvas. */
  readonly photos = input.required<readonly Photo[]>();
  readonly collageId = input.required<number>();
  /** Photo that is selected on the canvas; `null` if none. */
  readonly selectedPhotoId = input<number | null>(null);
  /** A photo is being copied: "Copy photo" is disabled. */
  readonly copying = input(false);
  /** Text of the selection mode (what the photo is selected for); `null`: no selection mode. */
  readonly selectionHint = input<string | null>(null);
  /** Selection mode: this photo cannot be selected; `null` if all can. */
  readonly excludedPhotoId = input<number | null>(null);

  /** Click on a photo that is on the canvas: select it there. */
  readonly selectPhoto = output<number>();
  /** "Add to canvas" of a photo that is not on the canvas: put it there. */
  readonly addPhoto = output<number>();
  /** A drag of a photo has started (`true`), or it has ended or was cancelled (`false`). */
  readonly dragActive = output<boolean>();
  /** A dragged photo was dropped, anywhere in the window. Not emitted for a cancelled drag. */
  readonly dropPhoto = output<StashDrop>();
  /** "Copy photo": make an independent copy of the photo. */
  readonly copyPhoto = output<number>();
  /** "Delete photo": delete the photo permanently (the owner asks for confirmation). */
  readonly deletePhoto = output<number>();
  /** Selection mode: a photo was selected. */
  readonly pickPhoto = output<number>();
  /** Selection mode: "Cancel". */
  readonly cancelSelection = output<void>();

  protected readonly dragStartDelay = { touch: TOUCH_DRAG_DELAY_MS, mouse: 0 };
  /**
   * Escape was pressed during the running drag. The CDK cannot end a drag, so the preview is hidden
   * and the drop ignored.
   */
  protected readonly dragCancelled = signal(false);

  protected readonly menuTooltip = $localize`:@@editor.stash.menu:Photo actions`;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly items = computed<StashItem[]>(() =>
    this.photos().map((photo, index) => {
      const number = index + 1;
      return {
        id: photo.id,
        thumbUrl: photoThumbUrl(this.collageId(), photo.id),
        onCanvas: isPlaced(photo.props),
        label: $localize`:@@editor.stash.photoLabel:Photo ${number}:number:`,
        selectLabel: $localize`:@@editor.stash.selectLabel:Select photo ${number}:number: on the canvas`,
        pickLabel: $localize`:@@editor.stash.pickLabel:Use photo ${number}:number:`,
        menuLabel: $localize`:@@editor.stash.menuLabel:Actions for photo ${number}:number:`,
      };
    }),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stopListeningForEscape());
  }

  /** Scrolls the cell of the photo into view after the next render (a new photo has none yet). */
  scrollToPhoto(id: number): void {
    afterNextRender(
      () => {
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        this.host.nativeElement
          .querySelector(`[data-photo-id="${id}"]`)
          ?.scrollIntoView({ block: 'nearest', behavior: reducedMotion ? 'auto' : 'smooth' });
      },
      { injector: this.injector },
    );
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

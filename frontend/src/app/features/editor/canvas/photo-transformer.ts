// Selection handles (rotate, resize) of the selected photo. Plain class without Angular.
import type { FrameArea, SnapAreas } from '../geometry/resize-box';
import { FrameTransformer } from './frame-transformer';
import type { PhotoView } from './photo-view';
import type { PressGestureTracker } from './press-gesture';
import type { TransformCallbacks } from './selection-transformer';
import type { ViewLayer } from './view-layer';

/** Smallest frame side (mm) the resize handles allow. */
const MIN_FRAME_SIZE_MM = 5;

/** Relative difference below which two frame aspects are equal (float noise). */
const ASPECT_TOLERANCE = 1e-6;

/**
 * Handles on the selected photo (see `FrameTransformer`): all eight resize handles; the regular form
 * is a square frame. Resizing snaps to the snap targets: the frame edge or, for the helper lines or
 * the object edges with `setSnapToPhoto`, the edge of the photo inside the border.
 */
export class PhotoTransformer extends FrameTransformer<PhotoView> {
  private linesSnapToPhoto = false;
  private objectsSnapToPhoto = false;

  constructor(layer: ViewLayer, gestures: PressGestureTracker, callbacks: TransformCallbacks) {
    super(layer, gestures, callbacks, { minSizeMm: MIN_FRAME_SIZE_MM });
  }

  /** What snaps to the helper lines and to the object edges: true = the photo inside the border, false = the frame. */
  setSnapToPhoto(lines: boolean, objects: boolean): void {
    this.linesSnapToPhoto = lines;
    this.objectsSnapToPhoto = objects;
  }

  protected override regularRatio(): number {
    return 1;
  }

  protected override snapAreas(view: PhotoView): SnapAreas {
    const photo: FrameArea = (widthMm, heightMm) => view.photoArea(widthMm, heightMm);
    return {
      lines: this.linesSnapToPhoto ? photo : null,
      objects: this.objectsSnapToPhoto ? photo : null,
    };
  }

  protected override keepsAspect(view: PhotoView): boolean {
    if (!this.startBox) {
      return true;
    }
    const box = view.frameBox();
    const change =
      (box.widthMm * this.startBox.heightMm) / (box.heightMm * this.startBox.widthMm) - 1;
    return Math.abs(change) < ASPECT_TOLERANCE;
  }
}

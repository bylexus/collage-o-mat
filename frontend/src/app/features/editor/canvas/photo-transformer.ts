// Selection handles (rotate, resize) of the selected photo. Plain class without Angular.
import type Konva from 'konva/lib/Core';
import type { FrameBox } from '../geometry/transform';
import { FrameTransformer } from './frame-transformer';
import type { PhotoView } from './photo-view';
import type { PressGestureTracker } from './press-gesture';

/** Smallest frame side (mm) the resize handles allow. */
const MIN_FRAME_SIZE_MM = 5;

/** Relative difference below which two frame aspects are equal (float noise). */
const ASPECT_TOLERANCE = 1e-6;

/**
 * Transform events of the handles; `keepAspect` is true while the frame has the aspect from before
 * the transform (rotation, resize with Shift).
 */
export interface PhotoTransformerCallbacks {
  /** After each pointer move of a transform, with the frame as Konva has scaled/rotated it. */
  onTransform: (view: PhotoView, box: FrameBox, keepAspect: boolean) => void;
  /** Once when the transform ends (also after a press on a handle without movement). */
  onTransformEnd: (view: PhotoView, box: FrameBox, keepAspect: boolean) => void;
}

/**
 * Handles on the selected photo (see `FrameTransformer`): all eight resize handles; the regular form
 * is a square frame. Resizing snaps to the snap targets.
 */
export class PhotoTransformer extends FrameTransformer<PhotoView> {
  constructor(
    layer: Konva.Layer,
    gestures: PressGestureTracker,
    private readonly callbacks: PhotoTransformerCallbacks,
  ) {
    super(layer, gestures, { minSizeMm: MIN_FRAME_SIZE_MM });
  }

  protected override transformed(view: PhotoView): void {
    this.callbacks.onTransform(view, view.frameBox(), this.keepsAspect(view));
  }

  protected override transformEnded(view: PhotoView): void {
    this.callbacks.onTransformEnd(view, view.frameBox(), this.keepsAspect(view));
  }

  protected override regularRatio(): number {
    return 1;
  }

  private keepsAspect(view: PhotoView): boolean {
    if (!this.startBox) {
      return true;
    }
    const box = view.frameBox();
    const change =
      (box.widthMm * this.startBox.heightMm) / (box.heightMm * this.startBox.widthMm) - 1;
    return Math.abs(change) < ASPECT_TOLERANCE;
  }
}

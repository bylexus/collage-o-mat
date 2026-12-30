// Selection handles (rotate, resize) of the selected shape. Plain class without Angular.
import type { FrameBox } from '../geometry/transform';
import { FrameTransformer } from './frame-transformer';
import type { PressGestureTracker } from './press-gesture';
import { MIN_SHAPE_SIZE_MM } from './scene';
import type { ShapeView } from './shape-view';
import type { ViewLayer } from './view-layer';

/** Transform events of the handles. */
export interface ShapeTransformerCallbacks {
  /** Width / height of the regular form of the shape (see `regularRatio`). */
  regularRatio: (view: ShapeView) => number;
  /** A press on a handle, before the first change. */
  onTransformStart: (view: ShapeView) => void;
  /** After each pointer move of a transform, with the box as Konva has scaled/rotated it. */
  onTransform: (view: ShapeView, box: FrameBox) => void;
  /** Once when the transform ends (also after a press on a handle without movement). */
  onTransformEnd: (view: ShapeView, box: FrameBox) => void;
}

/** Handles on the selected shape (see `FrameTransformer`): as for photos. */
export class ShapeTransformer extends FrameTransformer<ShapeView> {
  constructor(
    layer: ViewLayer,
    gestures: PressGestureTracker,
    private readonly callbacks: ShapeTransformerCallbacks,
  ) {
    super(layer, gestures, { minSizeMm: MIN_SHAPE_SIZE_MM });
  }

  protected override transformStarted(view: ShapeView): void {
    super.transformStarted(view);
    this.callbacks.onTransformStart(view);
  }

  protected override transformed(view: ShapeView): void {
    this.callbacks.onTransform(view, view.frameBox());
  }

  protected override transformEnded(view: ShapeView): void {
    this.callbacks.onTransformEnd(view, view.frameBox());
  }

  protected override regularRatio(view: ShapeView): number {
    return this.callbacks.regularRatio(view);
  }
}

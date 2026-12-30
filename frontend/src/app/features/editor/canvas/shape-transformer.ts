// Selection handles (rotate, resize) of the selected shape. Plain class without Angular.
import { regularRatio } from '../geometry/shape-contour';
import { FrameTransformer } from './frame-transformer';
import type { PressGestureTracker } from './press-gesture';
import { MIN_SHAPE_SIZE_MM } from './scene';
import type { TransformCallbacks } from './selection-transformer';
import type { ShapeView } from './shape-view';
import type { ViewLayer } from './view-layer';

/** Handles on the selected shape (see `FrameTransformer`): as for photos. */
export class ShapeTransformer extends FrameTransformer<ShapeView> {
  constructor(layer: ViewLayer, gestures: PressGestureTracker, callbacks: TransformCallbacks) {
    super(layer, gestures, callbacks, { minSizeMm: MIN_SHAPE_SIZE_MM });
  }

  protected override regularRatio(view: ShapeView): number {
    return view.shownProps ? regularRatio(view.shownProps.form) : 1;
  }
}

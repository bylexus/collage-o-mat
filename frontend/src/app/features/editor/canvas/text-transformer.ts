// Selection handles (rotate, box width) of the selected text. Plain class without Angular.
import type { PressGestureTracker } from './press-gesture';
import { MIN_TEXT_WIDTH_MM } from './scene';
import { SelectionTransformer, TransformCallbacks } from './selection-transformer';
import type { TextView } from './text-view';
import type { ViewLayer } from './view-layer';

/** Only the side handles: they change the box width (the text wraps again, the font size stays). */
const TEXT_ANCHORS = ['middle-left', 'middle-right'];

/**
 * Handles on the selected text (see `SelectionTransformer`): the rotation handle and the two side
 * handles. A side handle is shown by Konva as `scaleX` of the text group; the owner turns it into
 * the box width on every move (live re-wrap, scale reset to 1). The handles fit the text box
 * without the outline stroke.
 */
export class TextTransformer extends SelectionTransformer<TextView> {
  constructor(layer: ViewLayer, gestures: PressGestureTracker, callbacks: TransformCallbacks) {
    super(layer, gestures, callbacks, {
      minSizeMm: MIN_TEXT_WIDTH_MM,
      enabledAnchors: TEXT_ANCHORS,
      ignoreStroke: true,
    });
  }
}

// Konva group of an element with a fixed frame (photo, shape). Plain module without Angular.
import Konva from 'konva/lib/Core';
import type { GetClientRectConfig } from 'konva/lib/Node';
import type { IRect } from 'konva/lib/types';

/**
 * A group that reports `frameBounds` (frame-local mm) as its bounds instead of the measurement of
 * its children. Konva measures a group by its children and ignores clips, so drawn parts can reach
 * out of the frame (photo corners, a turned image) or stay inside it (the contour of a shape). The
 * selection transformer (box, handles, resize snapping and scaling) and `bottomCentreOf` then see
 * the frame only. Measuring for drawing (`_forDrawing`, isolated groups) keeps Konva's own result.
 */
export class FrameGroup extends Konva.Group {
  /** Rect to report as bounds in frame-local mm; `null` = Konva's measurement of the children. */
  frameBounds: IRect | null = null;

  override getClientRect(config: GetClientRectConfig = {}): IRect {
    const bounds = this.frameBounds;
    if (!bounds || config._forDrawing) {
      return super.getClientRect(config);
    }
    return config.skipTransform ? { ...bounds } : this._transformedRect(bounds, config.relativeTo);
  }
}

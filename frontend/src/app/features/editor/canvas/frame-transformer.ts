// Shared base of the handles of elements with a frame (photo, shape). Plain class without Angular.
import type Konva from 'konva/lib/Core';
import type { Box } from 'konva/lib/shapes/Transformer';
import {
  FrameArea,
  isEdgeAnchor,
  isResizeAnchor,
  minSizeBox,
  ratioFrameArea,
  ratioResizeBox,
  restoreSideBox,
  snapResizeBox,
} from '../geometry/resize-box';
import type { SnapTargets } from '../geometry/snap-grid';
import type { FrameBox } from '../geometry/transform';
import { SNAP_DISTANCE_PX } from './canvas-theme';
import { SelectionTransformer, TransformableView } from './selection-transformer';

/** A view with a frame that the handles resize. */
export interface FrameView extends TransformableView {
  /** The frame as Konva has scaled/rotated it (mm). */
  frameBox(): FrameBox;
}

/**
 * All eight resize handles (see `SelectionTransformer`): a corner handle follows the pointer and
 * changes both sides, an edge handle changes one side. Keys, for all resize handles:
 * - Shift: the frame keeps the aspect it had before the transform.
 * - Cmd on Apple platforms, else Ctrl: the regular form (`regularRatio`); wins over Shift.
 * - Alt/Option: around the centre (Konva) and without snapping; also together with the others.
 *
 * With a fixed aspect, an edge handle also changes the other side, symmetric about the frame axis
 * (see `ratioResizeBox`). A change of the keys has an effect at the next pointer move; without the
 * key again, the gesture continues as if it had not been held.
 *
 * With snap targets (`setSnapTargets`: snap grid, helper lines) a resize snaps for frames rotated by
 * a multiple of 90°, only for a moved edge within `SNAP_DISTANCE_PX` of a line (at the current zoom);
 * a helper line wins over a grid line. A corner handle snaps both moved edges, each to its own line;
 * with a fixed aspect only one of them (see `snapResizeRect`), the other side follows. The opposite
 * edge or corner stays. A subclass can give an area inside the frame that snaps to the helper lines
 * in place of the frame (`lineSnapArea`); the grid always takes the frame edge.
 */
export abstract class FrameTransformer<V extends FrameView> extends SelectionTransformer<V> {
  /** The frame before the running transform (mm). */
  protected startBox: FrameBox | null = null;
  /** True once a key has fixed the aspect in the running transform. */
  private aspectWasFixed = false;
  private snapTargets: SnapTargets | null = null;

  /** The snap targets for resizing, or `null` (free resize). */
  setSnapTargets(targets: SnapTargets | null): void {
    this.snapTargets = targets;
  }

  /** True if the node is one of the resize handles (not a rotation handle). */
  isResizeHandle(node: Konva.Node): boolean {
    return this.owns(node) && isResizeAnchor(node.name().split(' ')[0]);
  }

  /** Width / height of the regular form of the element. */
  protected abstract regularRatio(view: V): number;

  /** Hook: the area of the frame that snaps to the helper lines; `null` (default): the full frame. */
  protected lineSnapArea(_view: V): FrameArea | null {
    return null;
  }

  protected override transformStarted(view: V): void {
    this.startBox = view.frameBox();
    this.aspectWasFixed = false;
  }

  /** No change for the rotation handles. */
  protected override adjustBox(newBox: Box): Box {
    const anchor = this.activeAnchor();
    if (!isResizeAnchor(anchor)) {
      return newBox;
    }
    const ratio = this.fixedRatio();
    if (ratio === null) {
      const limit = (box: Box) => minSizeBox(box, anchor, this.altPressed, this.minSizePx());
      const box = this.aspectWasFixed ? this.restoreSide(newBox, anchor) : newBox;
      // Limited before the snap, too: a side that is too small must not stop the snap of the other.
      return limit(this.snapBox(limit(box), anchor, null));
    }
    this.aspectWasFixed = true;
    const fix = (box: Box) => ratioResizeBox(box, anchor, ratio, this.altPressed, this.minSizePx());
    // An edge snaps first, the other side follows; a corner snaps the box with its aspect.
    return isEdgeAnchor(anchor)
      ? fix(this.snapBox(newBox, anchor, ratio))
      : fix(this.snapBox(fix(newBox), anchor, ratio));
  }

  /** The aspect (width / height) the held keys ask for, or `null` (free resize). */
  private fixedRatio(): number | null {
    if (this.primaryPressed && this.view) {
      return this.regularRatio(this.view);
    }
    return this.shiftPressed && this.startBox
      ? this.startBox.widthMm / this.startBox.heightMm
      : null;
  }

  /**
   * The box snapped for the active handle; unchanged with Alt or without snap targets. `ratio`: the
   * fixed aspect or `null`. A corner box must have it already; an edge box gets it after the snap.
   */
  private snapBox(box: Box, anchor: string, ratio: number | null): Box {
    const layer = this.transformer.getLayer();
    if (!this.snapTargets || this.altPressed || !layer) {
      return box;
    }
    const scale = layer.getAbsoluteScale().x;
    const origin = layer.getAbsoluteTransform().point({ x: 0, y: 0 });
    const area = this.view ? this.lineSnapArea(this.view) : null;
    return snapResizeBox(
      box,
      anchor,
      ratio !== null,
      this.snapTargets,
      SNAP_DISTANCE_PX / scale,
      { scale, x: origin.x, y: origin.y },
      area && ratio !== null && isEdgeAnchor(anchor) ? ratioFrameArea(area, anchor, ratio) : area,
    );
  }

  /** After a fixed aspect: an edge handle gets the other side back from before the transform. */
  private restoreSide(box: Box, anchor: string): Box {
    const scale = this.transformer.getStage()?.scaleX() ?? 1;
    return this.startBox
      ? restoreSideBox(box, anchor, this.startBox.widthMm * scale, this.startBox.heightMm * scale)
      : box;
  }

  /** Konva name of the handle of the running transform (`''`: none). */
  private activeAnchor(): string {
    return this.transformer.getActiveAnchor() ?? '';
  }
}

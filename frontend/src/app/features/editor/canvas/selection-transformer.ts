// Shared base of the selection handles (photo, shape, text). Plain class without Angular.
import type Konva from 'konva/lib/Core';
import { Transformer } from 'konva/lib/shapes/Transformer';
import type { Box, TransformerConfig } from 'konva/lib/shapes/Transformer';
import type { Vector2d } from 'konva/lib/types';
import { normalizeRotationDeg } from '../geometry/transform';
import type { FrameBox } from '../geometry/transform';
import { primaryModifierKey } from '../shortcuts';
import { HANDLE_FILL, SELECTION_COLOR, SELECTION_STROKE_PX } from './canvas-theme';
import type { ElementView } from './element-view';
import type { PressGestureTracker } from './press-gesture';
import type { ViewLayer } from './view-layer';

/** Angles (degrees) the rotation handle and the rotation with 2 fingers snap to. */
const ROTATION_SNAPS_DEG = [0, 90, 180, 270];
/** A rotation snaps when it is closer than this to a snap angle (degrees). */
const ROTATION_SNAP_TOLERANCE_DEG = 4;
/** Side of the square handles (screen px). */
const ANCHOR_SIZE_PX = 10;
/** Distance of the rotation handle above the box (screen px). */
const ROTATE_ANCHOR_OFFSET_PX = 30;

/** Transform events of the handles to their owner. */
export interface TransformCallbacks {
  /** A press on a handle, before the first change. */
  onTransformStart(view: ElementView): void;
  /**
   * After each pointer move of a transform, with the box as Konva has scaled/rotated it. `keepAspect`
   * is true while the box has the aspect from before the transform (only checked for photos).
   */
  onTransform(view: ElementView, box: FrameBox, keepAspect: boolean): void;
  /** Once when the transform ends (also after a press on a handle without movement). */
  onTransformEnd(view: ElementView, box: FrameBox, keepAspect: boolean): void;
}

/** What differs between the handles of the element kinds. */
interface SelectionTransformerOptions {
  /** Smallest box side (mm) the resize handles allow. */
  minSizeMm: number;
  /** Resize handles; Konva's default (all eight) if omitted. */
  enabledAnchors?: string[];
  /** True: the handles fit the box without the stroke of the shapes (e.g. a text outline). */
  ignoreStroke?: boolean;
}

/**
 * Konva transformer whose own draw requests do not count as a change of the page (see `ViewLayer`):
 * the handles are above all elements. Konva requests these draws outside the calls of the owner: in
 * the frame after a change of the element, and after `transformend`.
 */
class HandlesTransformer extends Transformer {
  constructor(
    private readonly viewLayer: ViewLayer,
    config: TransformerConfig,
  ) {
    super(config);
  }

  override _update(): void {
    // Konva calls it in its constructor, too, before the field is set.
    if (this.viewLayer) {
      this.viewLayer.withoutContentChange(() => super._update());
    } else {
      super._update();
    }
  }

  override _removeEvents(event?: unknown): void {
    this.viewLayer.withoutContentChange(() => super._removeEvents(event));
  }
}

/**
 * A `Konva.Transformer` on the selected element with the look and behaviour all element kinds
 * share: rotation handle (snaps at 0/90/180/270°; Alt/Option held: free rotation), no flipping, a minimum box size, handles and
 * border in screen px (same size at any zoom). A transform marks the press as a gesture (no click
 * selection afterwards) and keeps the view in its gesture state from start to end.
 *
 * Konva shows a transform as a scale of the view's group; the owner gets the box and converts
 * it into props (and resets the scale by redrawing the view).
 */
export abstract class SelectionTransformer<V extends ElementView> {
  protected readonly transformer: Transformer;
  protected view: V | null = null;
  /** Alt/Option state of the latest pointer move of a transform (snapping off while held). */
  protected altPressed = false;
  /** Shift state of the latest pointer move of a transform. */
  protected shiftPressed = false;
  /** State of the main modifier key (Cmd or Ctrl) at the latest pointer move of a transform. */
  protected primaryPressed = false;

  constructor(
    layer: ViewLayer,
    private readonly gestures: PressGestureTracker,
    private readonly callbacks: TransformCallbacks,
    private readonly options: SelectionTransformerOptions,
  ) {
    const config: TransformerConfig = {
      flipEnabled: false,
      // Corner handles follow the pointer; Shift keeps the ratio (Konva's default behaviour).
      keepRatio: false,
      rotationSnaps: ROTATION_SNAPS_DEG,
      rotationSnapTolerance: ROTATION_SNAP_TOLERANCE_DEG,
      rotateAnchorOffset: ROTATE_ANCHOR_OFFSET_PX,
      anchorSize: ANCHOR_SIZE_PX,
      anchorFill: HANDLE_FILL,
      anchorStroke: SELECTION_COLOR,
      borderStroke: SELECTION_COLOR,
      borderStrokeWidth: SELECTION_STROKE_PX,
      ignoreStroke: options.ignoreStroke ?? false,
      boundBoxFunc: (oldBox, newBox) => this.limitSize(oldBox, this.adjustBox(newBox)),
    };
    if (options.enabledAnchors) {
      config.enabledAnchors = options.enabledAnchors;
    }
    this.transformer = new HandlesTransformer(layer, config);
    // Konva's `boundBoxFunc` gets no event. The anchor bound function gets the native event of the
    // same pointer move and runs before the rotation snap and `boundBoxFunc`; it only reads the
    // Alt key (rotation snaps off while held), Shift and Cmd/Ctrl, the anchor is not bound.
    this.transformer.anchorDragBoundFunc((_oldPos: Vector2d, newPos: Vector2d, event: unknown) => {
      this.altPressed = isKeyHeld(event, 'altKey');
      this.shiftPressed = isKeyHeld(event, 'shiftKey');
      this.primaryPressed = isKeyHeld(event, primaryModifierKey());
      this.transformer.rotationSnaps(this.altPressed ? [] : ROTATION_SNAPS_DEG);
      return newPos;
    });
    this.transformer.on('transformstart', () => this.onTransformStart());
    this.transformer.on('transform', () => this.onTransform());
    this.transformer.on('transformend', () => this.onTransformEnd());
    layer.add(this.transformer);
  }

  /** The Konva node of the handles. */
  get node(): Konva.Node {
    return this.transformer;
  }

  /** Shows the handles on a view, or hides them (`null`). */
  attach(view: V | null): void {
    if (view === this.view) {
      return;
    }
    this.view = view;
    this.transformer.nodes(view ? [view.group] : []);
  }

  /**
   * Shows or hides the resize and rotation handles; without them only the selection frame is
   * shown and the box cannot be transformed.
   */
  setHandlesEnabled(enabled: boolean): void {
    if (this.transformer.resizeEnabled() !== enabled) {
      this.transformer.resizeEnabled(enabled);
      this.transformer.rotateEnabled(enabled);
    }
  }

  /** Lays the handles out again (after the attached view was redrawn) and puts them in front. */
  refresh(): void {
    this.transformer.moveToTop();
    if (this.view) {
      this.transformer.forceUpdate();
    }
  }

  /** True if the node is part of the transformer (handle, border). */
  owns(node: Konva.Node): boolean {
    return node === this.transformer || this.transformer.isAncestorOf(node);
  }

  destroy(): void {
    this.transformer.destroy();
  }

  /** Hook: a transform of the view starts (before the first step). */
  protected transformStarted(_view: V): void {
    // Nothing by default.
  }

  /**
   * Hook: changes the box of one transform step (resize or rotation; screen px, see Konva's
   * `boundBoxFunc`) before the minimum size is checked. Unchanged by default.
   */
  protected adjustBox(newBox: Box): Box {
    return newBox;
  }

  /** Hook: true while the box has the aspect from before the transform. */
  protected keepsAspect(_view: V): boolean {
    return true;
  }

  /** Smallest box side in screen px (at the current zoom). */
  protected minSizePx(): number {
    return this.options.minSizeMm * (this.transformer.getStage()?.scaleX() ?? 1);
  }

  private onTransformStart(): void {
    if (this.view) {
      this.view.beginGesture();
      this.transformStarted(this.view);
      this.callbacks.onTransformStart(this.view);
    }
  }

  private onTransform(): void {
    this.gestures.markGesture();
    if (this.view) {
      this.callbacks.onTransform(this.view, this.view.frameBox(), this.keepsAspect(this.view));
    }
  }

  private onTransformEnd(): void {
    const view = this.view;
    if (view) {
      view.endGesture();
      this.callbacks.onTransformEnd(view, view.frameBox(), this.keepsAspect(view));
    }
  }

  /**
   * Keeps the previous box when a side would shrink below the minimum size. Boxes are in screen
   * px. A box that is already smaller can still grow (or keep its size, e.g. a low text box).
   */
  private limitSize(oldBox: Box, newBox: Box): Box {
    const minSizePx = this.minSizePx();
    const tooSmall =
      shrinksBelow(oldBox.width, newBox.width, minSizePx) ||
      shrinksBelow(oldBox.height, newBox.height, minSizePx);
    return tooSmall ? oldBox : newBox;
  }
}

/** The angle (degrees) snapped as with the rotation handle; unchanged if no snap angle is near. */
export function snapRotationDeg(rotationDeg: number): number {
  const isNear = (snapDeg: number) =>
    Math.abs(normalizeRotationDeg(rotationDeg - snapDeg)) < ROTATION_SNAP_TOLERANCE_DEG;
  return ROTATION_SNAPS_DEG.find(isNear) ?? rotationDeg;
}

/** True if a side gets smaller than before and smaller than `min`. */
function shrinksBelow(oldSide: number, newSide: number, min: number): boolean {
  const side = Math.abs(newSide);
  return side < min && side < Math.abs(oldSide);
}

/** True if the native event of a pointer move has the key held. */
function isKeyHeld(event: unknown, key: 'altKey' | 'shiftKey' | 'metaKey' | 'ctrlKey'): boolean {
  return (
    typeof event === 'object' &&
    event !== null &&
    key in event &&
    (event as Record<typeof key, unknown>)[key] === true
  );
}

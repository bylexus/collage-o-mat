// Shared base of the Konva views of the elements (photo, text, shape). Plain classes without Angular.
import type Konva from 'konva/lib/Core';
import type { Node as KonvaNode } from 'konva/lib/Node';
import type { ElementFillSettings, PageSize } from '../../../core/models/collage';
import type { Rect } from '../geometry/rect';
import type { FrameBox } from '../geometry/transform';
import { hasImageFill } from '../fill';
import type { EditorSelection } from '../selection';
import { DRAG_THRESHOLD_PX } from './canvas-theme';
import { FrameGroup } from './frame-group';
import { isLoaded } from './image-cache';

/** The selection of a photo, text or shape: its kind and id. */
export type ElementSelection = Extract<EditorSelection, { kind: 'photo' | 'text' | 'shape' }>;

/** Drag events of a view to its owner. */
export interface ElementViewEvents {
  onDragStart(view: ElementView): void;
  /**
   * After each drag step (Konva has moved the group, before the layer is drawn): the owner may
   * adjust the position. `event` is the native pointer event of the step.
   */
  onDragMove(view: ElementView, event: Event | undefined): void;
  onDragEnd(view: ElementView): void;
}

/** Konva name of the element groups. */
const ELEMENT_NAME = 'element';

/** The element group that contains the node (or is the node), or `null`. */
export function elementGroupOf(node: Konva.Node): KonvaNode | null {
  return node.findAncestor(`.${ELEMENT_NAME}`, true) ?? null;
}

/**
 * The view of one element with the props `P`: a draggable group at the centre of its box, rotated
 * around the centre. Lengths are mm; the local origin is the top-left corner of the box.
 */
export abstract class ElementView<P = unknown> {
  /** Position, rotation, drag (the node all other code uses). */
  readonly group: FrameGroup;
  /** Props of the last `showProps`; `null` before. */
  protected props: P | null = null;
  /** Page of the last `update` (a frosted glass uses only pixels inside it); `null` before. */
  protected page: PageSize | null = null;
  /** True while a drag or transform changes the group; `update` then keeps the gesture's geometry. */
  private inGesture = false;

  /** @param events drag events; without them the view is static (not draggable, e.g. the export). */
  constructor(
    readonly selection: ElementSelection,
    events?: ElementViewEvents,
  ) {
    this.group = new FrameGroup({
      name: ELEMENT_NAME,
      draggable: events !== undefined,
      dragDistance: DRAG_THRESHOLD_PX,
    });
    if (events) {
      this.group.on('dragstart', () => events.onDragStart(this));
      this.group.on('dragmove', (event) => events.onDragMove(this, event.evt));
      this.group.on('dragend', () => events.onDragEnd(this));
    }
  }

  /** Box width and height in mm (as drawn, without a pending transformer scale). */
  abstract get widthMm(): number;
  abstract get heightMm(): number;

  /** Draws the element with the props (scale reset to 1). */
  abstract showProps(props: P): void;

  /** Bounding box (world mm) of all that the element paints now. */
  abstract visualBounds(): Rect;

  /** The props that are drawn now. */
  get shownProps(): P | null {
    return this.props;
  }

  /** Shows the props of the scene; ignored while a gesture changes this element. */
  update(props: P, page: PageSize): void {
    this.page = page;
    if (!this.inGesture) {
      this.showProps(props);
    }
  }

  /**
   * The box as currently drawn, including a move or transformer scale not yet committed. The
   * rotation is Konva's (not normalized).
   */
  frameBox(): FrameBox {
    return {
      cxMm: this.group.x(),
      cyMm: this.group.y(),
      widthMm: this.widthMm * Math.abs(this.group.scaleX()),
      heightMm: this.heightMm * Math.abs(this.group.scaleY()),
      rotationDeg: this.group.rotation(),
    };
  }

  setDraggable(draggable: boolean): void {
    if (this.group.draggable() !== draggable) {
      this.group.draggable(draggable);
    }
  }

  /** A drag or transform starts: scene updates must not reset the geometry until `endGesture`. */
  beginGesture(): void {
    this.inGesture = true;
  }

  endGesture(): void {
    this.inGesture = false;
  }

  destroy(): void {
    this.group.destroy();
  }

  /** Puts the group at the centre of the box and resets its scale; call it when the size is known. */
  protected placeGroup({ cxMm, cyMm, rotationDeg }: Omit<FrameBox, 'widthMm' | 'heightMm'>): void {
    this.group.setAttrs({ x: cxMm, y: cyMm, scaleX: 1, scaleY: 1, rotation: rotationDeg });
    this.centreOrigin();
  }

  /** Puts the group origin at the box centre (rotation around the centre). */
  protected centreOrigin(): void {
    this.group.offset({ x: this.widthMm / 2, y: this.heightMm / 2 });
  }
}

/** The view of an element whose fill can be an image (text, shape). */
export abstract class FilledElementView<
  P extends ElementFillSettings = ElementFillSettings,
> extends ElementView<P> {
  /** Loaded image of the image fill (see `setImage`). */
  private image: HTMLImageElement | null = null;

  /**
   * Sets the source image of the image fill (`null`: none). It is drawn once it has loaded and the
   * type is `image` with a photo; call again after the load to show it.
   */
  setImage(image: HTMLImageElement | null): void {
    const loaded = image && isLoaded(image) ? image : null;
    if (loaded === this.image) {
      return;
    }
    this.image = loaded;
    if (this.props) {
      this.applyLook(this.props);
    }
  }

  /** The image that fills the element, or `null` (other type, no photo, not loaded). */
  protected drawnImage(props: P): HTMLImageElement | null {
    return hasImageFill(props) ? this.image : null;
  }

  /** Sets all of the look (fill, lines, shadow, glass); the group is not changed. */
  protected abstract applyLook(props: P): void;
}

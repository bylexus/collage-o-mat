// Konva nodes of one geometric shape. Plain class without Angular; owned by `CollageRenderer`.
import type { Context } from 'konva/lib/Context';
import Konva from 'konva/lib/Core';
import { Shape } from 'konva/lib/Shape';
import type { FillSettings, PageSize } from '../../../core/models/collage';
import type { ShapeProps } from '../../../core/models/shape';
import { fillWithoutImage, glassFade, hasImageFill, isFillTransparent } from '../fill';
import { clamp, nonNegative } from '../geometry/numbers';
import { pageRect, Rect } from '../geometry/rect';
import { ContourPath, shapeRadiusMm, traceContour } from '../geometry/shape-contour';
import type { FrameBox } from '../geometry/transform';
import { BackdropBlur } from './backdrop-blur';
import { DRAG_THRESHOLD_PX } from './canvas-theme';
import { ContourShadow, MITER_LIMIT } from './contour-shadow';
import { fillAttrs, fillPaint } from './fill-attrs';
import { FrameGroup } from './frame-group';
import { isLoaded } from './image-cache';
import { BlurredFill, imageFillAttrs } from './image-pattern';
import { visualBounds } from './visual-bounds';

/** Konva name of the shape groups. */
const SHAPE_NAME = 'shape';
/** Any opaque colour: erasers, glass masks and the hit fill. */
const OPAQUE = '#000000';

/** The shape group that contains the node (or is the node), or `null`. */
export function shapeGroupOf(node: Konva.Node): Konva.Node | null {
  return node.findAncestor(`.${SHAPE_NAME}`, true) ?? null;
}

/** Drag events of a shape view to its owner. */
export interface ShapeViewEvents {
  onDragStart: (view: ShapeView) => void;
  /**
   * After each drag step (Konva has moved the group, before the layer is drawn): the owner may
   * adjust the position. `event` is the native pointer event of the step.
   */
  onDragMove: (view: ShapeView, event: Event | undefined) => void;
  onDragEnd: (view: ShapeView) => void;
}

/**
 * The Konva nodes of one shape: a group at the box centre (rotated, draggable) with custom shapes
 * that all use the same contour (`traceContour`), in this order:
 * 1. `capture`: reads and blurs what the layer holds below the box (before the own shadow),
 * 2. `shadow`: only the drop shadow of the contour (`ContourShadow`),
 * 3. `glass`: the blurred backdrop, clipped to the contour,
 * 4. `body`: the fill, and with a border the ring inside the contour,
 * 5. `hit`: draws nothing; the click area is the contour, also with a transparent fill.
 *
 * With a border, `body` is an isolated group clipped to the contour: the fill (over the box), then
 * `eraser` removes the band of the border from it (`destination-out`), then `ring` adds the border
 * there (`lighter`). So the fill is not visible below a transparent border, and the two anti-aliased
 * edges add up exactly (no seam inside, no hairline of the fill at the outer edge). The band is a
 * stroke of double width, of which the clip keeps the inner half.
 *
 * Frame-local coordinates are mm with the origin at the top-left box corner. All lengths are world
 * mm. The bounds of the group are the box (`FrameGroup`), also where the contour does not reach it.
 */
export class ShapeView {
  /** Position, rotation, drag (the node all other code uses). */
  readonly group: FrameGroup;
  private readonly capture: Shape;
  private readonly shadow: Shape;
  private readonly glass: Shape;
  private readonly body: Konva.Group;
  private readonly fill: Shape;
  private readonly eraser: Shape;
  private readonly ring: Shape;
  private readonly hit: Shape;
  private readonly backdrop = new BackdropBlur();
  private readonly contourShadow = new ContourShadow();
  /** Props of the last `showProps`. */
  private props: ShapeProps | null = null;
  /** Page of the last `update` (the glass uses only pixels inside it); `null` before. */
  private page: PageSize | null = null;
  /** Loaded image of the image fill (see `setImage`). */
  private image: HTMLImageElement | null = null;
  /** Last blurred copy of the fill image; `null` while the drawn fill has no blur. */
  private blurred: BlurredFill | null = null;
  /** Blur of the glass in mm (0 = no glass). */
  private glassBlurMm = 0;
  /** Strength of a glass that fades with the gradient of the fill / border; `null` = full. */
  private fillFade: FillSettings | null = null;
  private borderFade: FillSettings | null = null;
  /** True while a drag or transform changes the group; `update` then keeps the gesture's geometry. */
  private inGesture = false;

  /** @param events drag events; without them the view is static (not draggable, e.g. the export). */
  constructor(
    readonly id: string,
    events?: ShapeViewEvents,
  ) {
    this.group = new FrameGroup({
      name: SHAPE_NAME,
      draggable: events !== undefined,
      dragDistance: DRAG_THRESHOLD_PX,
    });
    // No size (capture, shadow, glass, hit): not in the bounds of the group.
    this.capture = new Shape({
      listening: false,
      sceneFunc: (context, shape) => this.captureBackdrop(context, shape),
    });
    this.shadow = new Shape({
      listening: false,
      sceneFunc: (context, shape) => this.castShadow(context, shape),
    });
    this.glass = new Shape({ listening: false, sceneFunc: (context) => this.drawGlass(context) });
    this.fill = new Shape({
      listening: false,
      perfectDrawEnabled: false,
      sceneFunc: (context, shape) => {
        context.beginPath();
        this.trace(context);
        context.fillShape(shape);
      },
    });
    this.eraser = new Shape({
      listening: false,
      perfectDrawEnabled: false,
      globalCompositeOperation: 'destination-out',
      sceneFunc: (context) => this.strokeBorder(context, OPAQUE),
    });
    this.ring = new Shape({
      listening: false,
      perfectDrawEnabled: false,
      globalCompositeOperation: 'lighter',
      sceneFunc: (context) => this.strokeBorderPaint(context),
    });
    this.hit = new Shape({
      fill: OPAQUE,
      sceneFunc: () => undefined,
      hitFunc: (context, shape) => {
        context.beginPath();
        this.trace(context);
        context.fillShape(shape);
      },
    });
    this.body = new Konva.Group();
    this.body.add(this.fill, this.eraser, this.ring);
    this.group.add(this.capture, this.shadow, this.glass, this.body, this.hit);
    if (events) {
      this.group.on('dragstart', () => events.onDragStart(this));
      this.group.on('dragmove', (event) => events.onDragMove(this, event.evt));
      this.group.on('dragend', () => events.onDragEnd(this));
    }
  }

  /** The props that are drawn now. */
  get shownProps(): ShapeProps | null {
    return this.props;
  }

  /**
   * Shows the props of the scene; ignored while a gesture changes this shape. `page` limits what a
   * frosted shape shows (only the page, see `BackdropBlur`).
   */
  update(props: ShapeProps, page: PageSize): void {
    this.page = page;
    if (!this.inGesture) {
      this.showProps(props);
    }
  }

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

  /** Draws the shape with the props (scale reset to 1). */
  showProps(props: ShapeProps): void {
    const { cxMm, cyMm, widthMm, heightMm, rotationDeg } = props;
    this.props = props;
    this.group.setAttrs({
      x: cxMm,
      y: cyMm,
      scaleX: 1,
      scaleY: 1,
      offsetX: widthMm / 2,
      offsetY: heightMm / 2,
      rotation: rotationDeg,
    });
    this.group.frameBounds = { x: 0, y: 0, width: widthMm, height: heightMm };
    this.applyLook(props);
  }

  /** The box as currently drawn, including a move or transformer scale not yet committed. */
  frameBox(): FrameBox {
    return {
      cxMm: this.group.x(),
      cyMm: this.group.y(),
      widthMm: (this.props?.widthMm ?? 0) * Math.abs(this.group.scaleX()),
      heightMm: (this.props?.heightMm ?? 0) * Math.abs(this.group.scaleY()),
      rotationDeg: this.group.rotation(),
    };
  }

  /** Bounding box (world mm) of all that the shape paints now: contour and shadow. */
  visualBounds(): Rect {
    const spreadReach = this.lineJoin() === 'miter' ? MITER_LIMIT : 1;
    return visualBounds(this.frameBox(), 0, this.props?.shadow ?? null, spreadReach);
  }

  /** True if the node is the group or one of its children. */
  contains(node: Konva.Node): boolean {
    return node === this.group || this.group.isAncestorOf(node);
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

  /** Sets fill, border, shadow and glass of the nodes; the group is not changed. */
  private applyLook(props: ShapeProps): void {
    const { widthMm, heightMm, border, shadow } = props;
    const size = { width: widthMm, height: heightMm };
    const image = hasImageFill(props) ? this.image : null;
    const opacity = image ? clamp(props.imageFill.opacityPercent, 0, 100) / 100 : 1;
    this.fill.setAttrs({ ...size, opacity });
    if (image && widthMm > 0 && heightMm > 0) {
      const { attrs, blurred } = imageFillAttrs(props, image, this.box(), this.blurred);
      this.blurred = blurred;
      this.fill.setAttrs(attrs);
    } else {
      this.blurred = null;
      this.fill.setAttrs({
        fillPatternImage: undefined,
        ...fillAttrs(fillWithoutImage(props), this.box()),
      });
    }

    const bordered = border.enabled && border.widthMm > 0;
    this.eraser.setAttrs({ ...size, visible: bordered });
    this.ring.setAttrs({ ...size, visible: bordered });
    // Only a bordered shape needs the own buffer and the clip.
    this.body.isolated(bordered);
    // Konva has begun the path and clips to it after the call.
    this.body.clipFunc(bordered ? (context) => this.trace(context) : undefined);

    this.shadow.visible(shadow.enabled);

    const fillTransparent = image ? opacity < 1 : isFillTransparent(fillWithoutImage(props));
    const seeThrough = fillTransparent || (bordered && isFillTransparent(border));
    this.glassBlurMm = seeThrough ? nonNegative(props.backdropBlurMm) : 0;
    const frosted = this.glassBlurMm > 0;
    this.capture.visible(frosted);
    this.glass.visible(frosted);
    if (!frosted) {
      this.backdrop.forget();
    }
    // A drawn image has one opacity: its glass has the same strength everywhere.
    this.fillFade = frosted && !image ? glassFade(fillWithoutImage(props)) : null;
    this.borderFade = frosted && bordered ? glassFade(border) : null;
  }

  /** The box in frame-local mm. */
  private box(): Rect {
    return { x: 0, y: 0, width: this.props?.widthMm ?? 0, height: this.props?.heightMm ?? 0 };
  }

  /** Adds the contour of the shape to the path. */
  private trace(path: ContourPath): void {
    const props = this.props;
    if (props) {
      traceContour(path, props.form, this.box(), shapeRadiusMm(props));
    }
  }

  /** Round for ovals and rounded corners, else sharp corners. */
  private lineJoin(): 'round' | 'miter' {
    const props = this.props;
    return props && props.form.kind !== 'oval' && !(shapeRadiusMm(props) > 0) ? 'miter' : 'round';
  }

  /** Strokes the contour with twice the border width (see the class comment). */
  private strokeBorder(context: Context, paint: string | CanvasGradient): void {
    const props = this.props;
    if (!props) {
      return;
    }
    context.beginPath();
    this.trace(context);
    context.setAttr('strokeStyle', paint);
    context.setAttr('lineWidth', 2 * props.border.widthMm);
    context.setAttr('lineJoin', this.lineJoin());
    context.stroke();
  }

  /** The border with its colour or gradient across the box. */
  private strokeBorderPaint(context: Context): void {
    if (this.props) {
      this.strokeBorder(context, this.borderPaint(context._context, this.props.border));
    }
  }

  /** Paint of a border fill; a radial gradient starts at the inner border edge (as for photos). */
  private borderPaint(
    context: CanvasRenderingContext2D,
    fill: FillSettings,
  ): string | CanvasGradient {
    const { width, height } = this.box();
    const widthMm = this.props?.border.widthMm ?? 0;
    const startRadius = Math.max(0, Math.min(width, height) / 2 - widthMm);
    return fillPaint(context, fill, this.box(), startRadius);
  }

  /** Scene function of `shadow`. */
  private castShadow(context: Context, shape: Shape): void {
    const props = this.props;
    if (props?.shadow.enabled) {
      const contour = {
        box: this.box(),
        trace: (path: ContourPath) => this.trace(path),
        lineJoin: this.lineJoin(),
      };
      this.contourShadow.draw(context, shape, contour, props.shadow);
    }
  }

  /** Scene function of `capture` (frame-local mm, so a rotation and a transformer scale apply). */
  private captureBackdrop(context: Context, shape: Shape): void {
    if (this.page && this.glassBlurMm > 0) {
      this.backdrop.capture(context, shape, this.box(), pageRect(this.page), this.glassBlurMm);
    }
  }

  /** Scene function of `glass`: the blurred backdrop inside the contour, faded with gradients. */
  private drawGlass(context: Context): void {
    context.save();
    context.beginPath();
    this.trace(context);
    context.clip();
    if (this.fillFade || this.borderFade) {
      this.backdrop.drawMasked(context, (mask) => this.drawGlassMask(mask.getContext()._context));
    } else {
      this.backdrop.draw(context);
    }
    context.restore();
  }

  /**
   * Strength of a fading glass: the fill area and, with a border, the ring with their own
   * strengths, combined like `body` (the clip of `glass` cuts off the outside).
   */
  private drawGlassMask(mask: CanvasRenderingContext2D): void {
    const props = this.props;
    if (!props) {
      return;
    }
    mask.beginPath();
    this.trace(mask);
    mask.fillStyle = this.fillFade ? fillPaint(mask, this.fillFade, this.box()) : OPAQUE;
    mask.fill();
    if (!props.border.enabled || !(props.border.widthMm > 0)) {
      return;
    }
    mask.lineWidth = 2 * props.border.widthMm;
    mask.lineJoin = this.lineJoin();
    mask.globalCompositeOperation = 'destination-out';
    mask.strokeStyle = OPAQUE;
    mask.stroke();
    mask.globalCompositeOperation = 'lighter';
    mask.strokeStyle = this.borderFade ? this.borderPaint(mask, this.borderFade) : OPAQUE;
    mask.stroke();
  }
}

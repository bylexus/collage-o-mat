// Konva nodes of one photo. Plain class without Angular; owned by `CollageRenderer`.
import Konva from 'konva/lib/Core';
import { Image as KonvaImage } from 'konva/lib/shapes/Image';
import { Line as KonvaLine } from 'konva/lib/shapes/Line';
import { Rect as KonvaRect } from 'konva/lib/shapes/Rect';
import type { Context } from 'konva/lib/Context';
import { Shape } from 'konva/lib/Shape';
import { BorderSettings, defaultCollageSettings, PageSize } from '../../../core/models/collage';
import { imageOrientation } from '../../../core/models/photo';
import type {
  ImageOrientation,
  NormalizedRect,
  PhotoAdjust,
  PhotoProps,
} from '../../../core/models/photo';
import type { Shadow } from '../../../core/models/shadow';
import {
  BorderLayout,
  borderLayout,
  CORNER_GAP_RATIO,
  CornersLayout,
  photoArea,
} from '../border-geometry';
import { fullCrop } from '../geometry/crop';
import { pageRect } from '../geometry/rect';
import type { Rect } from '../geometry/rect';
import type { FrameBox, ImageSize } from '../geometry/transform';
import { glassFade } from '../fill';
import { effectiveBorder } from '../photo-border';
import { effectiveShadow } from '../photo-shadow';
import { adjustedImage, isNeutralAdjust } from './adjusted-image';
import { BackdropBlur } from './backdrop-blur';
import { DRAG_THRESHOLD_PX } from './canvas-theme';
import { fillAttrs } from './fill-attrs';
import { FrameGroup } from './frame-group';
import { isLoaded } from './image-cache';
import { drawnPart, imagePlacement } from './image-placement';
import type { ImageLayout } from './image-placement';
import { drawRectShadow } from './rect-shadow';
import type { Point } from './viewport';
import { BLUR_REACH, visualBounds } from './visual-bounds';

/** Konva name of the photo groups. */
const PHOTO_NAME = 'photo';
const PLACEHOLDER_FILL = '#c8c8c8';
/** Konva draws the whole image with a crop of zero size. */
const NO_CROP = { x: 0, y: 0, width: 0, height: 0 } as const;
/** Border used before the first `update` (no collage default known yet): type `none`. */
const FALLBACK_BORDER = defaultCollageSettings().defaultBorder;
/**
 * Fixed soft shadow of the photo corners (not configurable), relative to the leg length: black,
 * 35 % opacity, blur 8 % of the leg, offset 3 % of the leg to the right and down (world direction,
 * not rotated with the frame, same as the photo drop shadow).
 */
const CORNER_SHADOW = { color: '#000000', opacity: 0.35, blur: 0.08, offset: 0.03 } as const;
/** How far the photo corners with their shadow stick out of the frame, relative to the leg length. */
const CORNER_OVERHANG = CORNER_GAP_RATIO + CORNER_SHADOW.offset + CORNER_SHADOW.blur * BLUR_REACH;

/** The photo group that contains the node (or is the node), or `null`. */
export function photoGroupOf(node: Konva.Node): Konva.Node | null {
  return node.findAncestor(`.${PHOTO_NAME}`, true) ?? null;
}

/** Drag events of a photo view to its owner. */
export interface PhotoViewEvents {
  onDragStart: (view: PhotoView) => void;
  /**
   * After each drag step (Konva has moved the group, before the layer is drawn): the owner may
   * adjust the position. `event` is the native pointer event of the step.
   */
  onDragMove: (view: PhotoView, event: Event | undefined) => void;
  onDragEnd: (view: PhotoView) => void;
}

/** Position, centre offset and rotation of a frame: the attributes overlays copy to line up with it. */
export interface FrameTransform {
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  rotation: number;
}

/**
 * The Konva nodes of one placed photo: a group at the frame centre (rotated, draggable, not
 * clipped) with
 * 1. a custom shape that draws only the drop shadow of the frame, enlarged by the spread (a clip
 *    would cut the shadow off; the rect that casts it is never visible, see `drawRectShadow`). It
 *    does not listen and has no size, so it is not in the hit graph and not in the bounds,
 * 2. an inner group clipped to the frame with the border (a rect of frame size with the fill of
 *    the colour border or the Polaroid card, a solid colour or a gradient across the frame; hidden
 *    without a border) and, on top of it, a group
 *    clipped to the area inside the border with the image. Both clips have the corner radius of
 *    the layout (rounded frame and inner area; a plain rect with radius 0), so the border rect and
 *    the glass need no own radius. The border layout comes from
 *    `borderLayout` (`border-geometry.ts`): without a border and with a colour border the image is
 *    the source crop at frame size (the border covers its edges); with a Polaroid border it is the
 *    centred part of the crop with the aspect of the inner area, drawn at the inner area (cover-fit,
 *    the stored crop is not changed), and
 * 3. with photo corners, four closed triangle lines on top of the clipped group, directly in the
 *    outer group (not clipped): they stick out of the frame by a small gap (`CORNER_GAP_RATIO` in
 *    `border-geometry.ts`), so the frame clip must not cut them. They listen (a click on them
 *    selects the photo) and each has a small fixed soft shadow (`CORNER_SHADOW`), which is not cut
 *    by the frame either.
 *
 * An image that is rotated or mirrored inside the frame (`imageOrientation`) is drawn as the whole
 * source image, placed by `imagePlacement` and cut by the clip of its group; without rotation and
 * mirror only the crop is drawn (Konva `crop`), at the image rect of the layout.
 *
 * The image is clipped to the inner area and not only drawn under a border stroke: with a stroke on
 * top, the anti-aliased pixels at the outer frame edge mix image and border, and a thin line of the
 * image shows around the border.
 *
 * Shadow blur, offset and spread are world mm: `drawRectShadow` converts them to device px when it
 * draws, so they keep their mm size at every zoom, in the export and while a resize gesture scales
 * the group. The offset is not rotated with the frame (same light direction for all photos).
 *
 * With an adjustment (`props.adjust`, not neutral) the image is an adjusted copy of the source
 * (`adjustedImage`, same size as the source, so the crop in source px applies unchanged). The copy
 * is kept and only rebuilt when the source or the adjustment values change.
 *
 * Frosted border (a transparent colour border or Polaroid card with `backdropBlurMm` > 0, see
 * `BorderLayout.backdropBlurMm`): two more custom shapes (`BackdropBlur`, not listening, no
 * size, so they are not in the hit graph and not in the bounds):
 * - `backdropCapture`, the first child of the outer group (before the drop shadow): reads and
 *   blurs what the layer holds below the frame. Read before the drop shadow is drawn, so the
 *   photo's own shadow is not in the glass.
 * - `backdropGlass`, the first child of the clipped group (below the border rect): draws the
 *   blurred backdrop into the frame clip (opaque; with a gradient of different opacities it fades
 *   with the colour, see `glassFade`). The image covers the inner part, so it shows in
 *   the ring only, tinted by the transparent border fill on top. It covers the drop shadow in
 *   the ring (the photo's own shadow is then not seen through the ring).
 * Both run on every draw, so the glass follows anything that moves below (the last blur is used again
 * if nothing has changed there); they are hidden (no cost) when the border has no blur.
 *
 * Frame-local coordinates are mm with the origin at the top-left frame corner (both groups).
 * The outer group is a `FrameGroup`: with photo corners or a rotated / mirrored image its bounds
 * (selection handles, `bottomCentreOf`) are the frame, without the parts outside it.
 */
export class PhotoView {
  /** Outer group: position, rotation, drag (the node all other code uses). */
  readonly group: FrameGroup;
  /** Inner group clipped to the frame (with its corner radius). */
  private readonly content: Konva.Group;
  /** Group of the image, clipped to the area inside the border (with its corner radius). */
  private readonly picture: Konva.Group;
  /** Draws the drop shadow (outer group, not clipped); hidden without a shadow. */
  private readonly shadowCaster: Shape;
  private readonly image: KonvaImage;
  private readonly border: KonvaRect;
  /** The four photo-corner triangles (in the outer group, not clipped); hidden for the other types. */
  private readonly corners: KonvaLine[];
  /** Reads the backdrop of a frosted border (first in the outer group); hidden without blur. */
  private readonly backdropCapture: Shape;
  /** Draws the blurred backdrop into the frame clip (first in `content`); hidden without blur. */
  private readonly backdropGlass: Shape;
  private readonly backdrop = new BackdropBlur();
  /**
   * Mask of a glass that fades with a gradient (see `glassFade`): a rect of frame size. Not in the
   * group: drawn only by `backdropGlass` into the mask canvas.
   */
  private readonly glassMask = new KonvaRect({ perfectDrawEnabled: false, listening: false });
  /** True if the glass of the last `showProps` fades (drawn with `glassMask`). */
  private glassFades = false;
  /** Page of the last `update` (the glass uses only pixels inside it); `null` before. */
  private page: PageSize | null = null;
  private source: HTMLImageElement | null = null;
  /** Props of the last `showProps`. */
  private props: PhotoProps | null = null;
  /** Frame size in mm of the last `showProps`. */
  private frameWidthMm = 0;
  private frameHeightMm = 0;
  /** Border layout of the last `showProps`; decides where and how the crop is drawn. */
  private layout: BorderLayout | null = null;
  /** Effective border of the last `showProps`; `null` before. */
  private drawnBorder: BorderSettings | null = null;
  private crop: NormalizedRect = fullCrop();
  /** Rotation and mirror of the image inside the frame. */
  private orientation: ImageOrientation = { rotationDeg: 0, mirrored: false };
  private adjust: PhotoAdjust | null = null;
  /** Last adjusted copy of the source and the key it was made for; `null` without one. */
  private adjusted: { key: AdjustKey; canvas: HTMLCanvasElement } | null = null;
  private defaultBorder: BorderSettings | null = null;
  private defaultShadow: Shadow | null = null;
  /** Effective shadow of the last `showProps`; `null` if none is drawn. */
  private shadow: Shadow | null = null;
  /** True while a drag or transform changes the group; `update` then keeps the gesture's geometry. */
  private inGesture = false;

  /** @param events drag events; without them the view is static (not draggable, e.g. the export). */
  constructor(
    readonly id: number,
    events?: PhotoViewEvents,
  ) {
    this.group = new FrameGroup({
      name: PHOTO_NAME,
      draggable: events !== undefined,
      dragDistance: DRAG_THRESHOLD_PX,
    });
    this.image = new KonvaImage({
      image: undefined,
      fill: PLACEHOLDER_FILL,
      perfectDrawEnabled: false,
    });
    // Listens: the image is clipped to the area inside the border, so the border must take the
    // clicks on its part of the frame.
    this.border = new KonvaRect({ perfectDrawEnabled: false });
    this.picture = new Konva.Group();
    this.picture.add(this.image);
    this.corners = Array.from(
      { length: 4 },
      () => new KonvaLine({ closed: true, visible: false, perfectDrawEnabled: false }),
    );
    // No size (the three custom shapes): Konva skips zero-size children when it measures the groups
    // (selection, bounds).
    this.shadowCaster = new Shape({
      listening: false,
      visible: false,
      sceneFunc: (context, shape) => this.castShadow(context, shape),
    });
    this.backdropCapture = new Shape({
      listening: false,
      visible: false,
      sceneFunc: (context, shape) => this.captureBackdrop(context, shape),
    });
    this.backdropGlass = new Shape({
      listening: false,
      visible: false,
      sceneFunc: (context) => this.drawGlass(context),
    });
    this.content = new Konva.Group();
    this.content.add(this.backdropGlass, this.border, this.picture);
    // The corners stick out of the frame: in the outer group above the clipped content.
    this.group.add(this.backdropCapture, this.shadowCaster, this.content, ...this.corners);
    if (events) {
      this.group.on('dragstart', () => events.onDragStart(this));
      this.group.on('dragmove', (event) => events.onDragMove(this, event.evt));
      this.group.on('dragend', () => events.onDragEnd(this));
    }
  }

  /** The props that are drawn now (the crop mode can show another crop). */
  get shownProps(): PhotoProps | null {
    return this.props;
  }

  /** Frame width and height in mm (as drawn, without a pending transformer scale). */
  get widthMm(): number {
    return this.frameWidthMm;
  }

  get heightMm(): number {
    return this.frameHeightMm;
  }

  /**
   * Shows the props of the scene; ignored while a gesture changes this photo. `page` limits what a
   * frosted border shows (only the page, see `BackdropBlur`).
   */
  update(
    props: PhotoProps,
    defaultBorder: BorderSettings,
    defaultShadow: Shadow,
    page: PageSize,
  ): void {
    this.defaultBorder = defaultBorder;
    this.defaultShadow = defaultShadow;
    this.page = page;
    if (!this.inGesture) {
      this.showProps(props);
    }
  }

  /** Draws frame, crop, adjustment, border and shadow of the props (scale reset to 1). */
  showProps(props: PhotoProps): void {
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
    this.frameWidthMm = widthMm;
    this.frameHeightMm = heightMm;
    this.adjust = props.adjust ?? null;
    this.drawBorder(props);
    this.showCrop(props.crop, imageOrientation(props));
    this.drawShadow(props);
  }

  /** Shows another part, rotation or mirror of the source image in the frame (crop mode preview). */
  showCrop(crop: NormalizedRect, orientation: ImageOrientation): void {
    this.crop = crop;
    this.orientation = orientation;
    this.applySource();
  }

  /** Sets the source image; it is shown once it has loaded (placeholder colour until then). */
  setImage(image: HTMLImageElement): void {
    if (image !== this.source) {
      this.adjusted = null;
    }
    this.source = image;
    this.applySource();
  }

  /**
   * Where the image is drawn in frame-local mm and whether only the cover part of the crop is drawn
   * there (see `BorderLayout.image` / `cover`). Before the first `showProps`: the frame, no cover.
   */
  imageLayout(): ImageLayout {
    return (
      this.layout ?? {
        image: { x: 0, y: 0, width: this.frameWidthMm, height: this.frameHeightMm },
        cover: false,
      }
    );
  }

  /**
   * Corner radius in mm of the image area (`imageLayout().image`): that of the inner area with a
   * cover layout (there the image area is the inner area), else that of the frame. Before the first
   * `showProps`: 0.
   */
  imageAreaRadiusMm(): number {
    const layout = this.layout;
    if (!layout) {
      return 0;
    }
    return layout.cover ? layout.innerRadiusMm : layout.radiusMm;
  }

  /**
   * The photo area (see `photoArea` in `border-geometry.ts`) of the drawn effective border in a
   * frame of `widthMm` × `heightMm` (any size, e.g. one a resize could give), in frame-local mm.
   * Before the first `showProps`: the full frame.
   */
  photoArea(widthMm: number, heightMm: number): Rect {
    return this.drawnBorder
      ? photoArea(this.drawnBorder, widthMm, heightMm)
      : { x: 0, y: 0, width: widthMm, height: heightMm };
  }

  /** The source image if it has loaded. */
  loadedImage(): HTMLImageElement | null {
    return this.source && isLoaded(this.source) ? this.source : null;
  }

  /**
   * The frame as currently drawn, including a move or transformer scale not yet committed. The
   * rotation is Konva's (not normalized; `applyFrameBox` normalizes it).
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

  /** Bounding box (world mm) of all that the photo paints now: frame, shadow, photo corners. */
  visualBounds(): Rect {
    const cornerLegMm = this.layout?.corners?.legMm ?? 0;
    return visualBounds(this.frameBox(), cornerLegMm * CORNER_OVERHANG, this.shadow);
  }

  /** Position, offset and rotation of the group (for overlays that must line up with the frame). */
  frameTransform(): FrameTransform {
    return {
      x: this.group.x(),
      y: this.group.y(),
      offsetX: this.group.offsetX(),
      offsetY: this.group.offsetY(),
      rotation: this.group.rotation(),
    };
  }

  /** Converts a point in container px into frame-local mm (rotation and view transform included). */
  toLocal(point: Point): Point {
    return this.group.getAbsoluteTransform().copy().invert().point(point);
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
    this.glassMask.destroy();
  }

  /**
   * Border of the effective border (own or collage default) inside the frame: a filled rect of
   * frame size with the solid or gradient fill of the layout; the frame is clipped to its (rounded)
   * shape and the image to the area inside the border. The image itself is placed later by
   * `applySource` (it uses the stored layout).
   */
  private drawBorder(props: PhotoProps): void {
    const border = effectiveBorder(props, this.defaultBorder ?? FALLBACK_BORDER);
    const layout = borderLayout(border, props.widthMm, props.heightMm);
    const { fill, inner } = layout;
    this.layout = layout;
    this.drawnBorder = border;
    this.border.setAttrs({
      width: props.widthMm,
      height: props.heightMm,
      visible: fill !== null,
    });
    if (fill !== null) {
      const frame = { x: 0, y: 0, width: props.widthMm, height: props.heightMm };
      this.border.setAttrs(fillAttrs(fill.settings, frame, fill.radialStartRadiusMm));
    }
    const frosted = layout.backdropBlurMm > 0;
    this.backdropCapture.visible(frosted);
    this.backdropGlass.visible(frosted);
    if (!frosted) {
      this.backdrop.forget();
    }
    const fade = frosted && fill !== null ? glassFade(fill.settings) : null;
    this.glassFades = fade !== null;
    if (fill !== null && fade !== null) {
      const frame = { x: 0, y: 0, width: props.widthMm, height: props.heightMm };
      this.glassMask.size({ width: props.widthMm, height: props.heightMm });
      this.glassMask.setAttrs(fillAttrs(fade, frame, fill.radialStartRadiusMm));
    }
    const frameRect = { x: 0, y: 0, width: props.widthMm, height: props.heightMm };
    clipRounded(this.content, frameRect, layout.radiusMm);
    clipRounded(this.picture, inner, layout.innerRadiusMm);
    // Konva ignores a clip of zero size and would draw the whole image: hide it instead.
    this.picture.visible(inner.width > 0 && inner.height > 0);
    this.drawCorners(layout.corners);
  }

  /** The photo-corner triangles of the layout with their fixed shadow; hidden without corners. */
  private drawCorners(corners: CornersLayout | null): void {
    const visible = hasCorners(corners);
    this.corners.forEach((line, index) => {
      if (!visible) {
        line.visible(false);
        return;
      }
      const leg = corners.legMm;
      line.setAttrs({
        points: corners.triangles[index],
        fill: corners.color,
        visible: true,
        shadowEnabled: true,
        shadowColor: CORNER_SHADOW.color,
        shadowOpacity: CORNER_SHADOW.opacity,
        shadowBlur: CORNER_SHADOW.blur * leg,
        shadowOffsetX: CORNER_SHADOW.offset * leg,
        shadowOffsetY: CORNER_SHADOW.offset * leg,
      });
    });
  }

  /**
   * Scene function of `backdropCapture`: reads and blurs the layer pixels below the frame (in the
   * frame-local mm of the outer group, so a rotation and a transformer scale apply) for the glass.
   */
  private captureBackdrop(context: Context, shape: Shape): void {
    const blurMm = this.layout?.backdropBlurMm ?? 0;
    const page = this.page;
    if (!page || !(blurMm > 0)) {
      return;
    }
    const frame = { x: 0, y: 0, width: this.frameWidthMm, height: this.frameHeightMm };
    this.backdrop.capture(context, shape, frame, pageRect(page), blurMm);
  }

  /** Scene function of `backdropGlass`: the blurred backdrop, faded with a gradient (`glassMask`). */
  private drawGlass(context: Context): void {
    if (this.glassFades) {
      this.backdrop.drawMasked(context, (mask) => this.glassMask.drawScene(mask));
    } else {
      this.backdrop.draw(context);
    }
  }

  /** Drop shadow of the effective shadow (own or collage default); drawn by `castShadow`. */
  private drawShadow(props: PhotoProps): void {
    const shadow = this.defaultShadow
      ? effectiveShadow(props, this.defaultShadow)
      : (props.shadow ?? null);
    this.shadow = shadow?.enabled ? shadow : null;
    this.shadowCaster.visible(this.shadow !== null);
  }

  /** Scene function of `shadowCaster`: the shadow of the frame (frame-local mm of the outer group). */
  private castShadow(context: Context, shape: Shape): void {
    if (this.shadow) {
      const frame = { x: 0, y: 0, width: this.frameWidthMm, height: this.frameHeightMm };
      drawRectShadow(context, shape, frame, this.shadow, this.layout?.radiusMm ?? 0);
    }
  }

  /**
   * Shows the source (or its adjusted copy) with the current crop, rotation and mirror, or the
   * placeholder (fills the image area) until it is loaded. Sets all placement attributes of the
   * image node, so a change between the drawing ways leaves nothing behind.
   */
  private applySource(): void {
    const image = this.loadedImage();
    // Remove the placeholder colour instead of `fillEnabled(false)`: a disabled fill also removes the
    // shape from Konva's hit graph, and the photo could no longer be clicked.
    this.image.fill(image ? '' : PLACEHOLDER_FILL);
    const source = image ? this.adjustedSource(image) : undefined;
    const { rotationDeg, mirrored } = this.orientation;
    const oriented = image !== null && (rotationDeg !== 0 || mirrored);
    if (oriented) {
      this.image.setAttrs({
        image: source,
        ...imagePlacement(this.crop, this.orientation, naturalSize(image), this.imageLayout()),
        crop: NO_CROP,
      });
    } else {
      const layout = this.imageLayout();
      this.image.setAttrs({
        image: source,
        ...layout.image,
        offsetX: 0,
        offsetY: 0,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        crop: image ? drawnPart(this.crop, naturalSize(image), layout) : NO_CROP,
      });
    }
    this.group.frameBounds =
      oriented || hasCorners(this.layout?.corners ?? null)
        ? { x: 0, y: 0, width: this.frameWidthMm, height: this.frameHeightMm }
        : null;
  }

  /**
   * The loaded source, or its adjusted copy if the adjustment is not neutral. The copy is rebuilt
   * only when the key changes; it is dropped when the adjustment is neutral.
   */
  private adjustedSource(image: HTMLImageElement): HTMLImageElement | HTMLCanvasElement {
    const adjust = this.adjust;
    if (!adjust || isNeutralAdjust(adjust)) {
      this.adjusted = null;
      return image;
    }
    const key: AdjustKey = { image, ...adjust };
    if (!this.adjusted || !sameAdjustKey(this.adjusted.key, key)) {
      this.adjusted = { key, canvas: adjustedImage(image, adjust) };
    }
    return this.adjusted.canvas;
  }
}

/**
 * Clips the children of `group` to `rect` with rounded corners, or to the plain rect with radius 0.
 * A `clipFunc` has priority over the `clip` rect, so it is removed for the plain rect.
 */
function clipRounded(group: Konva.Group, rect: Rect, radiusMm: number): void {
  if (radiusMm > 0) {
    // Konva has begun the path and clips to it after the call.
    group.clipFunc((context) => {
      context.roundRect(rect.x, rect.y, rect.width, rect.height, radiusMm);
    });
  } else {
    group.clipFunc(undefined);
    group.clip(rect);
  }
}

/** Pixel size of a loaded image element. */
function naturalSize(image: HTMLImageElement): ImageSize {
  return { widthPx: image.naturalWidth, heightPx: image.naturalHeight };
}

/** True if the layout has photo corners to draw. */
function hasCorners(corners: CornersLayout | null): corners is CornersLayout {
  return corners !== null && corners.legMm > 0;
}

/** What an adjusted copy is made from: the source element and the adjustment values. */
interface AdjustKey extends PhotoAdjust {
  image: HTMLImageElement;
}

function sameAdjustKey(a: AdjustKey, b: AdjustKey): boolean {
  return (
    a.image === b.image &&
    a.brightness === b.brightness &&
    a.contrast === b.contrast &&
    a.tintColor === b.tintColor &&
    a.tintStrength === b.tintStrength
  );
}

// Konva nodes of one overlay text. Plain class without Angular; owned by `CollageRenderer`.
import type { Context } from 'konva/lib/Context';
import Konva from 'konva/lib/Core';
import { Shape, ShapeConfig } from 'konva/lib/Shape';
import { Text as KonvaText } from 'konva/lib/shapes/Text';
import type { FillSettings, PageSize } from '../../../core/models/collage';
import type { NormalizedRect } from '../../../core/models/photo';
import { TextProps } from '../../../core/models/text';
import { colorOpacityPercent } from '../fields/color-alpha';
import { fillWithoutImage, glassFade, hasImageFill, isFillTransparent } from '../fill';
import { imageAspect } from '../geometry/crop';
import { IMAGE_FILL_LIMITS, imageFillCrop } from '../geometry/image-fill';
import { clamp } from '../geometry/numbers';
import { pageRect, Rect } from '../geometry/rect';
import type { FrameBox } from '../geometry/transform';
import { BackdropBlur } from './backdrop-blur';
import { blurredImage } from './blurred-image';
import { DRAG_THRESHOLD_PX } from './canvas-theme';
import { fillAttrs } from './fill-attrs';
import { isLoaded } from './image-cache';
import type { TextBox } from './scene';
import { imageFillArea, textLayoutAttrs, visibleTextRect } from './text-measure';

/** Konva name of the text groups. */
const TEXT_NAME = 'text';
/** CSS font size of the font face strings (`textFontFace`); any size loads the same face. */
const FONT_FACE_SIZE_PX = 16;
/**
 * Margin (in font sizes) around the text box that the frosted glass reads: glyphs may reach out
 * of the Konva box (line height 1, italic and script fonts). Glyph parts outside get no glass.
 */
const GLYPH_OVERHANG_EM = 0.5;
/**
 * Border (in px of the copy) around a blurred fill image. The copy is drawn scaled up and is not
 * repeated: without the border its edge would fade out inside the outermost letters.
 */
const BLUR_BORDER_PX = 2;

/** A blurred copy of the visible part of a fill image and what it was built from. */
interface BlurredFill {
  source: HTMLImageElement;
  crop: NormalizedRect;
  widthMm: number;
  heightMm: number;
  blurMm: number;
  /** The copy with `BLUR_BORDER_PX` on each side. */
  canvas: HTMLCanvasElement;
}

/** The text group that contains the node (or is the node), or `null`. */
export function textGroupOf(node: Konva.Node): Konva.Node | null {
  return node.findAncestor(`.${TEXT_NAME}`, true) ?? null;
}

/**
 * CSS font shorthand of the font face a text uses (style, weight, family), for
 * `document.fonts.load`. Two texts with the same face give the same string.
 */
export function textFontFace(props: Pick<TextProps, 'bold' | 'italic' | 'fontFamily'>): string {
  const style = props.italic ? 'italic' : 'normal';
  const weight = props.bold ? 700 : 400;
  return `${style} ${weight} ${FONT_FACE_SIZE_PX}px "${props.fontFamily}"`;
}

/** Drag events of a text view to its owner. */
export interface TextViewEvents {
  onDragStart: (view: TextView) => void;
  /**
   * After each drag step (Konva has moved the group, before the layer is drawn): the owner may
   * adjust the position. `event` is the native pointer event of the step.
   */
  onDragMove: (view: TextView, event: Event | undefined) => void;
  onDragEnd: (view: TextView) => void;
}

/**
 * The Konva nodes of one overlay text: a group at the box centre (rotated, draggable) with a
 * `Konva.Text` that wraps at the box width. The group offset is half the box, so the rotation is
 * around the centre; the box height follows from the wrapped text.
 *
 * All lengths are world mm (the stage scale is px per mm), so font size, outline, shadow blur and
 * shadow offset keep their size in mm at every zoom and in an export at any resolution: Konva
 * scales the stroke with the transform and multiplies shadow blur/offset by the absolute scale
 * (stage scale included) and the canvas pixel ratio when it draws (`Context._applyShadow`).
 *
 * Normally one `Konva.Text` draws outline and fill (see `showProps`). A semi-transparent text with
 * an outline uses the outline ring instead (see `ring`).
 *
 * A gradient fill spans the visible text, not the box (see `visibleTextRect`).
 *
 * Image fill (type `image`): once the image is loaded (`setImage`), `text` is filled with it as a
 * not repeated pattern that covers the visible text (`imageFillArea`), and the node opacity of
 * `text` is the image opacity (fill and shadow; an outline is then drawn by the ring, so it keeps
 * its own opacity). With `blurMm` > 0 the pattern is a blurred copy of the visible part
 * (`blurredFill`). Without a loaded image the letters are drawn with the solid colour. All
 * "transparent" decisions (ring, glass) use what is really drawn.
 *
 * Frosted text (`backdropBlurMm` > 0 and the image, a colour of the fill or the drawn outline
 * colour not opaque): the custom shape `glass`, first in the group, reads and blurs what the layer holds below
 * the text (`BackdropBlur`) and draws it masked to the letters and the full outline stroke (`maskText`,
 * the same layout drawn opaque). `text` and `ring` then draw on top as without blur.
 */
export class TextView {
  readonly group: Konva.Group;
  /** Draws the text; also the layout (wrap, box size) and click area all other code uses. */
  private readonly text: KonvaText;
  /**
   * Outline ring of a semi-transparent text with an outline; hidden for all other texts.
   * The single text draws the double-width outline under the fill, and the fill covers the inner
   * half; a transparent fill would show that inner half through the letters. So this isolated
   * group draws the outline (`outlineText`) and erases the letter shapes from it (`eraserText`,
   * `destination-out`): only the outer half is left, and `text` draws only the fill on top.
   * `isolated` (Konva ≥ 10.9) composites the children in an own buffer at the pixel ratio of the
   * target canvas on every draw: the eraser cannot erase the layer below, and the ring is sharp at
   * every zoom and export resolution without a `cache()` that must be rebuilt.
   */
  private readonly ring: Konva.Group;
  private readonly outlineText: KonvaText;
  private readonly eraserText: KonvaText;
  /**
   * Frosted glass below the text (see the class comment); hidden without blur. Not listening and
   * without size: not in the hit graph and not in the bounds (Konva skips zero-size children in
   * `Container.getClientRect`), so selection, transformer, snapping and toolbar are unchanged.
   */
  private readonly glass: Shape;
  /**
   * Mask of the glass: the letters (fill) and the full outline stroke, opaque. Not in the group:
   * drawn only by `glass` into the mask canvas, with the same layout attributes as `text`.
   */
  private readonly maskText: KonvaText;
  /**
   * Mask of a glass that fades with a gradient (see `glassFade`), drawn like `maskText`: the
   * letters filled with the strength of the glass. With an outline, `fadeEraser` first removes the
   * letters from the opaque `maskText`, so the glass keeps its full strength below the outline only.
   */
  private readonly fadeText: KonvaText;
  private readonly fadeEraser: KonvaText;
  /** Strength of a fading glass; `null` = full strength everywhere (or no glass). */
  private fade: FillSettings | null = null;
  private readonly backdrop = new BackdropBlur();
  /** Blur of the glass in mm (0 = no glass) and the page of the last `update`. */
  private glassBlurMm = 0;
  private page: PageSize | null = null;
  /** Props of the last `showProps` (`setImage` and `relayout` apply them again). */
  private props: TextProps | null = null;
  /** Loaded image of the image fill (see `setImage`). */
  private image: HTMLImageElement | null = null;
  /** Last blurred copy of the fill image; `null` while the drawn fill has no blur. */
  private blurred: BlurredFill | null = null;
  private face = '';
  /** True while a drag or transform changes the group; `update` then keeps the gesture's geometry. */
  private inGesture = false;

  /** @param events drag events; without them the view is static (not draggable, e.g. the export). */
  constructor(
    readonly id: string,
    events?: TextViewEvents,
  ) {
    this.group = new Konva.Group({
      name: TEXT_NAME,
      draggable: events !== undefined,
      dragDistance: DRAG_THRESHOLD_PX,
    });
    // The outline is drawn first, the fill on top: the outline does not cover the letters.
    this.text = new KonvaText({ wrap: 'word', fillAfterStrokeEnabled: true, lineJoin: 'round' });
    // The ring outline is a stroke only. Its hit area (box + stroke) together with the box of
    // `text` gives the same click area as the single text with its stroke.
    this.outlineText = new KonvaText({ wrap: 'word', fillEnabled: false, lineJoin: 'round' });
    this.eraserText = new KonvaText({
      wrap: 'word',
      fill: 'black',
      globalCompositeOperation: 'destination-out',
      listening: false,
    });
    this.ring = new Konva.Group({ isolated: true, visible: false });
    this.ring.add(this.outlineText, this.eraserText);
    this.maskText = new KonvaText({
      wrap: 'word',
      fill: 'black',
      stroke: 'black',
      lineJoin: 'round',
      perfectDrawEnabled: false,
      listening: false,
    });
    this.fadeText = new KonvaText({ wrap: 'word', perfectDrawEnabled: false, listening: false });
    this.fadeEraser = new KonvaText({
      wrap: 'word',
      fill: 'black',
      globalCompositeOperation: 'destination-out',
      perfectDrawEnabled: false,
      listening: false,
    });
    this.glass = new Shape({
      listening: false,
      visible: false,
      sceneFunc: (context, shape) => this.drawGlass(context, shape),
    });
    // The glass first (below the letters); the fill is drawn next and the ring on top: the ring
    // then also covers the text shadow.
    this.group.add(this.glass, this.text, this.ring);
    if (events) {
      this.group.on('dragstart', () => events.onDragStart(this));
      this.group.on('dragmove', (event) => events.onDragMove(this, event.evt));
      this.group.on('dragend', () => events.onDragEnd(this));
    }
  }

  /** CSS font face of the drawn text (see `textFontFace`). */
  get fontFace(): string {
    return this.face;
  }

  /**
   * Shows the props of the scene; ignored while a gesture changes this text. `page` limits what a
   * frosted text shows (only the page, see `BackdropBlur`).
   */
  update(props: TextProps, page: PageSize): void {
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

  /** Draws the text with the props (scale reset to 1). */
  showProps(props: TextProps): void {
    this.props = props;
    this.applyLook(props);
    this.group.setAttrs({
      x: props.cxMm,
      y: props.cyMm,
      scaleX: 1,
      scaleY: 1,
      rotation: props.rotationDeg,
    });
    this.centreOrigin();
  }

  /** Sets layout, outline, shadow, fill and glass of the nodes; the group is not changed. */
  private applyLook(props: TextProps): void {
    this.face = textFontFace(props);
    const { shadow, outline } = props;
    const layout = textLayoutAttrs(props);
    const outlined = outline.enabled && outline.widthMm > 0;
    const image = this.drawnImage(props);
    const opacity = image ? clamp(props.imageFill.opacityPercent, 0, 100) / 100 : 1;
    const transparent = image ? opacity < 1 : isFillTransparent(fillWithoutImage(props));
    const ringed = outlined && transparent;
    // The fill covers the inner half of the stroke: twice the width gives a visible outline of
    // `widthMm` outside the letters.
    const strokeWidth = outline.widthMm * 2;
    this.text.setAttrs({
      ...layout,
      opacity,
      stroke: outline.color,
      strokeWidth,
      // With the ring, the outline is drawn by the ring and `text` draws only the fill.
      strokeEnabled: outlined && !ringed,
      // The shadow stays on the fill only (the ring casts none; see the plan, step 3): a canvas
      // shadow takes its strength from the alpha of the drawn shape, so it shows through the
      // semi-transparent letters, and the ring is drawn on top of it.
      shadowEnabled: shadow.enabled,
      shadowColor: shadow.color,
      shadowBlur: shadow.blurMm,
      shadowOffsetX: shadow.offsetXMm,
      shadowOffsetY: shadow.offsetYMm,
      shadowOpacity: shadow.opacity,
    });
    this.ring.visible(ringed);
    if (ringed) {
      this.outlineText.setAttrs({ ...layout, stroke: outline.color, strokeWidth });
      this.eraserText.setAttrs(layout);
    }
    // Glass only if something shows through: the drawn fill or the drawn outline colour is not
    // opaque (the same test as the blur slider).
    const seeThrough = transparent || (outlined && colorOpacityPercent(outline.color) < 100);
    this.glassBlurMm = seeThrough && props.backdropBlurMm > 0 ? props.backdropBlurMm : 0;
    this.glass.visible(this.glassBlurMm > 0);
    if (this.glassBlurMm > 0) {
      this.maskText.setAttrs({ ...layout, strokeWidth, strokeEnabled: outlined });
    }
    // A drawn image has one opacity: the glass has the same strength everywhere.
    this.fade = this.glassBlurMm > 0 && !image ? glassFade(fillWithoutImage(props)) : null;
    if (this.fade) {
      this.fadeText.setAttrs(layout);
      this.fadeEraser.setAttrs(layout);
    }
    this.applyFill();
  }

  /**
   * Measures and wraps the text again with the current font (call after a web font has loaded).
   * Konva measures only when a text attribute changes, so a font that loads later would keep the
   * line breaks and box height of the fallback font.
   */
  relayout(): void {
    // Also the hidden ring and mask texts: they keep their attributes while hidden, and a later
    // `showProps` with the same attributes would not measure them again.
    const { text, outlineText, eraserText, maskText, fadeText, fadeEraser } = this;
    for (const node of [text, outlineText, eraserText, maskText, fadeText, fadeEraser]) {
      node._setTextData();
    }
    // The new glyphs and line widths change the area of a gradient or image.
    this.applyFill();
    this.centreOrigin();
  }

  /** The box as currently drawn, including a move or transformer scale not yet committed. */
  textBox(): TextBox {
    return {
      cxMm: this.group.x(),
      cyMm: this.group.y(),
      widthMm: this.text.width() * Math.abs(this.group.scaleX()),
      rotationDeg: this.group.rotation(),
    };
  }

  /** The box as drawn with its height from the wrapped text (for bounds). */
  frameBox(): FrameBox {
    return {
      ...this.textBox(),
      heightMm: this.text.height() * Math.abs(this.group.scaleY()),
    };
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
    this.maskText.destroy();
    this.fadeText.destroy();
    this.fadeEraser.destroy();
  }

  /**
   * Scene function of `glass`: reads and blurs the layer pixels below the text box (plus the
   * outline and a glyph overhang margin, in the group's local mm, so a rotation and a transformer
   * scale apply), then draws them masked to `maskText`. The glass shape has no own transform, so
   * the context transform here is the one `text` is drawn with: the mask lines up with the glyphs.
   */
  private drawGlass(context: Context, shape: Shape): void {
    const page = this.page;
    if (!page || !(this.glassBlurMm > 0)) {
      return;
    }
    const stroke = this.maskText.strokeEnabled() ? this.maskText.strokeWidth() / 2 : 0;
    const margin = this.maskText.fontSize() * GLYPH_OVERHANG_EM + stroke;
    const box = {
      x: -margin,
      y: -margin,
      width: this.text.width() + 2 * margin,
      height: this.text.height() + 2 * margin,
    };
    this.backdrop.capture(context, shape, box, pageRect(page), this.glassBlurMm);
    this.backdrop.drawMasked(context, (mask) => {
      if (!this.fade || stroke > 0) {
        this.maskText.drawScene(mask);
      }
      if (this.fade) {
        if (stroke > 0) {
          this.fadeEraser.drawScene(mask);
        }
        this.fadeText.drawScene(mask);
      }
    });
  }

  /** The image the letters are filled with, or `null` (other type, no photo, not loaded). */
  private drawnImage(props: TextProps): HTMLImageElement | null {
    return hasImageFill(props) ? this.image : null;
  }

  /**
   * Sets the fill of `text` and the strength of a fading glass; call after the layout attributes (a
   * gradient and an image depend on the wrap).
   */
  private applyFill(): void {
    const props = this.props;
    if (!props) {
      return;
    }
    const image = this.drawnImage(props);
    const imageArea = image ? imageFillArea(this.text) : null;
    if (image && imageArea && imageArea.width > 0 && imageArea.height > 0) {
      this.applyImageFill(props, image, imageArea);
      return;
    }
    this.blurred = null;
    const fill = fillWithoutImage(props);
    // The measured area is needed for a gradient only.
    const area =
      fill.fillType === 'gradient' ? visibleTextRect(this.text) : this.text.getSelfRect();
    this.text.setAttrs({ fillPatternImage: undefined, ...fillAttrs(fill, area) });
    if (this.fade) {
      this.fadeText.setAttrs(fillAttrs(this.fade, area));
    }
  }

  /**
   * Fills the letters with the part `imageFillCrop` of the image, or with the blurred copy of this
   * part, over `area`.
   */
  private applyImageFill(props: TextProps, image: HTMLImageElement, area: Rect): void {
    const { naturalWidth, naturalHeight } = image;
    const crop = imageFillCrop(
      props.imageFill,
      imageAspect(naturalWidth, naturalHeight),
      imageAspect(area.width, area.height),
    );
    const { min, max } = IMAGE_FILL_LIMITS.blurMm;
    const blurMm = clamp(props.imageFill.blurMm, min, max);
    if (blurMm > 0) {
      this.blurred = blurredFill(image, crop, area, blurMm, this.blurred);
      const { canvas } = this.blurred;
      const part = {
        x: BLUR_BORDER_PX,
        y: BLUR_BORDER_PX,
        width: canvas.width - 2 * BLUR_BORDER_PX,
        height: canvas.height - 2 * BLUR_BORDER_PX,
      };
      this.text.setAttrs(patternAttrs(props.color, canvas, part, area));
      return;
    }
    this.blurred = null;
    const part = {
      x: crop.x * naturalWidth,
      y: crop.y * naturalHeight,
      width: crop.width * naturalWidth,
      height: crop.height * naturalHeight,
    };
    this.text.setAttrs(patternAttrs(props.color, image, part, area));
  }

  /** Puts the group origin at the box centre (rotation around the centre). */
  private centreOrigin(): void {
    this.group.offset({ x: this.text.width() / 2, y: this.text.height() / 2 });
  }
}

/**
 * Konva attributes that fill the letters with `image`: its part `part` (px) maps exactly onto `area`
 * (coordinates of the text). `fill` stays a colour (hit detection).
 */
function patternAttrs(
  color: string,
  image: HTMLImageElement | HTMLCanvasElement,
  part: Rect,
  area: Rect,
): ShapeConfig {
  return {
    fill: color,
    fillPriority: 'pattern',
    // Canvas patterns accept a canvas too; the Konva type knows only the image element.
    fillPatternImage: image as HTMLImageElement,
    fillPatternRepeat: 'no-repeat',
    fillPatternOffsetX: part.x,
    fillPatternOffsetY: part.y,
    fillPatternScaleX: area.width / part.width,
    fillPatternScaleY: area.height / part.height,
    fillPatternX: area.x,
    fillPatternY: area.y,
  };
}

/**
 * The blurred copy of the part `crop` of `image` for `area` (mm); returns `last` if it was built from
 * the same values.
 */
function blurredFill(
  image: HTMLImageElement,
  crop: NormalizedRect,
  area: Rect,
  blurMm: number,
  last: BlurredFill | null,
): BlurredFill {
  const { width: widthMm, height: heightMm } = area;
  if (
    last?.source === image &&
    last.widthMm === widthMm &&
    last.heightMm === heightMm &&
    last.blurMm === blurMm &&
    last.crop.x === crop.x &&
    last.crop.y === crop.y &&
    last.crop.width === crop.width &&
    last.crop.height === crop.height
  ) {
    return last;
  }
  const canvas = withBorder(blurredImage(image, crop, { widthMm, heightMm }, blurMm));
  return { source: image, crop, widthMm, heightMm, blurMm, canvas };
}

/** A copy of `source` with a border of `BLUR_BORDER_PX` in the colours of its edges. */
function withBorder(source: HTMLCanvasElement): HTMLCanvasElement {
  const { width, height } = source;
  const canvas = document.createElement('canvas');
  canvas.width = width + 2 * BLUR_BORDER_PX;
  canvas.height = height + 2 * BLUR_BORDER_PX;
  const context = canvas.getContext('2d');
  if (context) {
    // The stretched image gives the border; the inner part is then replaced by the image itself.
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    context.clearRect(BLUR_BORDER_PX, BLUR_BORDER_PX, width, height);
    context.drawImage(source, BLUR_BORDER_PX, BLUR_BORDER_PX);
  }
  return canvas;
}

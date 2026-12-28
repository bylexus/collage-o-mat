// Konva pattern attributes of an image fill (texts, shapes). Plain module without Angular.
import type { ShapeConfig } from 'konva/lib/Shape';
import type { ElementFillSettings } from '../../../core/models/collage';
import type { NormalizedRect } from '../../../core/models/photo';
import { imageAspect } from '../geometry/crop';
import { IMAGE_FILL_LIMITS, imageFillCrop } from '../geometry/image-fill';
import { clamp } from '../geometry/numbers';
import type { Rect } from '../geometry/rect';
import { blurredImage } from './blurred-image';

/**
 * Border (in px of the copy) around a blurred fill image. The copy is drawn scaled up and is not
 * repeated: without the border its edge would fade out at the edge of the filled area.
 */
const BLUR_BORDER_PX = 2;

/** A blurred copy of the visible part of a fill image and what it was built from. */
export interface BlurredFill {
  source: HTMLImageElement;
  crop: NormalizedRect;
  widthMm: number;
  heightMm: number;
  blurMm: number;
  /** The copy with `BLUR_BORDER_PX` on each side. */
  canvas: HTMLCanvasElement;
}

/**
 * Konva attributes that fill a shape with the visible part (`imageFillCrop`) of `image` over `area`
 * (coordinates of the shape), or with a blurred copy of this part (`blurMm` > 0). `last` is the
 * copy of the previous call: it is used again if nothing has changed. The returned `blurred` is the
 * copy to keep (`null` without blur). The image opacity is not part of the attributes.
 */
export function imageFillAttrs(
  { color, imageFill }: Pick<ElementFillSettings, 'color' | 'imageFill'>,
  image: HTMLImageElement,
  area: Rect,
  last: BlurredFill | null,
): { attrs: ShapeConfig; blurred: BlurredFill | null } {
  const { naturalWidth, naturalHeight } = image;
  const crop = imageFillCrop(
    imageFill,
    imageAspect(naturalWidth, naturalHeight),
    imageAspect(area.width, area.height),
  );
  const { min, max } = IMAGE_FILL_LIMITS.blurMm;
  const blurMm = clamp(imageFill.blurMm, min, max);
  if (blurMm > 0) {
    const blurred = blurredFill(image, crop, area, blurMm, last);
    const { canvas } = blurred;
    const part = {
      x: BLUR_BORDER_PX,
      y: BLUR_BORDER_PX,
      width: canvas.width - 2 * BLUR_BORDER_PX,
      height: canvas.height - 2 * BLUR_BORDER_PX,
    };
    return { attrs: patternAttrs(color, canvas, part, area), blurred };
  }
  const part = {
    x: crop.x * naturalWidth,
    y: crop.y * naturalHeight,
    width: crop.width * naturalWidth,
    height: crop.height * naturalHeight,
  };
  return { attrs: patternAttrs(color, image, part, area), blurred: null };
}

/**
 * Konva attributes that fill a shape with `image`: its part `part` (px) maps exactly onto `area`
 * (coordinates of the shape). `fill` stays a colour (hit detection).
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

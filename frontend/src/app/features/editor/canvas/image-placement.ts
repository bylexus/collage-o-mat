// Where a source image is drawn in its frame. Pure functions: no Angular, no Konva.
import type { ImageOrientation, NormalizedRect } from '../../../core/models/photo';
import { BorderLayout, coverPart } from '../border-geometry';
import type { Rect } from '../geometry/rect';
import type { ImageSize } from '../geometry/transform';

/** The image area of a frame (see `BorderLayout.image` / `cover`). */
export type ImageLayout = Pick<BorderLayout, 'image' | 'cover'>;

/**
 * Attributes of an image node that draws the whole source image in frame-local mm. The node has the
 * size of the source in px; Konva applies the offset, then the scale, then the rotation.
 */
export interface ImagePlacement {
  /** Centre of the image area (mm). */
  x: number;
  y: number;
  /** Centre of the crop (source px). */
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  /** Frame mm per source px; negative if the image is mirrored. */
  scaleX: number;
  /** Frame mm per source px (always positive). */
  scaleY: number;
  rotation: number;
}

/**
 * The part of the crop drawn in the image area, in source px: the crop itself, or with a cover-fit
 * layout (Polaroid) its centred part with the aspect of the area.
 */
export function drawnPart(crop: NormalizedRect, image: ImageSize, layout: ImageLayout): Rect {
  const part = {
    x: crop.x * image.widthPx,
    y: crop.y * image.heightPx,
    width: crop.width * image.widthPx,
    height: crop.height * image.heightPx,
  };
  return layout.cover ? coverPart(part, layout.image.width, layout.image.height) : part;
}

/** Placement of the whole source image so that the drawn part of the crop fills the image area. */
export function imagePlacement(
  crop: NormalizedRect,
  orientation: ImageOrientation,
  image: ImageSize,
  layout: ImageLayout,
): ImagePlacement {
  const area = layout.image;
  const part = drawnPart(crop, image, layout);
  const scale = area.width / part.width;
  return {
    x: area.x + area.width / 2,
    y: area.y + area.height / 2,
    offsetX: part.x + part.width / 2,
    offsetY: part.y + part.height / 2,
    width: image.widthPx,
    height: image.heightPx,
    scaleX: orientation.mirrored ? -scale : scale,
    scaleY: scale,
    rotation: orientation.rotationDeg,
  };
}

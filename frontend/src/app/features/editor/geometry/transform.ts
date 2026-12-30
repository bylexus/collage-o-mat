// Frame resize and crop pan/zoom math. Pure functions: no Angular, no DOM, no Konva.
import { imageOrientation } from '../../../core/models/photo';
import type { ImageOrientation, NormalizedRect, PhotoProps } from '../../../core/models/photo';
import { cosSin, coverCrop, cropInsideImage, imageAspect } from './crop';
import { clamp, finiteOr, isPositiveFinite } from './numbers';

/** Position, size and rotation of a frame (mm, degrees). Centre coordinates like `PhotoProps`. */
export interface FrameBox {
  cxMm: number;
  cyMm: number;
  widthMm: number;
  heightMm: number;
  rotationDeg: number;
}

/** Pixel size of the source image. */
export interface ImageSize {
  widthPx: number;
  heightPx: number;
}

/** A point in normalized coordinates (0..1). */
interface NormalizedPoint {
  x: number;
  y: number;
}

/** Smallest crop as a part of the cover crop (0.05 = at most 20× zoom). */
const MIN_CROP_SIZE = 0.05;

/** Degrees in a full turn. */
const FULL_TURN_DEG = 360;

/** Upper bound of a normalized rotation; the range is (-180, 180]. */
const HALF_TURN_DEG = 180;

/** Centre of the frame in normalized frame coordinates (default zoom anchor). */
const FRAME_CENTER: Readonly<NormalizedPoint> = { x: 0.5, y: 0.5 };

/**
 * Applies a moved/rotated/resized frame to the props.
 * - `keepAspect` (move, rotation, resize with the same aspect): the crop stays the same.
 * - otherwise (frame aspect changed): the crop is recomputed as "cover" around the current
 *   crop centre, so the frame stays filled.
 * z and border are kept.
 *
 * Guards: non-finite box values keep the current props value; sides are at least `MIN_FRAME_SIZE_MM`; the
 * rotation is normalized to (-180, 180]. If a side had to be enlarged to the minimum, the aspect changed, so
 * the crop is recomputed even with `keepAspect` (the image is never distorted).
 */
export function applyFrameBox(
  props: PhotoProps,
  box: FrameBox,
  image: ImageSize,
  keepAspect: boolean,
): PhotoProps {
  const requestedWidth = finiteOr(box.widthMm, props.widthMm);
  const requestedHeight = finiteOr(box.heightMm, props.heightMm);
  const widthMm = frameSide(requestedWidth);
  const heightMm = frameSide(requestedHeight);
  const sizeWasGuarded = widthMm !== requestedWidth || heightMm !== requestedHeight;
  const crop =
    keepAspect && !sizeWasGuarded
      ? props.crop
      : coverCrop(
          imageAspect(image.widthPx, image.heightPx),
          widthMm / heightMm,
          cropCentre(props.crop),
          imageOrientation(props).rotationDeg,
        );
  return {
    ...props,
    cxMm: finiteOr(box.cxMm, props.cxMm),
    cyMm: finiteOr(box.cyMm, props.cyMm),
    widthMm,
    heightMm,
    rotationDeg: normalizeRotationDeg(finiteOr(box.rotationDeg, props.rotationDeg)),
    crop,
  };
}

/**
 * Crop mode, drag: moves the image inside the frame by a delta in frame-local mm (positive dx = image moves
 * right). The crop keeps its size and stays inside the image. `frameWidthMm` / `frameHeightMm` are the size of
 * the crop in mm as it is drawn.
 *
 * A non-finite delta counts as 0. An invalid frame size or crop size returns `crop` unchanged (same object).
 */
export function panCrop(
  crop: NormalizedRect,
  dxMm: number,
  dyMm: number,
  frameWidthMm: number,
  frameHeightMm: number,
  image: ImageSize,
  orientation: ImageOrientation,
): NormalizedRect {
  if (!isPositiveFinite(frameWidthMm) || !isPositiveFinite(frameHeightMm) || !hasValidSize(crop)) {
    return crop;
  }
  const dx = -finiteOr(dxMm, 0) / frameWidthMm;
  const dy = -finiteOr(dyMm, 0) / frameHeightMm;
  return moveCrop(crop, dx, dy, crop, image, orientation);
}

/**
 * Crop mode, zoom: scales the crop by `1 / factor` (factor > 1 = zoom in) around `anchor` (normalized point
 * in the frame along the frame axes, 0..1; default the frame centre). The crop keeps its aspect, stays inside
 * the image and is never larger than the cover crop at this rotation nor smaller than `MIN_CROP_SIZE` of it.
 *
 * - The image point under `anchor` stays under it, unless the size limits or the image edges clamp the crop.
 * - A non-positive or non-finite factor, or an invalid crop size, returns `crop` unchanged (same object).
 *   A non-finite anchor coordinate uses the frame centre; the anchor is limited to 0..1.
 */
export function zoomCrop(
  crop: NormalizedRect,
  factor: number,
  anchor: { x: number; y: number },
  image: ImageSize,
  orientation: ImageOrientation,
): NormalizedRect {
  if (!isPositiveFinite(factor) || !hasValidSize(crop)) {
    return crop;
  }
  const zoom = clamp(cropZoom(crop, image, orientation) * factor, 1, 1 / MIN_CROP_SIZE);
  const size = cropOfZoom(crop, zoom, image, orientation);
  const anchorX = clamp(anchor.x, 0, 1, FRAME_CENTER.x) - FRAME_CENTER.x;
  const anchorY = clamp(anchor.y, 0, 1, FRAME_CENTER.y) - FRAME_CENTER.y;
  const shrink = 1 - size.width / crop.width;
  return moveCrop(crop, anchorX * shrink, anchorY * shrink, size, image, orientation);
}

/** Zoom of a crop: width of the cover crop at this rotation / crop width (1 = largest crop). */
export function cropZoom(
  crop: NormalizedRect,
  image: ImageSize,
  orientation: ImageOrientation,
): number {
  return coverOf(crop, image, orientation).width / crop.width;
}

/**
 * The crop after a change of the rotation or mirror from `from` to `to`: same image point at the frame
 * centre (moved only as far as necessary to stay inside the image), same frame aspect and same zoom value.
 * An invalid crop size returns `crop` unchanged (same object).
 */
export function reorientCrop(
  crop: NormalizedRect,
  image: ImageSize,
  from: ImageOrientation,
  to: ImageOrientation,
): NormalizedRect {
  if (!hasValidSize(crop)) {
    return crop;
  }
  const size = cropOfZoom(crop, cropZoom(crop, image, from), image, to);
  return moveCrop(crop, 0, 0, size, image, to);
}

/** Cover crop with the frame aspect of `crop` at the rotation. */
function coverOf(
  crop: NormalizedRect,
  image: ImageSize,
  orientation: ImageOrientation,
): NormalizedRect {
  const aspect = imageAspect(image.widthPx, image.heightPx);
  const frameAspect = (crop.width / crop.height) * aspect;
  return coverCrop(aspect, frameAspect, cropCentre(crop), orientation.rotationDeg);
}

/** Size of the crop with the frame aspect of `crop` and the given zoom at the rotation. */
function cropOfZoom(
  crop: NormalizedRect,
  zoom: number,
  image: ImageSize,
  orientation: ImageOrientation,
): { width: number; height: number } {
  const cover = coverOf(crop, image, orientation);
  return { width: cover.width / zoom, height: cover.height / zoom };
}

/**
 * Moves the centre of `crop` by a part of its sides along the frame axes (1 = one crop width / height), gives
 * it the size `size` and keeps it inside the image. The move is converted into the image axes: turned back by
 * the rotation, then the mirror.
 */
function moveCrop(
  crop: NormalizedRect,
  dx: number,
  dy: number,
  size: { width: number; height: number },
  image: ImageSize,
  orientation: ImageOrientation,
): NormalizedRect {
  const aspect = imageAspect(image.widthPx, image.heightPx);
  const { cos, sin } = cosSin(orientation.rotationDeg);
  // Unit: image height = 1.
  const frameX = dx * crop.width * aspect;
  const frameY = dy * crop.height;
  const imageX = (frameX * cos + frameY * sin) * (orientation.mirrored ? -1 : 1);
  const imageY = frameY * cos - frameX * sin;
  const centre = cropCentre(crop);
  return cropInsideImage(
    { x: centre.x + imageX / aspect, y: centre.y + imageY },
    size.width,
    size.height,
    aspect,
    orientation.rotationDeg,
  );
}

/** Rotation in degrees normalized to (-180, 180]; a non-finite value gives 0. */
export function normalizeRotationDeg(rotationDeg: number): number {
  if (!Number.isFinite(rotationDeg)) {
    return 0;
  }
  const positive = ((rotationDeg % FULL_TURN_DEG) + FULL_TURN_DEG) % FULL_TURN_DEG;
  // `+ 0` turns a possible -0 into 0.
  return (positive > HALF_TURN_DEG ? positive - FULL_TURN_DEG : positive) + 0;
}

/** Centre of the crop in normalized image coordinates. */
function cropCentre(crop: NormalizedRect): NormalizedPoint {
  return { x: crop.x + crop.width / 2, y: crop.y + crop.height / 2 };
}

/** True if both crop sides are finite and greater than 0. */
function hasValidSize(crop: NormalizedRect): boolean {
  return isPositiveFinite(crop.width) && isPositiveFinite(crop.height);
}

/** Smallest frame side in mm; protects against zero, negative or invalid sizes. */
export const MIN_FRAME_SIZE_MM = 1;

/** A frame side of at least `MIN_FRAME_SIZE_MM` (also for NaN and infinite values). */
export function frameSide(sizeMm: number): number {
  return Number.isFinite(sizeMm) ? Math.max(MIN_FRAME_SIZE_MM, sizeMm) : MIN_FRAME_SIZE_MM;
}

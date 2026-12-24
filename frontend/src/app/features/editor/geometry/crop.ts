// Crop math in normalized image coordinates (0..1). Pure functions: no Angular, no DOM.
import type { NormalizedRect } from '../../../core/models/photo';
import { clamp, isPositiveFinite } from './numbers';

/** Centre of the image in normalized coordinates. */
const IMAGE_CENTER: Readonly<{ x: number; y: number }> = { x: 0.5, y: 0.5 };

/** Aspect used for an image with an invalid pixel size. */
const FALLBACK_IMAGE_ASPECT = 1;

/** Image aspect (width / height) from a pixel size; `FALLBACK_IMAGE_ASPECT` if the size is invalid. */
export function imageAspect(widthPx: number, heightPx: number): number {
  return isPositiveFinite(widthPx) && isPositiveFinite(heightPx)
    ? widthPx / heightPx
    : FALLBACK_IMAGE_ASPECT;
}

/** The whole image. */
export function fullCrop(): NormalizedRect {
  return { x: 0, y: 0, width: 1, height: 1 };
}

/** Cosine and sine of an angle in degrees, exact (0, 1, -1) at multiples of 90°. */
export function cosSin(rotationDeg: number): { cos: number; sin: number } {
  const quarterTurns = rotationDeg / 90;
  if (Number.isInteger(quarterTurns)) {
    const index = ((quarterTurns % 4) + 4) % 4;
    return { cos: [1, 0, -1, 0][index], sin: [0, 1, 0, -1][index] };
  }
  const rad = (rotationDeg * Math.PI) / 180;
  return { cos: Math.cos(rad), sin: Math.sin(rad) };
}

/**
 * Largest crop with the frame aspect ("cover"), centred on `center` (normalized, default the image centre)
 * and clamped inside the image. A non-positive or invalid aspect gives the full crop.
 * With a rotation the crop is the largest one whose turned rectangle is inside the image (meaning of a
 * turned crop: see `PhotoProps.crop`), so the frame has no empty corners.
 * @param imageAspect source image width / height
 * @param frameAspect frame width / height
 * @param rotationDeg rotation of the image inside the frame
 */
export function coverCrop(
  imageAspect: number,
  frameAspect: number,
  center: { x: number; y: number } = IMAGE_CENTER,
  rotationDeg = 0,
): NormalizedRect {
  if (!isPositiveFinite(imageAspect) || !isPositiveFinite(frameAspect)) {
    return fullCrop();
  }
  if (rotationDeg !== 0) {
    const { cos, sin } = cosSin(rotationDeg);
    const c = Math.abs(cos);
    const s = Math.abs(sin);
    // Unit: image height = 1, so the image width is `imageAspect`.
    const height = Math.min(imageAspect / (frameAspect * c + s), 1 / (frameAspect * s + c));
    const width = (height * frameAspect) / imageAspect;
    return cropInsideImage(center, width, height, imageAspect, rotationDeg);
  }
  const imageIsWider = imageAspect > frameAspect;
  const width = imageIsWider ? frameAspect / imageAspect : 1;
  const height = imageIsWider ? 1 : imageAspect / frameAspect;
  return {
    x: centredStart(center.x, width, IMAGE_CENTER.x),
    y: centredStart(center.y, height, IMAGE_CENTER.y),
    width,
    height,
  };
}

/**
 * The crop of the given size (normalized) centred on `center`, moved as little as necessary so that its
 * rectangle, turned by `rotationDeg`, stays inside the image. An axis on which it does not fit is centred.
 */
export function cropInsideImage(
  center: { x: number; y: number },
  width: number,
  height: number,
  imageAspect: number,
  rotationDeg: number,
): NormalizedRect {
  const { cos, sin } = cosSin(rotationDeg);
  const c = Math.abs(cos);
  const s = Math.abs(sin);
  // Half extent of the turned rectangle along the image axes (normalized), at most the half image.
  const halfX = Math.min((width * c + (height / imageAspect) * s) / 2, 0.5);
  const halfY = Math.min((width * imageAspect * s + height * c) / 2, 0.5);
  return {
    x: clamp(center.x, halfX, 1 - halfX, IMAGE_CENTER.x) - width / 2,
    y: clamp(center.y, halfY, 1 - halfY, IMAGE_CENTER.y) - height / 2,
    width,
    height,
  };
}

/**
 * Start of a crop side of length `size` (0..1) centred on `centre`, clamped so the side stays inside 0..1.
 * A non-finite centre uses `fallbackCentre`.
 */
function centredStart(centre: number, size: number, fallbackCentre: number): number {
  const safeCentre = Number.isFinite(centre) ? centre : fallbackCentre;
  return clamp(safeCentre - size / 2, 0, 1 - size);
}

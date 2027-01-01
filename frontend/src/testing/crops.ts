/**
 * Independent model of a crop (see `PhotoProps.crop`): an image that is mirrored, then rotated clockwise
 * around the centre of the crop. Not part of the app build.
 */
import { ImageOrientation, NormalizedRect } from '../app/core/models/photo';
import { ImageSize } from '../app/features/editor/geometry/transform';
import { Point } from '../app/features/editor/geometry/rect';

/** Width / height of the frame that shows the crop without a distortion. */
export function cropAspect(crop: NormalizedRect, image: ImageSize): number {
  return (crop.width * image.widthPx) / (crop.height * image.heightPx);
}

/** The image point (normalized) at the point `x` / `y` (0..1) of the frame. */
export function imagePointAt(
  crop: NormalizedRect,
  { x, y }: Point,
  image: ImageSize,
  { rotationDeg, mirrored }: ImageOrientation,
): Point {
  const angle = (rotationDeg * Math.PI) / 180;
  // From the frame centre, in image px along the frame axes.
  const right = (x - 0.5) * crop.width * image.widthPx;
  const down = (y - 0.5) * crop.height * image.heightPx;
  // Turned back (counterclockwise on the screen), then mirrored back.
  const along = right * Math.cos(angle) + down * Math.sin(angle);
  const across = down * Math.cos(angle) - right * Math.sin(angle);
  return {
    x: crop.x + crop.width / 2 + ((mirrored ? -1 : 1) * along) / image.widthPx,
    y: crop.y + crop.height / 2 + across / image.heightPx,
  };
}

/** The image points at the four frame corners. */
export function cropCorners(
  crop: NormalizedRect,
  image: ImageSize,
  orientation: ImageOrientation,
): Point[] {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ].map((corner) => imagePointAt(crop, corner, image, orientation));
}

/** The image covers the frame completely: no empty corner. */
export function expectCovered(
  crop: NormalizedRect,
  image: ImageSize,
  orientation: ImageOrientation = { rotationDeg: 0, mirrored: false },
): void {
  for (const { x, y } of cropCorners(crop, image, orientation)) {
    expect(Math.min(x, y)).toBeGreaterThanOrEqual(-1e-9);
    expect(Math.max(x, y)).toBeLessThanOrEqual(1 + 1e-9);
  }
}

export function expectPoint(actual: Point, { x, y }: Point): void {
  expect(actual.x).toBeCloseTo(x, 9);
  expect(actual.y).toBeCloseTo(y, 9);
}

export function expectCrop(actual: NormalizedRect, x: number, y: number, w: number, h: number) {
  expect(actual.x).toBeCloseTo(x, 9);
  expect(actual.y).toBeCloseTo(y, 9);
  expect(actual.width).toBeCloseTo(w, 9);
  expect(actual.height).toBeCloseTo(h, 9);
}

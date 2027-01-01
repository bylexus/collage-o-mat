/** Checks of arranged frames: properties that must be true for each arrangement. Not part of the app build. */
import { PhotoProps } from '../app/core/models/photo';
import { ArrangePhoto, FrameMap } from '../app/features/editor/arrange/types';
import { Rect } from '../app/features/editor/geometry/rect';

/** Rounding difference (mm) that the checks allow. */
const TOLERANCE_MM = 1e-6;

/** Image sizes in px: landscape 3:2 and 4:3, portrait 2:3, square, panorama. */
const IMAGE_SIZES = [
  [3000, 2000],
  [4000, 3000],
  [2000, 3000],
  [2500, 2500],
  [6000, 2000],
] as const;

/** `count` photos (ids from 1) with different image sizes. */
export function mixedPhotos(count: number): ArrangePhoto[] {
  return Array.from({ length: count }, (_, index) => {
    const [widthPx, heightPx] = IMAGE_SIZES[index % IMAGE_SIZES.length];
    return { id: index + 1, widthPx, heightPx };
  });
}

/** One photo per aspect (width / height), ids from 1. */
export function photosOfAspects(...aspects: number[]): ArrangePhoto[] {
  return aspects.map((aspect, index) => ({
    id: index + 1,
    widthPx: aspect * 1200,
    heightPx: 1200,
  }));
}

/** The frame of photo `id`; an error if there is none. */
export function frameOf(frames: FrameMap, id: number): PhotoProps {
  const frame = frames.get(id);
  if (!frame) {
    throw new Error(`No frame for photo ${id}`);
  }
  return frame;
}

/** The rectangle of a frame without rotation. */
export function rectOf(frame: PhotoProps): Rect {
  return {
    x: frame.cxMm - frame.widthMm / 2,
    y: frame.cyMm - frame.heightMm / 2,
    width: frame.widthMm,
    height: frame.heightMm,
  };
}

export function rectsOf(frames: FrameMap): Rect[] {
  return [...frames.values()].map(rectOf);
}

/** True if all photos have the same frames (also the same crops and z). */
export function sameFrames(a: FrameMap, b: FrameMap): boolean {
  const sorted = (frames: FrameMap) => [...frames].sort(([x], [y]) => x - y);
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}

export function expectRect(actual: Rect, x: number, y: number, width: number, height: number) {
  expect(actual.x).toBeCloseTo(x, 6);
  expect(actual.y).toBeCloseTo(y, 6);
  expect(actual.width).toBeCloseTo(width, 6);
  expect(actual.height).toBeCloseTo(height, 6);
}

/** Each photo has exactly one frame, and z counts from 0 without a gap. */
export function expectOneFramePerPhoto(frames: FrameMap, photos: readonly ArrangePhoto[]): void {
  const ascending = (a: number, b: number) => a - b;
  expect([...frames.keys()].sort(ascending)).toEqual(photos.map(({ id }) => id).sort(ascending));
  expect([...frames.values()].map(({ z }) => z).sort(ascending)).toEqual(
    photos.map((_, index) => index),
  );
}

/** All numbers are finite and no side is below the smallest frame size (1 mm). */
export function expectValidFrames(frames: FrameMap): void {
  for (const { cxMm, cyMm, widthMm, heightMm, rotationDeg, crop } of frames.values()) {
    const values = [cxMm, cyMm, widthMm, heightMm, rotationDeg, ...Object.values(crop)];
    expect(values.every(Number.isFinite)).toBe(true);
    expect(Math.min(widthMm, heightMm)).toBeGreaterThanOrEqual(1);
  }
}

/** The crops are inside the image and have the aspect of the frame: no photo is distorted. */
export function expectUndistorted(frames: FrameMap, photos: readonly ArrangePhoto[]): void {
  for (const { id, widthPx, heightPx } of photos) {
    const { crop, widthMm, heightMm } = frameOf(frames, id);
    expect(crop.x).toBeGreaterThanOrEqual(0);
    expect(crop.y).toBeGreaterThanOrEqual(0);
    expect(crop.x + crop.width).toBeLessThanOrEqual(1 + TOLERANCE_MM);
    expect(crop.y + crop.height).toBeLessThanOrEqual(1 + TOLERANCE_MM);
    const cropAspect = (crop.width * widthPx) / (crop.height * heightPx);
    expect(cropAspect / (widthMm / heightMm)).toBeCloseTo(1, 6);
  }
}

export function isInside({ x, y, width, height }: Rect, area: Rect): boolean {
  return (
    x >= area.x - TOLERANCE_MM &&
    y >= area.y - TOLERANCE_MM &&
    x + width <= area.x + area.width + TOLERANCE_MM &&
    y + height <= area.y + area.height + TOLERANCE_MM
  );
}

/** True if the distance of the rectangles is smaller than `gap` on both axes. */
export function areCloserThan(a: Rect, b: Rect, gap: number): boolean {
  const limit = gap - TOLERANCE_MM;
  return (
    a.x - (b.x + b.width) < limit &&
    b.x - (a.x + a.width) < limit &&
    a.y - (b.y + b.height) < limit &&
    b.y - (a.y + a.height) < limit
  );
}

/** All rectangles are in the area, and no two are closer than the gap (gap 0: no overlap). */
export function expectSeparate(rects: readonly Rect[], area: Rect, gap: number): void {
  rects.forEach((rect, index) => {
    expect(isInside(rect, area), `frame ${index} is inside`).toBe(true);
    rects.slice(index + 1).forEach((other, offset) => {
      expect(areCloserThan(rect, other, gap), `frames ${index} / ${index + 1 + offset}`).toBe(
        false,
      );
    });
  });
}

/**
 * The rectangles fill the area completely, with exactly `gap` between them: with half a gap added on each
 * side, they do not overlap and their areas add up to the area (also with half a gap on each side).
 */
export function expectTiled(rects: readonly Rect[], area: Rect, gap: number): void {
  expectSeparate(rects, area, gap);
  const withGap = ({ width, height }: Rect) => (width + gap) * (height + gap);
  const total = rects.reduce((sum, rect) => sum + withGap(rect), 0);
  expect(total / withGap(area)).toBeCloseTo(1, 6);
}

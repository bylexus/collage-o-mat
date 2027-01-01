import {
  areCloserThan,
  expectOneFramePerPhoto,
  expectUndistorted,
  expectValidFrames,
  frameOf,
  isInside,
  mixedPhotos,
  photosOfAspects,
  rectOf,
} from '../../../../testing/arrangement';
import { randomSequence, seededRandom } from '../../../../testing/helpers';
import { HeapSettings } from '../../../core/models/collage';
import { PhotoProps } from '../../../core/models/photo';
import { arrangeHeap } from './heap';
import { ArrangePhoto } from './types';

/** With the margin of 10 mm, the content area is 300 × 200 mm = 60000 mm². */
const PAGE = { widthMm: 320, heightMm: 220 };
const CONTENT = { x: 10, y: 10, width: 300, height: 200 };
const CONTENT_AREA = 60000;
const SEEDS = [1, 2, 3, 4, 5];

/** No size change and no rotation. */
function heap(overrides: Partial<HeapSettings> = {}): HeapSettings {
  return {
    aspect: 'full',
    coveragePercent: 100,
    sizeVariationPercent: 0,
    maxRotationDeg: 0,
    marginMm: 10,
    ...overrides,
  };
}

function arrange(photos: ArrangePhoto[], settings: HeapSettings, seed = 1) {
  return arrangeHeap(photos, PAGE, settings, seededRandom(seed));
}

function totalArea(frames: ReturnType<typeof arrange>): number {
  return [...frames.values()].reduce((sum, { widthMm, heightMm }) => sum + widthMm * heightMm, 0);
}

/** Bounding box of the rotated frame. */
function boundsOf({ cxMm, cyMm, widthMm, heightMm, rotationDeg }: PhotoProps) {
  const angle = (Math.abs(rotationDeg) * Math.PI) / 180;
  const width = widthMm * Math.cos(angle) + heightMm * Math.sin(angle);
  const height = widthMm * Math.sin(angle) + heightMm * Math.cos(angle);
  return { x: cxMm - width / 2, y: cyMm - height / 2, width, height };
}

describe('arrangeHeap', () => {
  it('gives no frames without photos', () => {
    expect(arrange([], heap()).size).toBe(0);
  });

  it.each(SEEDS)('keeps all rotated photos in the content area (seed %d)', (seed) => {
    const photos = mixedPhotos(15);
    const settings = heap({ coveragePercent: 200, sizeVariationPercent: 50, maxRotationDeg: 45 });

    const frames = arrange(photos, settings, seed);

    expectOneFramePerPhoto(frames, photos);
    expectUndistorted(frames, photos);
    for (const frame of frames.values()) {
      expect(isInside(boundsOf(frame), CONTENT)).toBe(true);
    }
  });

  it.each([
    { coveragePercent: 100, area: CONTENT_AREA },
    { coveragePercent: 10, area: 0.3 * CONTENT_AREA },
    { coveragePercent: 999, area: 3 * CONTENT_AREA },
    { coveragePercent: NaN, area: 1.2 * CONTENT_AREA },
  ])('covers $area mm² for the coverage $coveragePercent %', ({ coveragePercent, area }) => {
    const photos = photosOfAspects(...new Array<number>(20).fill(1.5));

    expect(totalArea(arrange(photos, heap({ coveragePercent })))).toBeCloseTo(area, 3);
  });

  it.each([
    { maxRotationDeg: 10, limit: 10 },
    { maxRotationDeg: 90, limit: 45 },
    { maxRotationDeg: -5, limit: 0 },
  ])('rotates by at most $limit° for the setting $maxRotationDeg', ({ maxRotationDeg, limit }) => {
    const angles = SEEDS.flatMap((seed) =>
      [...arrange(mixedPhotos(20), heap({ maxRotationDeg }), seed).values()].map(
        ({ rotationDeg }) => rotationDeg,
      ),
    );

    // 100 random angles: both directions, and nearly up to the limit.
    expect(Math.max(...angles)).toBeLessThanOrEqual(limit);
    expect(Math.min(...angles)).toBeGreaterThanOrEqual(-limit);
    expect(Math.max(...angles)).toBeGreaterThanOrEqual(0.8 * limit);
    expect(Math.min(...angles)).toBeLessThanOrEqual(-0.8 * limit);
  });

  it.each([
    { sizeVariationPercent: 20, limit: 0.2 },
    { sizeVariationPercent: 90, limit: 0.5 },
  ])('changes the sides by at most ±$limit', ({ sizeVariationPercent, limit }) => {
    const photos = photosOfAspects(...new Array<number>(60).fill(1.5));
    // 60 photos on 60000 mm²: 1000 mm² each.
    const side = Math.sqrt(1000 * 1.5);

    const factors = [...arrange(photos, heap({ sizeVariationPercent })).values()].map(
      ({ widthMm }) => widthMm / side,
    );

    expect(Math.min(...factors)).toBeGreaterThanOrEqual(1 - limit);
    expect(Math.max(...factors)).toBeLessThanOrEqual(1 + limit);
    expect(Math.max(...factors) - Math.min(...factors)).toBeGreaterThan(limit);
  });

  it('uses the print aspect in the direction of the image', () => {
    const photos = photosOfAspects(2, 1, 0.5);

    const frames = arrange(photos, heap({ aspect: '5:4', coveragePercent: 30 }));

    const aspects = [1, 2, 3]
      .map((id) => rectOf(frameOf(frames, id)))
      .map((r) => r.width / r.height);
    expect(aspects[0]).toBeCloseTo(1.25, 6);
    expect(aspects[1]).toBeCloseTo(1.25, 6);
    expect(aspects[2]).toBeCloseTo(0.8, 6);
    expectUndistorted(frames, photos);
  });

  it('shows the whole image with the aspect "full"', () => {
    const [frame] = arrange(photosOfAspects(0.5), heap({ coveragePercent: 30 })).values();

    expect(frame.crop).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    expect(frame.widthMm / frame.heightMm).toBeCloseTo(0.5, 6);
  });

  it('prefers a free place to a covered place', () => {
    // Per photo: size, rotation, then x and y of each place. Photo 2 first gets the place of photo 1.
    const random = randomSequence(0.5, 0.5, 0, 0, 0.5, 0.5, 0, 0, 1, 1);

    const frames = arrangeHeap(
      photosOfAspects(1.5, 1.5),
      PAGE,
      heap({ coveragePercent: 30 }),
      random,
    );

    const [first, second] = [1, 2].map((id) => rectOf(frameOf(frames, id)));
    expect(areCloserThan(first, second, 0)).toBe(false);
  });

  it('places the later photos on top', () => {
    const frames = arrange(mixedPhotos(4), heap());

    expect([1, 2, 3, 4].map((id) => frameOf(frames, id).z)).toEqual([0, 1, 2, 3]);
  });

  it.each([NaN, Infinity, -1, 2])('gives valid frames for the random value %d', (value) => {
    const frames = arrangeHeap(mixedPhotos(3), PAGE, heap({ maxRotationDeg: 45 }), () => value);

    expectValidFrames(frames);
    for (const frame of frames.values()) {
      expect(isInside(boundsOf(frame), CONTENT)).toBe(true);
    }
  });
});

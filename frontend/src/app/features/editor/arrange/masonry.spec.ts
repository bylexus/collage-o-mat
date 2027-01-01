import {
  expectOneFramePerPhoto,
  expectRect,
  expectTiled,
  expectUndistorted,
  expectValidFrames,
  frameOf,
  mixedPhotos,
  photosOfAspects,
  rectOf,
  rectsOf,
} from '../../../../testing/arrangement';
import { seededRandom } from '../../../../testing/helpers';
import { MasonrySettings } from '../../../core/models/collage';
import { arrangeMasonry, lineCost } from './masonry';
import { ArrangePhoto } from './types';

const PAGE = { widthMm: 200, heightMm: 100 };

function masonry(overrides: Partial<MasonrySettings> = {}): MasonrySettings {
  return {
    direction: 'rows',
    count: null,
    gapMm: 0,
    marginMm: 0,
    randomOrder: false,
    ...overrides,
  };
}

function arrange(photos: ArrangePhoto[], settings: MasonrySettings, seed = 1) {
  return arrangeMasonry(photos, PAGE, settings, seededRandom(seed));
}

/** Number of different line positions. */
function lineCount(frames: ReturnType<typeof arrange>, axis: 'x' | 'y'): number {
  return new Set(rectsOf(frames).map((rect) => rect[axis].toFixed(6))).size;
}

describe('arrangeMasonry', () => {
  it('gives no frames without photos', () => {
    expect(arrange([], masonry()).size).toBe(0);
  });

  describe.each(['rows', 'columns'] as const)('direction %s', (direction) => {
    it.each([
      { count: null, randomOrder: false },
      { count: null, randomOrder: true },
      { count: 1, randomOrder: false },
      { count: 4, randomOrder: false },
      { count: 4, randomOrder: true },
    ])(
      'fills the content area: count $count, random order $randomOrder',
      ({ count, randomOrder }) => {
        const photos = mixedPhotos(14);

        const frames = arrange(
          photos,
          masonry({ direction, count, randomOrder, gapMm: 3, marginMm: 10 }),
        );

        expectOneFramePerPhoto(frames, photos);
        expectTiled(rectsOf(frames), { x: 10, y: 10, width: 180, height: 80 }, 3);
        expectUndistorted(frames, photos);
        if (count !== null) {
          expect(lineCount(frames, direction === 'rows' ? 'y' : 'x')).toBe(count);
        }
      },
    );
  });

  it('finds the split without a crop, in the order of the ids', () => {
    // Two rows of 200 × 50 mm need an aspect sum of 4 each: 1 + 3 and 2 + 2.
    const photos = photosOfAspects(1, 2, 2, 3);

    const frames = arrange(photos, masonry());

    expectRect(rectOf(frameOf(frames, 1)), 0, 0, 50, 50);
    expectRect(rectOf(frameOf(frames, 4)), 50, 0, 150, 50);
    expectRect(rectOf(frameOf(frames, 2)), 0, 50, 100, 50);
    expectRect(rectOf(frameOf(frames, 3)), 100, 50, 100, 50);
    expect([1, 4, 2, 3].map((id) => frameOf(frames, id).z)).toEqual([0, 1, 2, 3]);
  });

  it('improves the first split until there is no crop', () => {
    // Two rows of 200 × 50 mm need an aspect sum of 4 each: 2 + 2 and 3 × 4/3. One photo after the other
    // into the shorter row gives 14/3 and 10/3, so photos must be exchanged.
    const photos = photosOfAspects(2, 2, 4 / 3, 4 / 3, 4 / 3);

    const frames = arrange(photos, masonry({ count: 2 }));

    expectRect(rectOf(frameOf(frames, 1)), 0, 0, 100, 50);
    expectRect(rectOf(frameOf(frames, 2)), 100, 0, 100, 50);
    expectRect(rectOf(frameOf(frames, 3)), 0, 50, 200 / 3, 50);
    expectRect(rectOf(frameOf(frames, 4)), 200 / 3, 50, 200 / 3, 50);
    expectRect(rectOf(frameOf(frames, 5)), 400 / 3, 50, 200 / 3, 50);
  });

  it('leaves the last lines empty if there are more lines than photos', () => {
    const frames = arrange(mixedPhotos(2), masonry({ count: 5 }));

    expectRect(rectOf(frameOf(frames, 1)), 0, 0, 200, 20);
    expectRect(rectOf(frameOf(frames, 2)), 0, 20, 200, 20);
  });

  it.each([
    { count: 2.9, lines: 2 },
    { count: 0, lines: 1 },
  ])('uses $lines lines for the count $count', ({ count, lines }) => {
    expect(lineCount(arrange(mixedPhotos(8), masonry({ count })), 'y')).toBe(lines);
  });

  it('uses at most 20 lines automatically', () => {
    const photos = photosOfAspects(...new Array<number>(40).fill(60));

    expect(lineCount(arrange(photos, masonry()), 'y')).toBe(20);
  });

  it('ends for many photos', () => {
    const photos = mixedPhotos(150);

    const frames = arrange(photos, masonry());

    expectOneFramePerPhoto(frames, photos);
    expectTiled(rectsOf(frames), { x: 0, y: 0, width: 200, height: 100 }, 0);
  });

  it('gives valid frames if the gaps are larger than the page', () => {
    const frames = arrange(mixedPhotos(6), masonry({ gapMm: 500 }));

    expectValidFrames(frames);
  });
});

describe('lineCost', () => {
  const geometry = { length: 100, side: 50, gap: 0 };

  it('is the sum of the cropped parts of the photos', () => {
    expect(lineCost(10, 3, 10, geometry)).toBe(0);
    // Half or double the natural length: half of each photo is cropped.
    expect(lineCost(5, 3, 10, geometry)).toBeCloseTo(1.5, 9);
    expect(lineCost(20, 3, 10, geometry)).toBeCloseTo(1.5, 9);
  });

  it('takes the gaps from the length', () => {
    expect(lineCost(10, 3, 10, { length: 120, side: 50, gap: 10 })).toBe(0);
  });

  it('is 0 for an empty line and infinite for a line without space', () => {
    expect(lineCost(0, 0, 10, geometry)).toBe(0);
    expect(lineCost(10, 1, 0, geometry)).toBe(Infinity);
    expect(lineCost(10, 3, 10, { length: 20, side: 50, gap: 10 })).toBe(Infinity);
  });
});

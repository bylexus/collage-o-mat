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
  sameFrames,
} from '../../../../testing/arrangement';
import { seededRandom } from '../../../../testing/helpers';
import { BlocksSettings } from '../../../core/models/collage';
import { arrangeBlocks } from './blocks';
import { ArrangePhoto } from './types';

const PAGE = { widthMm: 300, heightMm: 200 };

function blocks(overrides: Partial<BlocksSettings> = {}): BlocksSettings {
  return { count: null, gapMm: 0, marginMm: 0, randomOrder: false, ...overrides };
}

function arrange(photos: ArrangePhoto[], settings: BlocksSettings, seed = 1) {
  return arrangeBlocks(photos, PAGE, settings, seededRandom(seed));
}

describe('arrangeBlocks', () => {
  it('gives no frames without photos', () => {
    expect(arrange([], blocks()).size).toBe(0);
  });

  it('fills the content area with one photo', () => {
    const frames = arrange(mixedPhotos(1), blocks({ marginMm: 10 }));

    expectRect(rectOf(frameOf(frames, 1)), 10, 10, 280, 180);
  });

  it.each([
    { count: 2, randomOrder: false },
    { count: 11, randomOrder: false },
    { count: 11, randomOrder: true },
  ])('fills the content area: $count photos, random $randomOrder', ({ count, randomOrder }) => {
    const photos = mixedPhotos(count);

    const frames = arrange(photos, blocks({ gapMm: 4, marginMm: 10, randomOrder }));

    expectOneFramePerPhoto(frames, photos);
    expectTiled(rectsOf(frames), { x: 10, y: 10, width: 280, height: 180 }, 4);
    expectUndistorted(frames, photos);
  });

  it.each([
    { count: 4, width: 150, height: 100 },
    { count: 9, width: 100, height: 200 / 3 },
  ])('finds the blocks without a crop for $count equal photos', ({ count, width, height }) => {
    // Photos of 3:2 fit a page of 3:2 as 2 × 2 or 3 × 3 without a crop.
    const frames = arrange(photosOfAspects(...new Array<number>(count).fill(1.5)), blocks());

    for (const { widthMm, heightMm } of frames.values()) {
      expect(widthMm).toBeCloseTo(width, 6);
      expect(heightMm).toBeCloseTo(height, 6);
    }
  });

  it.each([false, true])('depends on the random source only if it is on: %s', (randomOrder) => {
    const results = [1, 2, 3].map((seed) => arrange(mixedPhotos(8), blocks({ randomOrder }), seed));

    const same = results.slice(1).every((frames) => sameFrames(frames, results[0]));
    expect(same).toBe(!randomOrder);
  });

  it('places only the first photos on the page if a count is set', () => {
    const photos = mixedPhotos(6);

    const frames = arrange(photos, blocks({ count: 4 }));

    expectOneFramePerPhoto(frames, photos);
    expectTiled(
      [1, 2, 3, 4].map((id) => rectOf(frameOf(frames, id))),
      { x: 0, y: 0, width: 300, height: 200 },
      0,
    );
    expectRect(rectOf(frameOf(frames, 5)), 310, 0, 75, 25);
    expectRect(rectOf(frameOf(frames, 6)), 310, 10, 75, 50);
    expect([5, 6].map((id) => frameOf(frames, id).z)).toEqual([4, 5]);
  });

  it.each([
    { count: 0, onPage: 1 },
    { count: 2.9, onPage: 2 },
    { count: 99, onPage: 5 },
    { count: NaN, onPage: 5 },
  ])('has $onPage of 5 photos on the page for the count $count', ({ count, onPage }) => {
    const rects = rectsOf(arrange(mixedPhotos(5), blocks({ count })));

    expect(rects.filter(({ x }) => x < 300)).toHaveLength(onPage);
  });

  it('gives valid frames if the gaps are larger than the page', () => {
    expectValidFrames(arrange(mixedPhotos(6), blocks({ gapMm: 500 })));
  });
});

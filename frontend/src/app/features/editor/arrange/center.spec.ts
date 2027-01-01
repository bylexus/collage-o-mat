import {
  expectOneFramePerPhoto,
  expectRect,
  expectSeparate,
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
import {
  CENTER_LAYOUTS,
  CenterSettings,
  defaultCollageSettings,
} from '../../../core/models/collage';
import { arrangeCenter, resolveCentrePhotoId } from './center';
import { gridMiddleCount } from './center-grid';
import { ArrangePhoto } from './types';

const PAGE = { widthMm: 300, heightMm: 200 };
const PAGE_RECT = { x: 0, y: 0, width: 300, height: 200 };

/** No margin, 10 mm gap, grid layout with one line per area. */
function center(overrides: Partial<CenterSettings> = {}): CenterSettings {
  return {
    ...defaultCollageSettings().center,
    layout: 'grid',
    gapMm: 10,
    marginMm: 0,
    ...overrides,
  };
}

function arrange(photos: ArrangePhoto[], settings: CenterSettings) {
  return arrangeCenter(photos, PAGE, settings, seededRandom(1));
}

/** Photos above, beside and below the centre photo (here 150 × 100 mm) and beside the page. */
function lanesOf(frames: ReturnType<typeof arrange>, centreId: number) {
  const lanes = { top: 0, left: 0, right: 0, bottom: 0, besidePage: 0 };
  for (const [id, { cxMm, cyMm }] of frames) {
    if (id === centreId) {
      continue;
    }
    if (cxMm > 300) {
      lanes.besidePage++;
    } else if (cyMm < 50) {
      lanes.top++;
    } else if (cyMm > 150) {
      lanes.bottom++;
    } else {
      lanes[cxMm < 150 ? 'left' : 'right']++;
    }
  }
  return lanes;
}

describe('resolveCentrePhotoId', () => {
  const photos = [7, 3, 5].map((id) => ({ id, widthPx: 3000, heightPx: 2000 }));

  it('is the set photo', () => {
    expect(resolveCentrePhotoId(photos, 5)).toBe(5);
  });

  it('is the smallest id if no photo is set or the photo is gone', () => {
    expect(resolveCentrePhotoId(photos, null)).toBe(3);
    expect(resolveCentrePhotoId(photos, 99)).toBe(3);
  });

  it('is null without photos', () => {
    expect(resolveCentrePhotoId([], 5)).toBeNull();
  });
});

describe('arrangeCenter', () => {
  it('gives no frames without photos', () => {
    expect(arrange([], center()).size).toBe(0);
  });

  it.each([
    { aspect: 1.5, width: 150, height: 100 },
    { aspect: 3, width: 150, height: 50 },
    { aspect: 0.5, width: 50, height: 100 },
  ])('fits a centre photo of aspect $aspect into the box', ({ aspect, width, height }) => {
    const frames = arrange(photosOfAspects(aspect), center({ sizePercent: 50 }));

    expectRect(rectOf(frameOf(frames, 1)), 150 - width / 2, 100 - height / 2, width, height);
    expect(frameOf(frames, 1).crop).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });

  it.each([
    { sizePercent: 1, width: 30 },
    { sizePercent: 500, width: 300 },
    { sizePercent: NaN, width: 150 },
  ])('limits the size $sizePercent % (width $width mm)', ({ sizePercent, width }) => {
    const frames = arrange(photosOfAspects(1.5), center({ sizePercent }));

    expect(frameOf(frames, 1).widthMm).toBeCloseTo(width, 6);
  });

  it('places the other photos top, left, right, bottom; the centre photo is on top of all', () => {
    const frames = arrange(
      photosOfAspects(1.5, 1, 1, 1, 1),
      center({ topCount: 1, middleCount: 2, bottomCount: 1 }),
    );

    // The centre frame is 150 × 100 mm; the lanes keep 10 mm to it.
    expectRect(rectOf(frameOf(frames, 2)), 0, 0, 300, 40);
    expectRect(rectOf(frameOf(frames, 3)), 0, 50, 65, 100);
    expectRect(rectOf(frameOf(frames, 4)), 235, 50, 65, 100);
    expectRect(rectOf(frameOf(frames, 5)), 0, 160, 300, 40);
    expect([2, 3, 4, 5, 1].map((id) => frameOf(frames, id).z)).toEqual([0, 1, 2, 3, 4]);
  });

  describe.each(CENTER_LAYOUTS)('layout %s', (layout) => {
    it.each([false, true])('fills the page around the centre photo (random: %s)', (randomOrder) => {
      const photos = photosOfAspects(1.5, 1, 0.7, 1.5, 2, 0.5, 1.3, 1, 1.5, 0.7, 1, 3, 1.5, 1.3);
      const settings = center({
        layout,
        randomOrder,
        topCount: 4,
        middleCount: 5,
        bottomCount: 4,
        gapMm: 4,
      });

      const frames = arrange(photos, settings);

      expectOneFramePerPhoto(frames, photos);
      expectTiled(rectsOf(frames), PAGE_RECT, 4);
      expectUndistorted(frames, photos);
      expect(frameOf(frames, 1)).toMatchObject({ cxMm: 150, cyMm: 100, z: 13 });
      // An odd count beside the centre photo: one more on the left.
      expect(lanesOf(frames, 1)).toEqual({ top: 4, left: 3, right: 2, bottom: 4, besidePage: 0 });
    });

    it('places surplus photos beside the page', () => {
      const photos = mixedPhotos(8);

      const frames = arrange(
        photos,
        center({ layout, topCount: 1, middleCount: 2, bottomCount: 1 }),
      );

      expectOneFramePerPhoto(frames, photos);
      expect(lanesOf(frames, 1)).toEqual({ top: 1, left: 1, right: 1, bottom: 1, besidePage: 3 });
      expect(rectOf(frameOf(frames, 6)).x).toBeCloseTo(310, 6);
    });

    it.each([2, 3, 4, 5])('has no overlap with only %d photos', (count) => {
      const photos = mixedPhotos(count);

      const frames = arrange(photos, center({ layout }));

      expectOneFramePerPhoto(frames, photos);
      expectSeparate(rectsOf(frames), PAGE_RECT, 10);
    });

    it('gives valid frames if the centre photo leaves no space', () => {
      const photos = photosOfAspects(1.5, 1, 1, 1);

      const frames = arrange(photos, center({ layout, sizePercent: 100 }));

      expectOneFramePerPhoto(frames, photos);
      expectValidFrames(frames);
      expect(lanesOf(frames, 1).besidePage).toBe(3);
    });
  });

  it('divides the photos by the area of the lanes', () => {
    // Top and bottom: 300 × 40 = 12000 mm², both sides: 2 × 65 × 100 = 13000 mm²; 37 photos.
    const photos = photosOfAspects(1.5, ...new Array<number>(37).fill(1));

    expect(lanesOf(arrange(photos, center()), 1)).toEqual({
      top: 12,
      left: 7,
      right: 6,
      bottom: 12,
      besidePage: 0,
    });
  });

  it('keeps a lane with the count 0 empty', () => {
    const lanes = lanesOf(arrange(photosOfAspects(1.5, 1, 1, 1, 1), center({ topCount: 0 })), 1);

    expect(lanes.top).toBe(0);
    expect(lanes.besidePage).toBe(0);
  });

  it('fills the lanes in order if there are fewer photos than the counts', () => {
    const frames = arrange(
      photosOfAspects(1.5, 1, 1, 1),
      center({ topCount: 2, middleCount: 4, bottomCount: 2 }),
    );

    expect(lanesOf(frames, 1)).toEqual({ top: 2, left: 1, right: 0, bottom: 0, besidePage: 0 });
  });
});

describe.each(['masonry', 'blocks'] as const)('layout %s', (layout) => {
  it('exchanges photos between the areas for less crop', () => {
    // Top and bottom: 300 × 40 mm (7.5), left and right: 65 × 100 mm (0.65).
    const frames = arrange(
      photosOfAspects(1.5, 0.65, 7.5, 7.5, 0.65),
      center({ layout, topCount: 1, middleCount: 2, bottomCount: 1 }),
    );

    for (const { crop } of frames.values()) {
      expect(crop.width * crop.height).toBeCloseTo(1, 6);
    }
    for (const id of [3, 4]) {
      expect(frameOf(frames, id).widthMm).toBeCloseTo(300, 6);
    }
    for (const id of [2, 5]) {
      expect(frameOf(frames, id).widthMm).toBeCloseTo(65, 6);
    }
  });

  it.each([false, true])('depends on the random source only if it is on: %s', (randomOrder) => {
    const results = [1, 2, 3].map((seed) => {
      const settings = center({ layout, randomOrder });
      return arrangeCenter(mixedPhotos(13), PAGE, settings, seededRandom(seed));
    });

    const same = results.slice(1).every((frames) => sameFrames(frames, results[0]));
    expect(same).toBe(!randomOrder);
  });
});

describe('layout grid', () => {
  it('divides an area evenly into the set lines', () => {
    const frames = arrange(
      photosOfAspects(1.5, 1, 1, 1),
      center({ topCount: 3, topLines: 2, gapMm: 10 }),
    );

    // Top area 300 × 40 mm: two rows of 15 mm, the first row has one photo more.
    expectRect(rectOf(frameOf(frames, 2)), 0, 0, 145, 15);
    expectRect(rectOf(frameOf(frames, 3)), 155, 0, 145, 15);
    expectRect(rectOf(frameOf(frames, 4)), 0, 25, 300, 15);
  });

  it('has no empty line if there are fewer photos than lines', () => {
    const frames = arrange(
      photosOfAspects(1.5, 1),
      center({ topCount: 1, topLines: 3, middleCount: 0, bottomCount: 0 }),
    );

    expectRect(rectOf(frameOf(frames, 2)), 0, 0, 300, 40);
  });

  it('uses the rows beside the centre photo instead of the middle count', () => {
    const photos = photosOfAspects(1.5, ...new Array<number>(20).fill(1));

    const frames = arrange(photos, center({ middleRows: 2, middleLines: 3, middleCount: 1 }));

    // 2 rows × 3 columns on each side.
    expect(lanesOf(frames, 1)).toMatchObject({ left: 6, right: 6 });
    const left = rectsOf(frames).filter(({ x, y }) => x < 65 && y >= 50 && y < 150);
    const different = (values: number[]) => new Set(values.map((value) => value.toFixed(6))).size;
    expect(left).toHaveLength(6);
    expect(different(left.map(({ x }) => x))).toBe(3);
    expect(different(left.map(({ y }) => y))).toBe(2);
  });
});

describe('gridMiddleCount', () => {
  it.each([
    { layout: 'grid', middleRows: 2, middleLines: 3, count: 12 },
    { layout: 'grid', middleRows: 0, middleLines: 0, count: 2 },
    { layout: 'grid', middleRows: null, middleLines: 3, count: null },
    { layout: 'blocks', middleRows: 2, middleLines: 3, count: null },
  ] as const)('$layout, $middleRows rows, $middleLines columns: $count', ({ count, ...rest }) => {
    expect(gridMiddleCount(rest)).toBe(count);
  });
});

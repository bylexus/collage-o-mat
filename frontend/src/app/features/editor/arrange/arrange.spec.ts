import {
  expectOneFramePerPhoto,
  expectUndistorted,
  expectValidFrames,
  frameOf,
  mixedPhotos,
} from '../../../../testing/arrangement';
import { deepFreeze, seededRandom } from '../../../../testing/helpers';
import {
  ArrangementMode,
  CollageSettings,
  defaultCollageSettings,
} from '../../../core/models/collage';
import { arrangePhotos } from './arrange';

const ALL_MODES = ['grid', 'center', 'heap', 'masonry', 'blocks'] as const;

/** Modes with a setting for the random order; `heap` is always random. */
const ORDERED_MODES = ['grid', 'center', 'masonry', 'blocks'] as const;

function settings(mode: ArrangementMode): CollageSettings {
  return { ...defaultCollageSettings(), mode };
}

function randomOrder(mode: (typeof ORDERED_MODES)[number]): CollageSettings {
  const base = settings(mode);
  return { ...base, [mode]: { ...base[mode], randomOrder: true } };
}

/** All photos in the order of z. */
function orderOf(frames: ReturnType<typeof arrangePhotos>): number[] {
  return [...frames].sort(([, a], [, b]) => a.z - b.z).map(([id]) => id);
}

/** Ids of the photos beside the page, ascending. */
function idsBesidePage(frames: ReturnType<typeof arrangePhotos>, pageWidthMm: number): number[] {
  return [...frames]
    .filter(([, { cxMm }]) => cxMm > pageWidthMm)
    .map(([id]) => id)
    .sort((a, b) => a - b);
}

describe('arrangePhotos', () => {
  describe.each(ALL_MODES)('mode %s', (mode) => {
    beforeEach(() => {
      vi.spyOn(Math, 'random').mockImplementation(seededRandom(1));
    });

    it.each([0, 1, 2, 13])('gives each of %d photos exactly one frame', (count) => {
      const photos = mixedPhotos(count);

      const frames = arrangePhotos(photos, settings(mode));

      expectOneFramePerPhoto(frames, photos);
      expectValidFrames(frames);
      expectUndistorted(frames, photos);
    });

    it('does not change the photos and the settings', () => {
      const photos = deepFreeze(mixedPhotos(6).reverse());

      expect(() => arrangePhotos(photos, deepFreeze(settings(mode)))).not.toThrow();
    });

    it('sets no border, shadow, adjustment, image rotation or mirror of its own', () => {
      for (const frame of arrangePhotos(mixedPhotos(3), settings(mode)).values()) {
        expect(frame.border ?? null).toBeNull();
        expect(frame.shadow ?? null).toBeNull();
        expect(frame.adjust ?? null).toBeNull();
        expect(frame.imageRotationDeg ?? 0).toBe(0);
        expect(frame.mirrored ?? false).toBe(false);
      }
    });

    it('gives valid frames for a margin larger than the page', () => {
      const base = settings(mode);
      const photos = mixedPhotos(6);

      const frames = arrangePhotos(photos, { ...base, [mode]: { ...base[mode], marginMm: 1000 } });

      expectOneFramePerPhoto(frames, photos);
      expectValidFrames(frames);
    });

    it('gives valid frames for images with an invalid size', () => {
      const photos = [
        { id: 1, widthPx: 0, heightPx: 0 },
        { id: 2, widthPx: NaN, heightPx: 100 },
        { id: 3, widthPx: 3000, heightPx: 2000 },
      ];

      const frames = arrangePhotos(photos, settings(mode));

      expectOneFramePerPhoto(frames, photos);
      expectValidFrames(frames);
    });
  });

  describe.each(ORDERED_MODES)('order in mode %s', (mode) => {
    it('gives the same result for the same photos, in each input order', () => {
      const photos = mixedPhotos(9);

      const frames = arrangePhotos(photos, settings(mode));

      expect(arrangePhotos(photos, settings(mode))).toEqual(frames);
      expect(arrangePhotos([...photos].reverse(), settings(mode))).toEqual(frames);
    });

    it('does not use the random source if the random order is off', () => {
      const random = vi.spyOn(Math, 'random');

      arrangePhotos(mixedPhotos(9), settings(mode));

      expect(random).not.toHaveBeenCalled();
    });

    it('gives different results with the random order', () => {
      vi.spyOn(Math, 'random').mockImplementation(seededRandom(3));
      const photos = mixedPhotos(9);

      const first = arrangePhotos(photos, randomOrder(mode));
      const second = arrangePhotos(photos, randomOrder(mode));

      expectOneFramePerPhoto(first, photos);
      expectOneFramePerPhoto(second, photos);
      expect(orderOf(second)).not.toEqual(orderOf(first));
    });
  });

  it('selects the photos on the page at random in the random order of the blocks mode', () => {
    vi.spyOn(Math, 'random').mockImplementation(seededRandom(3));
    const collage = randomOrder('blocks');
    const { page, blocks } = collage;

    const selections = Array.from({ length: 5 }, () => {
      const frames = arrangePhotos(mixedPhotos(9), { ...collage, blocks: { ...blocks, count: 3 } });
      return idsBesidePage(frames, page.widthMm).join();
    });

    expect(new Set(selections).size).toBeGreaterThan(1);
  });

  it('selects the photos around the centre photo at random in its random order', () => {
    vi.spyOn(Math, 'random').mockImplementation(seededRandom(3));
    const collage = randomOrder('center');
    const center = { ...collage.center, topCount: 1, middleCount: 1, bottomCount: 1 };

    const selections = Array.from({ length: 5 }, () => {
      const frames = arrangePhotos(mixedPhotos(9), { ...collage, center });
      return idsBesidePage(frames, collage.page.widthMm).join();
    });

    expect(new Set(selections).size).toBeGreaterThan(1);
  });

  it('places the photos of the grid in the order of their ids', () => {
    const [a, b, c] = mixedPhotos(3);

    const frames = arrangePhotos([c, a, b], settings('grid'));

    expect(orderOf(frames)).toEqual([1, 2, 3]);
  });

  it('uses the random order only of the active mode', () => {
    const photos = mixedPhotos(9);
    const other = { ...randomOrder('blocks'), mode: 'grid' as const };

    expect(arrangePhotos(photos, other)).toEqual(arrangePhotos(photos, settings('grid')));
  });

  it('keeps the centre photo in the middle with the random order', () => {
    vi.spyOn(Math, 'random').mockImplementation(seededRandom(3));
    const collage = randomOrder('center');
    const { page, center } = collage;

    const frames = arrangePhotos(mixedPhotos(9), {
      ...collage,
      center: { ...center, centerPhotoId: 4 },
    });

    expect(frameOf(frames, 4).cxMm).toBeCloseTo(page.widthMm / 2, 6);
    expect(frameOf(frames, 4).cyMm).toBeCloseTo(page.heightMm / 2, 6);
  });

  it('refuses an unknown mode', () => {
    expect(() => arrangePhotos([], settings('spiral' as ArrangementMode))).toThrow();
  });
});

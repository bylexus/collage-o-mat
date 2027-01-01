import { photoProps } from '../../../../testing/builders';
import { cropAspect, expectCovered } from '../../../../testing/crops';
import {
  defaultFrameRatio,
  detectFrameRatio,
  FRAME_RATIO_KINDS,
  FrameRatio,
  hasOrientation,
  matchesFrameRatio,
  withFrameRatio,
} from './frame-ratio';

/** An aspect of 1.23, that is no preset. */
const IMAGE = { widthPx: 1230, heightPx: 1000 };
const PORTRAIT_IMAGE = { widthPx: 1000, heightPx: 1230 };

function ratio(overrides: Partial<FrameRatio>): FrameRatio {
  return { ...defaultFrameRatio(), ...overrides };
}

/** Width / height of the frame with the ratio. */
function aspectWith(value: FrameRatio, image = IMAGE, props = photoProps()): number {
  const { widthMm, heightMm } = withFrameRatio(props, image, value);
  return widthMm / heightMm;
}

describe('withFrameRatio', () => {
  it.each([
    [{ kind: 'original' }, 1.23],
    [{ kind: '1:1' }, 1],
    [{ kind: '2:3' }, 3 / 2],
    [{ kind: '2:3', orientation: 'landscape' }, 3 / 2],
    [{ kind: '2:3', orientation: 'portrait' }, 2 / 3],
    [{ kind: '3:4' }, 4 / 3],
    [{ kind: '4:5', orientation: 'portrait' }, 4 / 5],
    [{ kind: '16:9' }, 16 / 9],
    [{ kind: '16:10' }, 16 / 10],
    [{ kind: 'custom', customWidth: 2.5, customHeight: 1 }, 2.5],
    [{ kind: 'custom', customWidth: 1, customHeight: 4 }, 0.25],
  ] as [Partial<FrameRatio>, number][])('%o gives a frame of %d', (value, aspect) => {
    expect(aspectWith(ratio(value))).toBeCloseTo(aspect, 9);
  });

  it('follows the photo as it looks in the frame', () => {
    const turned = photoProps({ imageRotationDeg: 90 });

    expect(aspectWith(ratio({ kind: '2:3' }), PORTRAIT_IMAGE)).toBeCloseTo(2 / 3, 9);
    expect(aspectWith(ratio({ kind: '2:3' }), IMAGE, turned)).toBeCloseTo(2 / 3, 9);
    expect(aspectWith(ratio({ kind: 'original' }), IMAGE, turned)).toBeCloseTo(1 / 1.23, 9);
  });

  it('keeps centre, rotation and area, and covers the new frame', () => {
    const props = photoProps({ rotationDeg: 25, imageRotationDeg: 10, z: 5 });

    const result = withFrameRatio(props, IMAGE, ratio({ kind: '16:9' }));

    expect(result).toMatchObject({ cxMm: 100, cyMm: 80, rotationDeg: 25, imageRotationDeg: 10 });
    expect(result.z).toBe(5);
    expect(result.widthMm * result.heightMm).toBeCloseTo(60 * 40, 9);
    expect(cropAspect(result.crop, IMAGE)).toBeCloseTo(16 / 9, 9);
    expectCovered(result.crop, IMAGE, { rotationDeg: 10, mirrored: false });
  });

  it('makes the area larger only for the smallest side of 1 mm', () => {
    const tiny = photoProps({ widthMm: 2, heightMm: 1 });

    const result = withFrameRatio(
      tiny,
      IMAGE,
      ratio({ kind: 'custom', customWidth: 1, customHeight: 10 }),
    );

    expect(result.widthMm).toBeCloseTo(1, 9);
    expect(result.heightMm).toBeCloseTo(10, 9);
  });

  it('gives the same object if the frame has the ratio already', () => {
    const props = photoProps({ widthMm: 60, heightMm: 40 });

    expect(withFrameRatio(props, IMAGE, ratio({ kind: '2:3' }))).toBe(props);
  });

  it.each([0, NaN, Infinity])('ignores the invalid custom number %d', (customWidth) => {
    const props = photoProps();

    expect(withFrameRatio(props, IMAGE, ratio({ kind: 'custom', customWidth }))).toBe(props);
  });
});

describe('matchesFrameRatio', () => {
  it('has a tolerance of 0.1 %', () => {
    const value = ratio({ kind: '2:3' });

    expect(matchesFrameRatio(photoProps({ widthMm: 60.05 }), IMAGE, value)).toBe(true);
    expect(matchesFrameRatio(photoProps({ widthMm: 60.07 }), IMAGE, value)).toBe(false);
  });
});

describe('detectFrameRatio', () => {
  it.each(FRAME_RATIO_KINDS.filter((kind) => kind !== 'custom'))('finds %s again', (kind) => {
    for (const image of [IMAGE, PORTRAIT_IMAGE]) {
      const props = withFrameRatio(photoProps({ widthMm: 70 }), image, ratio({ kind }));

      expect(detectFrameRatio(props, image)).toMatchObject({ kind, orientation: 'auto' });
    }
  });

  it.each(FRAME_RATIO_KINDS.filter(hasOrientation))(
    'finds the direction of %s if the photo has the other one',
    (kind) => {
      const value = ratio({ kind, orientation: 'portrait' });

      const props = withFrameRatio(photoProps(), IMAGE, value);

      expect(detectFrameRatio(props, IMAGE)).toMatchObject({ kind, orientation: 'portrait' });
    },
  );

  it('prefers the original ratio to the same preset', () => {
    const image = { widthPx: 3000, heightPx: 2000 };

    expect(detectFrameRatio(photoProps(), image)).toEqual({
      kind: 'original',
      orientation: 'auto',
      customWidth: 3,
      customHeight: 2,
    });
  });

  it('gives the numbers of the frame: of the preset, else with the shorter side 1', () => {
    const custom = (widthMm: number, heightMm: number) => {
      const found = detectFrameRatio(photoProps({ widthMm, heightMm }), IMAGE);
      return [found.kind, found.customWidth, found.customHeight];
    };

    expect(custom(40, 50)).toEqual(['4:5', 4, 5]);
    expect(custom(70, 30)).toEqual(['custom', 2.333, 1]);
    expect(custom(30, 70)).toEqual(['custom', 1, 2.333]);
    expect(custom(500, 1)).toEqual(['custom', 100, 1]);
  });
});

describe('hasOrientation', () => {
  it('is false for the kinds without a direction', () => {
    expect(FRAME_RATIO_KINDS.filter((kind) => !hasOrientation(kind))).toEqual([
      'original',
      '1:1',
      'custom',
    ]);
  });
});

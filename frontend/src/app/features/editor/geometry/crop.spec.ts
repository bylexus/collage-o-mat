import { cropAspect, cropCorners, expectCovered, expectCrop } from '../../../../testing/crops';
import { cosSin, coverCrop, cropInsideImage, imageAspect } from './crop';

const IMAGE = { widthPx: 3000, heightPx: 2000 };
const INVALID = [0, -1, NaN, Infinity];

describe('imageAspect', () => {
  it('is width / height', () => {
    expect(imageAspect(3000, 2000)).toBe(1.5);
  });

  it.each(INVALID)('is 1 for an invalid side: %d', (side) => {
    expect(imageAspect(side, 100)).toBe(1);
    expect(imageAspect(100, side)).toBe(1);
  });
});

describe('cosSin', () => {
  it.each([
    [0, 1, 0],
    [90, 0, 1],
    [180, -1, 0],
    [-90, 0, -1],
    [450, 0, 1],
  ])('is exact for %d°', (deg, cos, sin) => {
    expect(cosSin(deg)).toEqual({ cos, sin });
  });

  it('calculates other angles', () => {
    expect(cosSin(60).cos).toBeCloseTo(0.5, 12);
    expect(cosSin(-30).sin).toBeCloseTo(-0.5, 12);
  });
});

describe('coverCrop', () => {
  it('uses the full height or the full width, centred', () => {
    // A square frame shows 2000 of 3000 px.
    expectCrop(coverCrop(1.5, 1), 1 / 6, 0, 2 / 3, 1);
    // A frame of 3:1 shows 1000 of 2000 px.
    expectCrop(coverCrop(1.5, 3), 0, 0.25, 1, 0.5);
    expectCrop(coverCrop(1.5, 1.5), 0, 0, 1, 1);
  });

  it('uses the given centre, moved as far as necessary to stay inside', () => {
    expectCrop(coverCrop(1.5, 1, { x: 0.4, y: 0.9 }), 0.4 - 1 / 3, 0, 2 / 3, 1);
    expectCrop(coverCrop(1.5, 1, { x: 0.9, y: 0.5 }), 1 / 3, 0, 2 / 3, 1);
    expectCrop(coverCrop(1.5, 1, { x: NaN, y: NaN }), 1 / 6, 0, 2 / 3, 1);
  });

  it.each(INVALID)('gives the full crop for the invalid aspect %d', (aspect) => {
    const full = { x: 0, y: 0, width: 1, height: 1 };
    expect(coverCrop(aspect, 1)).toEqual(full);
    expect(coverCrop(1, aspect)).toEqual(full);
    expect(coverCrop(1, aspect, undefined, 30)).toEqual(full);
  });

  it('shows the whole image in a frame of 2:3 if the image of 3:2 has a quarter turn', () => {
    // The frame is 2000 px wide and 3000 px high: 2/3 and 3/2 of the image sides.
    expectCrop(coverCrop(1.5, 2 / 3, undefined, 90), 1 / 6, -0.25, 2 / 3, 1.5);
  });

  it('shows a square of 1/√2 of the side of a square image with 45°', () => {
    const side = Math.SQRT1_2;

    expectCrop(coverCrop(1, 1, undefined, 45), (1 - side) / 2, (1 - side) / 2, side, side);
  });

  it.each([-170, -90, -12, 5, 30, 90, 135, 180])(
    'is the largest crop without empty corners at %d°',
    (rotationDeg) => {
      for (const frameAspect of [0.4, 1, 1.5, 4]) {
        const crop = coverCrop(1.5, frameAspect, undefined, rotationDeg);

        expect(cropAspect(crop, IMAGE)).toBeCloseTo(frameAspect, 9);
        expectCovered(crop, IMAGE, { rotationDeg, mirrored: false });
        // A larger crop does not fit: on one axis, the corners touch both sides of the image.
        const corners = cropCorners(crop, IMAGE, { rotationDeg, mirrored: false });
        const extent = (values: number[]) => Math.max(...values) - Math.min(...values);
        const extents = [extent(corners.map(({ x }) => x)), extent(corners.map(({ y }) => y))];
        expect(Math.max(...extents)).toBeCloseTo(1, 9);
      }
    },
  );

  it('keeps a rotated crop inside for a centre in the corner', () => {
    const crop = coverCrop(1.5, 0.5, { x: 1, y: 0 }, 20);

    expectCovered(crop, IMAGE, { rotationDeg: 20, mirrored: false });
    expect(crop.x).toBeGreaterThan(coverCrop(1.5, 0.5, undefined, 20).x);
  });
});

describe('cropInsideImage', () => {
  it('does not move a crop that is inside', () => {
    expectCrop(cropInsideImage({ x: 0.3, y: 0.6 }, 0.2, 0.4, 1.5, 0), 0.2, 0.4, 0.2, 0.4);
  });

  it('moves a crop only as far as necessary', () => {
    expectCrop(cropInsideImage({ x: 0.05, y: 0.6 }, 0.2, 0.4, 1.5, 0), 0, 0.4, 0.2, 0.4);
    expectCrop(cropInsideImage({ x: 0.3, y: 1.5 }, 0.2, 0.4, 1.5, 0), 0.2, 0.6, 0.2, 0.4);
  });

  it('moves a rotated crop until its outermost corner is at the image edge', () => {
    const orientation = { rotationDeg: 30, mirrored: false };
    const corners = (x: number, y: number) =>
      cropCorners(cropInsideImage({ x, y }, 0.2, 0.4, 1.5, 30), IMAGE, orientation);

    expect(Math.max(...corners(5, 0.5).map(({ x }) => x))).toBeCloseTo(1, 9);
    expect(Math.min(...corners(-5, 0.5).map(({ x }) => x))).toBeCloseTo(0, 9);
    expect(Math.max(...corners(0.5, 5).map(({ y }) => y))).toBeCloseTo(1, 9);
    expect(Math.min(...corners(0.5, -5).map(({ y }) => y))).toBeCloseTo(0, 9);
  });

  it('centres an axis on which the crop is too large', () => {
    expectCrop(cropInsideImage({ x: 0.9, y: 0.5 }, 1.2, 0.5, 1.5, 0), -0.1, 0.25, 1.2, 0.5);
  });
});

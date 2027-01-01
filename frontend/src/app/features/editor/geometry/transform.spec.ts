import { photoProps } from '../../../../testing/builders';
import {
  cropAspect,
  expectCovered,
  expectCrop,
  expectPoint,
  imagePointAt,
} from '../../../../testing/crops';
import { ImageOrientation, NormalizedRect } from '../../../core/models/photo';
import {
  applyFrameBox,
  cropZoom,
  frameSide,
  normalizeRotationDeg,
  panCrop,
  reorientCrop,
  zoomCrop,
} from './transform';

const IMAGE = { widthPx: 3000, heightPx: 2000 };
const UPRIGHT: ImageOrientation = { rotationDeg: 0, mirrored: false };
const CENTRE = { x: 0.5, y: 0.5 };
const INVALID = [NaN, Infinity, -Infinity];

const ORIENTATIONS: ImageOrientation[] = [0, 90, 180, -90, 30, -120].flatMap((rotationDeg) =>
  [false, true].map((mirrored) => ({ rotationDeg, mirrored })),
);

/** A small crop in the middle of the image, for a frame of 2:1 (600 × 300 px). */
const SMALL: NormalizedRect = { x: 0.4, y: 0.425, width: 0.2, height: 0.15 };

describe('normalizeRotationDeg', () => {
  it.each([
    [0, 0],
    [180, 180],
    [-180, 180],
    [181, -179],
    [-181, 179],
    [360, 0],
    [-360, 0],
    [725, 5],
    [NaN, 0],
    [Infinity, 0],
  ])('%d° is %d°', (deg, normalized) => {
    expect(normalizeRotationDeg(deg)).toBe(normalized);
  });
});

describe('frameSide', () => {
  it.each([
    [25, 25],
    [1, 1],
    [0.5, 1],
    [-5, 1],
    [NaN, 1],
    [Infinity, 1],
  ])('%d mm gives %d mm', (side, safe) => {
    expect(frameSide(side)).toBe(safe);
  });
});

describe('applyFrameBox', () => {
  const border = { type: 'none' } as never;
  const crop = { x: 0.3, y: 0.2, width: 0.5, height: 0.5 };
  const props = photoProps({ crop, border, z: 7 });
  const box = { cxMm: 10, cyMm: 20, widthMm: 90, heightMm: 60, rotationDeg: 30 };

  it('keeps the crop, z and border for a move, rotation and resize with the same aspect', () => {
    expect(applyFrameBox(props, box, IMAGE, true)).toEqual({ ...props, ...box });
  });

  it('makes a new cover crop around the crop centre for another aspect', () => {
    const result = applyFrameBox(props, { ...box, widthMm: 60 }, IMAGE, false);

    // A square shows 2/3 of the image width; the centre 0.55 stays.
    expectCrop(result.crop, 0.55 - 1 / 3, 0, 2 / 3, 1);
    expect(result).toMatchObject({ widthMm: 60, heightMm: 60, z: 7, border });
  });

  it('keeps the frame filled if the image is rotated in the frame', () => {
    const rotated = photoProps({ imageRotationDeg: 20, mirrored: true });

    const result = applyFrameBox(rotated, { ...box, widthMm: 200 }, IMAGE, false);

    expectCovered(result.crop, IMAGE, { rotationDeg: 20, mirrored: true });
    expect(cropAspect(result.crop, IMAGE)).toBeCloseTo(200 / 60, 9);
  });

  it('enlarges a side to 1 mm and then makes a new crop, so the image has no distortion', () => {
    const result = applyFrameBox(props, { ...box, widthMm: 5, heightMm: 0.1 }, IMAGE, true);

    expect(result).toMatchObject({ widthMm: 5, heightMm: 1 });
    expect(cropAspect(result.crop, IMAGE)).toBeCloseTo(5, 9);
  });

  it('normalizes the rotation', () => {
    expect(applyFrameBox(props, { ...box, rotationDeg: 270 }, IMAGE, true).rotationDeg).toBe(-90);
  });

  it.each(INVALID)('keeps the old value for %d', (value) => {
    const invalid = {
      cxMm: value,
      cyMm: value,
      widthMm: value,
      heightMm: value,
      rotationDeg: value,
    };

    expect(applyFrameBox(props, invalid, IMAGE, true)).toEqual(props);
  });
});

describe('panCrop', () => {
  it('moves the image with the pointer', () => {
    const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };

    // 6 of 60 mm to the right: the crop goes 10 % of its width to the left.
    expectCrop(panCrop(crop, 6, -4, 60, 40, IMAGE, UPRIGHT), 0.2, 0.3, 0.5, 0.5);
  });

  it('stops at the image edge', () => {
    const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };

    expectCrop(panCrop(crop, 600, -400, 60, 40, IMAGE, UPRIGHT), 0, 0.5, 0.5, 0.5);
  });

  it.each(ORIENTATIONS)('follows the pointer at $rotationDeg°, mirrored $mirrored', (to) => {
    const moved = panCrop(SMALL, 30, 10, 200, 100, IMAGE, to);

    // The image point that was in the frame centre is now 30 / 10 mm away from it.
    expectPoint(
      imagePointAt(moved, { x: 0.5 + 30 / 200, y: 0.5 + 10 / 100 }, IMAGE, to),
      imagePointAt(SMALL, CENTRE, IMAGE, to),
    );
    expect(moved.width).toBe(SMALL.width);
    expect(moved.height).toBe(SMALL.height);
  });

  it.each(ORIENTATIONS)('has no empty corner at $rotationDeg°, mirrored $mirrored', (to) => {
    for (const [dx, dy] of [
      [9999, 9999],
      [-9999, 9999],
      [0, -9999],
    ]) {
      expectCovered(panCrop(SMALL, dx, dy, 200, 100, IMAGE, to), IMAGE, to);
    }
  });

  it('ignores invalid values', () => {
    expectCrop(panCrop(SMALL, NaN, Infinity, 60, 40, IMAGE, UPRIGHT), 0.4, 0.425, 0.2, 0.15);
    expect(panCrop(SMALL, 5, 5, 0, 40, IMAGE, UPRIGHT)).toBe(SMALL);
    expect(panCrop(SMALL, 5, 5, 60, NaN, IMAGE, UPRIGHT)).toBe(SMALL);
    const empty = { ...SMALL, width: 0 };
    expect(panCrop(empty, 5, 5, 60, 40, IMAGE, UPRIGHT)).toBe(empty);
  });
});

describe('zoomCrop', () => {
  const full = { x: 0, y: 0, width: 1, height: 1 };

  it('zooms into the centre', () => {
    expectCrop(zoomCrop(full, 2, CENTRE, IMAGE, UPRIGHT), 0.25, 0.25, 0.5, 0.5);
  });

  it.each(ORIENTATIONS)(
    'keeps the image point under the pointer at $rotationDeg°, mirrored $mirrored',
    (orientation) => {
      const anchor = { x: 0.8, y: 0.3 };

      for (const factor of [1.5, 0.8]) {
        const zoomed = zoomCrop(SMALL, factor, anchor, IMAGE, orientation);

        expect(zoomed.width).toBeCloseTo(SMALL.width / factor, 9);
        expect(cropAspect(zoomed, IMAGE)).toBeCloseTo(2, 9);
        expectPoint(
          imagePointAt(zoomed, anchor, IMAGE, orientation),
          imagePointAt(SMALL, anchor, IMAGE, orientation),
        );
      }
    },
  );

  it.each(ORIENTATIONS)(
    'is limited to 1× to 20× at $rotationDeg°, mirrored $mirrored',
    (orientation) => {
      const smallest = zoomCrop(SMALL, 1e6, CENTRE, IMAGE, orientation);
      const largest = zoomCrop(SMALL, 1e-6, { x: 0, y: 1 }, IMAGE, orientation);

      expect(cropZoom(smallest, IMAGE, orientation)).toBeCloseTo(20, 6);
      expect(cropZoom(largest, IMAGE, orientation)).toBeCloseTo(1, 6);
      expect(largest.width / smallest.width).toBeCloseTo(20, 6);
      expect(cropAspect(largest, IMAGE)).toBeCloseTo(2, 9);
      expectCovered(largest, IMAGE, orientation);
    },
  );

  it('stays inside the image near the edge', () => {
    const corner = { x: 0, y: 0, width: 0.5, height: 0.5 };

    expectCrop(zoomCrop(corner, 0.8, { x: 1, y: 1 }, IMAGE, UPRIGHT), 0, 0, 0.625, 0.625);
  });

  it.each([0, -1, ...INVALID])('does nothing for the factor %d', (factor) => {
    expect(zoomCrop(SMALL, factor, CENTRE, IMAGE, UPRIGHT)).toBe(SMALL);
  });

  it('limits the anchor to the frame; an invalid anchor is the centre', () => {
    const zoom = (x: number) => zoomCrop(SMALL, 2, { x, y: 0.5 }, IMAGE, UPRIGHT);

    expect(zoom(7)).toEqual(zoom(1));
    expect(zoom(NaN)).toEqual(zoom(0.5));
  });
});

describe('cropZoom', () => {
  it('is 1 for the largest crop and 2 for half of its side', () => {
    expect(cropZoom({ x: 1 / 6, y: 0, width: 2 / 3, height: 1 }, IMAGE, UPRIGHT)).toBeCloseTo(1);
    expect(cropZoom({ x: 0, y: 0, width: 1 / 3, height: 0.5 }, IMAGE, UPRIGHT)).toBeCloseTo(2);
  });
});

describe('reorientCrop', () => {
  it.each(ORIENTATIONS)('keeps point, aspect and zoom: $rotationDeg°, mirrored $mirrored', (to) => {
    const crop = reorientCrop(SMALL, IMAGE, UPRIGHT, to);

    expectPoint(imagePointAt(crop, CENTRE, IMAGE, to), CENTRE);
    expect(cropAspect(crop, IMAGE)).toBeCloseTo(2, 9);
    expect(cropZoom(crop, IMAGE, to)).toBeCloseTo(cropZoom(SMALL, IMAGE, UPRIGHT), 9);
    const { x, y, width, height } = SMALL;
    expectCrop(reorientCrop(crop, IMAGE, to, UPRIGHT), x, y, width, height);
  });

  it('moves the crop if the turned frame is not inside the image', () => {
    const edge = { x: 0, y: 0, width: 1, height: 0.1 };

    expectCovered(reorientCrop(edge, IMAGE, UPRIGHT, { rotationDeg: 45, mirrored: false }), IMAGE, {
      rotationDeg: 45,
      mirrored: false,
    });
  });

  it('does not change an invalid crop', () => {
    const invalid = { x: 0, y: 0, width: NaN, height: 1 };

    expect(reorientCrop(invalid, IMAGE, UPRIGHT, { rotationDeg: 45, mirrored: true })).toBe(
      invalid,
    );
  });
});

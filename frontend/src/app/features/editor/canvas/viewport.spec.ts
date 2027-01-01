import { expectRect } from '../../../../testing/arrangement';
import { expectPoint } from '../../../../testing/crops';
import {
  areaBounds,
  boxContains,
  fitRect,
  frameBounds,
  keepCentre,
  panBy,
  rectsOverlap,
  unionRects,
  viewChange,
  ViewTransform,
  wheelZoomFactor,
  zoomBy,
  zoomOfScale,
} from './viewport';

const BOX = { cxMm: 100, cyMm: 50, widthMm: 40, heightMm: 20, rotationDeg: 0 };
/** Screen px per mm at 100 %. */
const REAL_SIZE = 96 / 25.4;

const toScreen = ({ scale, x, y }: ViewTransform, world: { x: number; y: number }) => ({
  x: world.x * scale + x,
  y: world.y * scale + y,
});
const toWorld = ({ scale, x, y }: ViewTransform, screen: { x: number; y: number }) => ({
  x: (screen.x - x) / scale,
  y: (screen.y - y) / scale,
});

describe('frameBounds', () => {
  it('is the bounding box of the rotated box', () => {
    expectRect(frameBounds(BOX), 80, 40, 40, 20);
    expectRect(frameBounds({ ...BOX, rotationDeg: 90 }), 90, 30, 20, 40);
    const side = 60 * Math.SQRT1_2;
    for (const rotationDeg of [45, -45, 135]) {
      const bounds = frameBounds({ ...BOX, rotationDeg });
      expectRect(bounds, 100 - side / 2, 50 - side / 2, side, side);
    }
  });
});

describe('areaBounds', () => {
  const topLeft = { x: 0, y: 0, width: 10, height: 5 };

  it('turns the area with the box', () => {
    expectRect(areaBounds(BOX, topLeft), 80, 40, 10, 5);
    // A quarter turn clockwise: the top-left corner goes to the top right.
    expectRect(areaBounds({ ...BOX, rotationDeg: 90 }, topLeft), 105, 30, 5, 10);
    expectRect(areaBounds({ ...BOX, rotationDeg: 180 }, topLeft), 110, 55, 10, 5);
  });
});

describe('boxContains', () => {
  it('includes the edges', () => {
    expect(boxContains(BOX, { x: 120, y: 60 })).toBe(true);
    expect(boxContains(BOX, { x: 120.1, y: 50 })).toBe(false);
    expect(boxContains(BOX, { x: 100, y: 60.1 })).toBe(false);
  });

  it('uses the rotation', () => {
    const rotated = { ...BOX, rotationDeg: 30 };
    // 19 mm from the centre along the axis of the width, clockwise by 30°.
    const along = { x: 100 + 19 * Math.cos(Math.PI / 6), y: 50 + 9.5 };
    const mirrored = { x: along.x, y: 50 - 9.5 };

    expect(boxContains(rotated, along)).toBe(true);
    expect(boxContains(rotated, mirrored)).toBe(false);
  });
});

describe('rectsOverlap', () => {
  const rect = { x: 0, y: 0, width: 10, height: 10 };

  it.each([
    [5, 5, true],
    [-9, -9, true],
    [10, 0, false],
    [0, 10, false],
    [-10, 0, false],
    [5, 30, false],
  ])('with a rectangle at %d / %d: %s', (x, y, expected) => {
    const other = { x, y, width: 10, height: 10 };

    expect(rectsOverlap(rect, other)).toBe(expected);
    expect(rectsOverlap(other, rect)).toBe(expected);
  });
});

describe('unionRects', () => {
  it('contains all rectangles', () => {
    const first = { x: 0, y: 0, width: 10, height: 10 };

    expect(unionRects(first)).toEqual(first);
    expect(
      unionRects(first, { x: -5, y: 3, width: 2, height: 2 }, { x: 4, y: 8, width: 20, height: 9 }),
    ).toEqual({ x: -5, y: 0, width: 29, height: 17 });
  });
});

describe('fitRect', () => {
  const view = { width: 1000, height: 800 };

  it('shows the rectangle centred and as large as possible with the margin', () => {
    const rect = { x: 10, y: 20, width: 100, height: 50 };

    const fit = fitRect(rect, view, 50);

    // (1000 - 2 × 50) / 100 = 9 px per mm.
    expect(fit.scale).toBeCloseTo(9, 9);
    expectPoint(toScreen(fit, { x: 10, y: 20 }), { x: 50, y: 175 });
    expectPoint(toScreen(fit, { x: 110, y: 70 }), { x: 950, y: 625 });
  });

  it.each([
    [0.1, 8],
    [1e6, 0.1],
  ])('limits the zoom for a side of %d mm to %d, still centred', (side, zoom) => {
    const fit = fitRect({ x: 30, y: 40, width: side, height: side }, view, 50);

    expect(zoomOfScale(fit.scale)).toBeCloseTo(zoom, 9);
    expect(toScreen(fit, { x: 30 + side / 2, y: 40 + side / 2 }).x).toBeCloseTo(500, 3);
    expect(toScreen(fit, { x: 30 + side / 2, y: 40 + side / 2 }).y).toBeCloseTo(400, 3);
  });

  it.each([0, 100])('gives finite values for a view of %d px with a margin of 50 px', (side) => {
    const size = { width: side, height: side };
    const fit = fitRect({ x: 0, y: 0, width: 100, height: 50 }, size, 50);

    expect(Object.values(fit).every(Number.isFinite)).toBe(true);
    expect(fit.scale).toBeGreaterThan(0);
  });
});

describe('zoomOfScale', () => {
  it('is 1 for the real size', () => {
    expect(zoomOfScale(REAL_SIZE)).toBeCloseTo(1, 12);
  });
});

describe('zoomBy', () => {
  const view = { scale: 2, x: 30, y: 40 };
  const anchor = { x: 300, y: 200 };

  it.each([1.5, 0.7, 1000, 0.0001])('keeps the point under the anchor, factor %d', (factor) => {
    expectPoint(toWorld(zoomBy(view, factor, anchor), anchor), toWorld(view, anchor));
  });

  it('changes the scale within 10 % to 800 %', () => {
    expect(zoomBy(view, 1.5, anchor).scale).toBeCloseTo(3, 9);
    expect(zoomBy(view, 1000, anchor).scale).toBeCloseTo(8 * REAL_SIZE, 9);
    expect(zoomBy(view, 0.0001, anchor).scale).toBeCloseTo(0.1 * REAL_SIZE, 9);
  });
});

describe('panBy and keepCentre', () => {
  const view = { scale: 2, x: 30, y: 40 };

  it('moves the view', () => {
    expect(panBy(view, 5, -7)).toEqual({ scale: 2, x: 35, y: 33 });
  });

  it('keeps the world point in the centre after a resize', () => {
    const resized = keepCentre(view, { width: 800, height: 600 }, { width: 500, height: 700 });

    expectPoint(toWorld(resized, { x: 250, y: 350 }), toWorld(view, { x: 400, y: 300 }));
    expect(resized.scale).toBe(2);
  });
});

describe('viewChange', () => {
  it('moves a drawn picture to its place in the new view', () => {
    const from = { scale: 2, x: 30, y: 40 };
    const to = { scale: 3, x: -10, y: 5 };
    const world = { x: 12, y: 34 };

    expectPoint(toScreen(viewChange(from, to), toScreen(from, world)), toScreen(to, world));
  });
});

describe('wheelZoomFactor', () => {
  it('zooms in for a negative delta; the same way back gives the old zoom', () => {
    expect(wheelZoomFactor(0)).toBe(1);
    expect(wheelZoomFactor(-10)).toBeGreaterThan(1);
    expect(wheelZoomFactor(-10) * wheelZoomFactor(10)).toBeCloseTo(1, 12);
  });

  it('is limited for the large steps of a mouse wheel', () => {
    expect(wheelZoomFactor(-100)).toBe(wheelZoomFactor(-25));
    expect(wheelZoomFactor(1000)).toBe(wheelZoomFactor(25));
    expect(wheelZoomFactor(-24)).toBeLessThan(wheelZoomFactor(-25));
  });
});

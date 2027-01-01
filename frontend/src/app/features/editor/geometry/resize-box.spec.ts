import { expectPoint } from '../../../../testing/crops';
import { defaultCollageSettings } from '../../../core/models/collage';
import { joinSnapLines, rectSnapLines } from './object-edges';
import { Rect } from './rect';
import {
  FrameArea,
  isEdgeAnchor,
  isResizeAnchor,
  minSizeBox,
  ratioResizeBox,
  restoreSideBox,
  snapResizeBox,
} from './resize-box';
import { snapTargetsOf, withObjects } from './snap-grid';

/** Handles with the part of the box (0..1) that must stay. */
const FIXED_POINTS: [string, number, number][] = [
  ['top-left', 1, 1],
  ['top-center', 0.5, 1],
  ['top-right', 0, 1],
  ['middle-left', 1, 0.5],
  ['middle-right', 0, 0.5],
  ['bottom-left', 1, 0],
  ['bottom-center', 0.5, 0],
  ['bottom-right', 0, 0],
];
const CORNERS = FIXED_POINTS.filter(([, x, y]) => x !== 0.5 && y !== 0.5);
const EDGES = FIXED_POINTS.filter(([, x, y]) => x === 0.5 || y === 0.5);

/** A box with a rotation of 30°. */
const BOX = { x: 100, y: 50, width: 80, height: 60, rotation: Math.PI / 6 };
type Box = typeof BOX;

/** The screen position of a point of the box (parts of the sides). */
function pointOf({ x, y, width, height, rotation }: Box, partX: number, partY: number) {
  const along = partX * width;
  const across = partY * height;
  return {
    x: x + along * Math.cos(rotation) - across * Math.sin(rotation),
    y: y + along * Math.sin(rotation) + across * Math.cos(rotation),
  };
}

describe('anchors', () => {
  it('knows the 8 resize handles, and the 4 of them on an edge', () => {
    const names = FIXED_POINTS.map(([name]) => name);

    expect(names.every(isResizeAnchor)).toBe(true);
    expect(names.filter(isEdgeAnchor)).toEqual(EDGES.map(([name]) => name));
    expect(isResizeAnchor('rotater')).toBe(false);
  });
});

describe('ratioResizeBox', () => {
  it.each(FIXED_POINTS)('has the ratio and keeps the opposite point: %s', (anchor, x, y) => {
    const box = ratioResizeBox(BOX, anchor, 2, false, 1);

    expect(box.width / box.height).toBeCloseTo(2, 9);
    expect(box.rotation).toBe(BOX.rotation);
    expectPoint(pointOf(box, x, y), pointOf(BOX, x, y));
  });

  it.each(FIXED_POINTS)('keeps the centre with "centred": %s', (anchor) => {
    const box = ratioResizeBox(BOX, anchor, 2, true, 1);

    expect(box.width / box.height).toBeCloseTo(2, 9);
    expectPoint(pointOf(box, 0.5, 0.5), pointOf(BOX, 0.5, 0.5));
  });

  it.each(CORNERS)('keeps the length of the diagonal: %s', (anchor) => {
    const { width, height } = ratioResizeBox(BOX, anchor, 2, false, 1);

    expect(Math.hypot(width, height)).toBeCloseTo(100, 9);
  });

  it('keeps the side that an edge handle drags', () => {
    expect(ratioResizeBox(BOX, 'middle-left', 2, false, 1)).toMatchObject({
      width: 80,
      height: 40,
    });
    expect(ratioResizeBox(BOX, 'top-center', 2, false, 1)).toMatchObject({
      width: 120,
      height: 60,
    });
  });

  it.each(['bottom-right', 'middle-right', 'bottom-center'])(
    'has no side below the smallest one: %s',
    (anchor) => {
      const tiny = { ...BOX, width: 4, height: 1 };

      const { width, height } = ratioResizeBox(tiny, anchor, 4, false, 10);

      expect(height).toBeGreaterThanOrEqual(10);
      expect(height).toBeCloseTo(10, 6);
      expect(width).toBeCloseTo(40, 6);
    },
  );

  it('keeps the signs of a box that is dragged past its other side', () => {
    const box = ratioResizeBox({ ...BOX, width: -80 }, 'middle-right', 2, false, 1);

    expect(box).toMatchObject({ width: -80, height: 40 });
  });

  it('does not change a box without a size or for an invalid ratio', () => {
    const empty = { ...BOX, width: 0 };

    expect(ratioResizeBox(empty, 'top-left', 2, false, 1)).toBe(empty);
    for (const ratio of [0, -1, NaN, Infinity]) {
      expect(ratioResizeBox(BOX, 'top-left', ratio, false, 1)).toBe(BOX);
    }
  });
});

describe('minSizeBox', () => {
  const tiny = { ...BOX, width: 3, height: 2 };

  it.each(FIXED_POINTS)(
    'enlarges only dragged sides, the opposite point stays: %s',
    (anchor, x, y) => {
      const box = minSizeBox(tiny, anchor, false, 10);

      expect(box.width).toBeCloseTo(x === 0.5 ? 3 : 10, 6);
      expect(box.height).toBeCloseTo(y === 0.5 ? 2 : 10, 6);
      expectPoint(pointOf(box, x, y), pointOf(tiny, x, y));
    },
  );

  it('keeps the centre with "centred"', () => {
    const box = minSizeBox(tiny, 'bottom-right', true, 10);

    expectPoint(pointOf(box, 0.5, 0.5), pointOf(tiny, 0.5, 0.5));
  });

  it('keeps the sign of a side', () => {
    expect(minSizeBox({ ...BOX, width: -3 }, 'middle-left', false, 10).width).toBeCloseTo(-10, 6);
  });

  it('does not change a box that is large enough', () => {
    expect(minSizeBox(BOX, 'bottom-right', false, 10)).toBe(BOX);
  });
});

describe('restoreSideBox', () => {
  it.each(EDGES)('sets only the side that is not dragged: %s', (anchor, x, y) => {
    const box = restoreSideBox(BOX, anchor, 33, 44);

    expect(box).toMatchObject(x === 0.5 ? { width: 33, height: 60 } : { width: 80, height: 44 });
    // Symmetric about the axis of the box.
    expectPoint(pointOf(box, x, y), pointOf(BOX, x, y));
  });

  it.each(CORNERS)('does nothing for a corner: %s', (anchor) => {
    expect(restoreSideBox(BOX, anchor, 33, 44)).toBe(BOX);
  });
});

describe('snapResizeBox', () => {
  /** 2 px per mm, the page origin at 100 / 50 px. */
  const VIEW = { scale: 2, x: 100, y: 50 };
  const TOLERANCE = 2;

  /** Grid lines at 10, 30, 50, ... mm. */
  function gridTargets(objects: Rect[] = []) {
    const base = defaultCollageSettings();
    const settings = { ...base, snapGrid: { ...base.snapGrid, enabled: true, sizeMm: 20 } };
    return withObjects(snapTargetsOf(settings), joinSnapLines(objects.map(rectSnapLines)));
  }

  /** A box in px; position (top-left corner) and size in page mm. */
  const boxOf = (x: number, y: number, width: number, height: number, turns = 0): Box => ({
    x: VIEW.x + x * VIEW.scale,
    y: VIEW.y + y * VIEW.scale,
    width: width * VIEW.scale,
    height: height * VIEW.scale,
    rotation: (turns * Math.PI) / 2,
  });

  function expectBox(actual: Box, expected: Box): void {
    // The solution for a border that depends on the size has a precision of 1e-9 mm.
    expect(actual.x).toBeCloseTo(expected.x, 6);
    expect(actual.y).toBeCloseTo(expected.y, 6);
    expect(actual.width).toBeCloseTo(expected.width, 6);
    expect(actual.height).toBeCloseTo(expected.height, 6);
    expect(actual.rotation).toBe(expected.rotation);
  }

  it('snaps the dragged edge', () => {
    const snap = (anchor: string) =>
      snapResizeBox(boxOf(31, 31, 41, 23), anchor, null, gridTargets(), TOLERANCE, VIEW);

    expectBox(snap('middle-right'), boxOf(31, 31, 39, 23));
    expectBox(snap('middle-left'), boxOf(30, 31, 42, 23));
    expectBox(snap('top-center'), boxOf(31, 30, 41, 24));
    expectBox(snap('top-left'), boxOf(30, 30, 42, 24));
  });

  it('snaps the edge that the handle moves on the page, for a quarter turn', () => {
    // The corner is at 51 / 31 mm; the width goes down, the height to the left.
    const box = boxOf(51, 31, 41, 23, 1);

    const snap = (anchor: string) =>
      snapResizeBox(box, anchor, null, gridTargets(), TOLERANCE, VIEW);

    // The right handle moves the bottom edge: 72 → 70.
    expectBox(snap('middle-right'), boxOf(51, 31, 39, 23, 1));
    // The top handle moves the right edge: 51 → 50.
    expectBox(snap('top-center'), boxOf(50, 31, 41, 22, 1));
  });

  it('snaps nothing for a rotation that is no multiple of 90°', () => {
    const box = { ...boxOf(31, 31, 41, 23), rotation: 0.5 };

    expect(snapResizeBox(box, 'middle-right', null, gridTargets(), TOLERANCE, VIEW)).toBe(box);
  });

  it('snaps nothing for a side of 0 or less', () => {
    const box = boxOf(31, 31, -41, 23);

    expect(snapResizeBox(box, 'middle-right', null, gridTargets(), TOLERANCE, VIEW)).toBe(box);
  });

  it('keeps the ratio of a corner box', () => {
    const box = boxOf(30, 30, 42, 21);

    expectBox(
      snapResizeBox(box, 'bottom-right', 2, gridTargets(), TOLERANCE, VIEW),
      boxOf(30, 30, 40, 20),
    );
  });

  it('uses the length of an edge with the ratio to find objects beside it', () => {
    // The box is 41.5 × 10 mm, with the ratio 1 it is 41.5 mm high: from 14.25 to 55.75 mm.
    const box = boxOf(35, 30, 41.5, 10);
    const targets = gridTargets([{ x: 77.5, y: 45, width: 50, height: 9 }]);

    const width = (ratio: number | null) =>
      snapResizeBox(box, 'middle-right', ratio, targets, TOLERANCE, VIEW).width / VIEW.scale;

    expect(width(1)).toBeCloseTo(42.5, 9);
    expect(width(null)).toBeCloseTo(41.5, 9);
  });

  /** Helper lines only: vertical ones at `x`, horizontal ones at `y`. */
  function lineTargets(x: number[], y: number[]) {
    const base = defaultCollageSettings();
    const line = (orientation: 'vertical' | 'horizontal') => (positionMm: number) => ({
      id: `${orientation}${positionMm}`,
      orientation,
      positionMm,
    });
    const lines = [...x.map(line('vertical')), ...y.map(line('horizontal'))];
    const settings = { ...base, helperLines: { ...base.helperLines, enabled: true, lines } };
    return withObjects(snapTargetsOf(settings), joinSnapLines([]));
  }

  it('snaps the correct side of the area to helper lines, for a quarter turn', () => {
    // Border: top 1 mm, left 4 mm, right 10 % of the width, bottom 20 % of the height.
    const area: FrameArea = (width, height) => ({
      x: 4,
      y: 1,
      width: 0.9 * width - 4,
      height: 0.8 * height - 1,
    });
    // On the page, the box goes from 28 to 51 mm on x and from 31 to 72 mm on y.
    const box = boxOf(51, 31, 41, 23, 1);
    const snap = (anchor: string, x: number[], y: number[]) =>
      snapResizeBox(box, anchor, null, lineTargets(x, y), TOLERANCE, VIEW, {
        lines: area,
        objects: null,
      });

    // The top side is on the right: the photo ends at 50 mm.
    expectBox(snap('top-center', [51], []), boxOf(52, 31, 41, 24, 1));
    // The left side is at the top: the photo starts at 35 mm.
    expectBox(snap('middle-left', [], [36]), boxOf(51, 32, 40, 23, 1));
    // The right side is at the bottom: the photo ends at 31 + 0.9 × 41 = 67.9 mm, with 42 mm at 68.8 mm.
    expectBox(snap('middle-right', [], [68.8]), boxOf(51, 31, 42, 23, 1));
    // The bottom side is on the left: the photo starts at 51 - 0.8 × 23 = 32.6 mm, with 22 mm at 33.4 mm.
    expectBox(snap('bottom-center', [33.4], []), boxOf(51, 31, 41, 22, 1));
  });

  it('uses the other side from the ratio for an area that depends on it', () => {
    // Ratio 2; the right border is 20 % of the height, thus 10 % of the width.
    const area: FrameArea = (width, height) => ({
      x: 0,
      y: 0,
      width: width - 0.2 * height,
      height,
    });

    const snapped = snapResizeBox(
      boxOf(10, 30, 40, 50),
      'middle-right',
      2,
      lineTargets([47], []),
      TOLERANCE,
      VIEW,
      { lines: area, objects: null },
    );

    // 10 + 0.9 × width = 47 mm.
    expect(snapped.width / VIEW.scale).toBeCloseTo(37 / 0.9, 6);
  });

  it('snaps the edge of the area to objects, e.g. the photo inside its border', () => {
    const inside: FrameArea = (width, height) => ({
      x: 5,
      y: 5,
      width: width - 10,
      height: height - 10,
    });
    const targets = gridTargets([{ x: 80, y: 30, width: 50, height: 50 }]);

    // The right edge is at 84 mm, the photo ends at 79 mm.
    const snapped = snapResizeBox(
      boxOf(34, 30, 50, 30),
      'middle-right',
      null,
      targets,
      TOLERANCE,
      VIEW,
      { lines: null, objects: inside },
    );

    expectBox(snapped, boxOf(34, 30, 51, 30));
  });
});
